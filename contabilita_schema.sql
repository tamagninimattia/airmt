-- =====================================================================
--  CONTABILITA' PERSONALE - schema Supabase
--  Da eseguire una volta nel SQL Editor del progetto Supabase.
--  Dopo l'esecuzione, dall'app (utente loggato):
--      supabase.rpc('seed_default_chart')   -> carica conti e causali
--      supabase.rpc('init_year', { p_year: 2027 })
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. TABELLE
-- ---------------------------------------------------------------------

-- Piano dei conti: patrimoniali ed economici in un'unica tabella
create table if not exists accounts (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name                text not null,
  type                text not null check (type in ('patrimoniale', 'economico')),
  -- solo patrimoniali: natura e gruppo della scheda conto
  side                text check (side in ('attivo', 'passivo')),
  grp                 text check (grp in ('disponibilita', 'crediti', 'debiti', 'immobilizzato')),
  -- solo economici: ricavo o costo
  kind                text check (kind in ('ricavo', 'costo')),
  -- solo economici: causale del canale "standard" (serve per l'Alert del Giornale)
  standard_causale_id uuid,
  -- solo costi: voce degli imprevisti ("Spese indivise non preventivate")
  is_contingency      boolean not null default false,
  budget_section      text,                    -- raggruppamento visivo nel Budget
  sort_order          int not null default 0,
  active              boolean not null default true,
  unique (user_id, name),
  constraint accounts_shape check (
        (type = 'patrimoniale' and side is not null and grp is not null
                               and kind is null and not is_contingency)
     or (type = 'economico'    and kind is not null and side is null and grp is null)),
  constraint accounts_contingency check (not is_contingency or kind = 'costo')
);

-- Causali: codice + conti Dare/Avere.
--   finanziaria : Dare e Avere fissi
--   ricavo      : Dare fisso (il canale), Avere = conto economico scelto nel Giornale
--   costo       : Avere fisso (il canale), Dare = conto economico scelto nel Giornale
create table if not exists causali (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code              text not null,
  description       text not null,
  kind              text not null check (kind in ('finanziaria', 'ricavo', 'costo')),
  debit_account_id  uuid references accounts(id),
  credit_account_id uuid references accounts(id),
  grp               text,                      -- raggruppamento visivo nel Budget
  -- causali il cui budget NON e' manuale ma calcolato dall'app
  budget_rule       text check (budget_rule in ('card_giroconto', 'card_addebito', 'mt_rimborso')),
  sort_order        int not null default 0,
  active            boolean not null default true,
  unique (user_id, code),
  unique (user_id, description),
  constraint causali_shape check (
        (kind = 'finanziaria' and debit_account_id is not null and credit_account_id is not null)
     or (kind = 'ricavo'      and debit_account_id is not null and credit_account_id is null)
     or (kind = 'costo'       and credit_account_id is not null and debit_account_id is null))
);

do $$ begin
  alter table accounts
    add constraint accounts_standard_causale_fk
    foreign key (standard_causale_id) references causali(id) on delete set null;
exception when duplicate_object then null; end $$;

-- Anni: target di risparmio e stato (bozza = saldi iniziali ancora modificabili)
create table if not exists years (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year    smallint not null,
  target  numeric(14,2) not null default 0,
  status  text not null default 'bozza' check (status in ('bozza', 'attivo', 'chiuso')),
  primary key (user_id, year)
);

-- Mesi: solo il flag di chiusura (riapribile). Il budget resta sempre modificabile.
create table if not exists months (
  user_id   uuid not null,
  year      smallint not null,
  month     smallint not null check (month between 1 and 12),
  closed    boolean not null default false,
  closed_at timestamptz,
  primary key (user_id, year, month),
  foreign key (user_id, year) references years(user_id, year) on delete cascade
);

-- Saldi iniziali per anno e conto patrimoniale (valori "naturali": un debito e' positivo)
create table if not exists opening_balances (
  user_id    uuid not null,
  year       smallint not null,
  account_id uuid not null references accounts(id) on delete cascade,
  amount     numeric(14,2) not null default 0,
  primary key (user_id, year, account_id),
  foreign key (user_id, year) references years(user_id, year) on delete cascade
);

-- Giornale: un importo, due conti
create table if not exists entries (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entry_date        date not null,
  causale_id        uuid not null references causali(id),
  debit_account_id  uuid not null references accounts(id),
  credit_account_id uuid not null references accounts(id),
  amount            numeric(14,2) not null check (amount > 0),
  note              text,
  created_at        timestamptz not null default now()
);
-- Movimento provvisorio: compare nel Giornale ma non entra in nessun calcolo finché non si conferma
alter table entries add column if not exists provisional boolean not null default false;
create index if not exists entries_user_date_idx on entries (user_id, entry_date);
create index if not exists entries_causale_idx   on entries (causale_id);
create index if not exists entries_debit_idx     on entries (debit_account_id);
create index if not exists entries_credit_idx    on entries (credit_account_id);

-- Budget per conto economico (ricavi e costi, imprevisti compresi)
create table if not exists budget_accounts (
  user_id    uuid not null,
  year       smallint not null,
  month      smallint not null check (month between 1 and 12),
  account_id uuid not null references accounts(id) on delete cascade,
  amount     numeric(14,2) not null default 0,
  primary key (user_id, year, month, account_id),
  foreign key (user_id, year) references years(user_id, year) on delete cascade
);

-- Budget per causale finanziaria (prelievi, trasferimenti, investimenti, anticipi, CSC...)
create table if not exists budget_causali (
  user_id    uuid not null,
  year       smallint not null,
  month      smallint not null check (month between 1 and 12),
  causale_id uuid not null references causali(id) on delete cascade,
  amount     numeric(14,2) not null default 0,
  primary key (user_id, year, month, causale_id),
  foreign key (user_id, year) references years(user_id, year) on delete cascade
);

-- Righe "Var +/-": spostamenti di budget tra canali (causali di ricavo/costo)
create table if not exists channel_adjustments (
  user_id    uuid not null,
  year       smallint not null,
  month      smallint not null check (month between 1 and 12),
  causale_id uuid not null references causali(id) on delete cascade,
  amount     numeric(14,2) not null default 0,
  primary key (user_id, year, month, causale_id),
  foreign key (user_id, year) references years(user_id, year) on delete cascade
);

-- Riconciliazione: saldo reale di banca per conto e mese ("Saldo per controllo")
create table if not exists reconciliations (
  user_id        uuid not null,
  year           smallint not null,
  month          smallint not null check (month between 1 and 12),
  account_id     uuid not null references accounts(id) on delete cascade,
  actual_balance numeric(14,2) not null,
  note           text,
  primary key (user_id, year, month, account_id),
  foreign key (user_id, year) references years(user_id, year) on delete cascade
);

-- Preferiti del Giornale: schemi di registrazione (causale, conto, importo, note) da
-- richiamare con un clic. Importo e note sono facoltativi; la data non si salva.
create table if not exists favorites (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name                text not null check (length(btrim(name)) > 0),
  causale_id          uuid not null references causali(id) on delete cascade,
  economic_account_id uuid references accounts(id) on delete cascade,
  amount              numeric(14,2) check (amount > 0),
  note                text,
  created_at          timestamptz not null default now()
);
-- ordine scelto trascinando i preferiti (a parità, ordine alfabetico)
alter table favorites add column if not exists sort_order int not null default 0;
create index if not exists favorites_user_idx on favorites (user_id);
-- Categorie dei preferiti: riquadri espandibili con un nome scelto; un preferito senza categoria
-- sta in "Senza categoria". Eliminare una categoria non elimina i suoi preferiti.
create table if not exists favorite_groups (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null check (length(btrim(name)) > 0),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists favorite_groups_user_idx on favorite_groups (user_id);
alter table favorites add column if not exists group_id uuid references favorite_groups(id) on delete set null;
-- colore della categoria (chiave della palette dell'app: blu, arancio, acqua, giallo, magenta, verde, viola, rosso)
alter table favorite_groups add column if not exists color text;

-- Importazioni del Giornale da Excel: ogni caricamento ha una riga qui e le sue registrazioni
-- puntano a lei. Eliminare l'importazione elimina le sue registrazioni ("Annulla importazione").
create table if not exists imports (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  label      text not null,
  created_at timestamptz not null default now()
);
create index if not exists imports_user_idx on imports (user_id);
alter table entries add column if not exists import_id uuid references imports(id) on delete cascade;
create index if not exists entries_import_idx on entries (import_id);

-- Interessi attivi di un conto remunerato (pagina Interessi): la voce di ricavo in cui vanno le
-- liquidazioni (al netto delle imposte) e i tassi annui lordi per periodo (dal/al; "al" vuoto = in corso)
create table if not exists interest_accounts (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_id        uuid not null references accounts(id) on delete cascade,
  income_account_id uuid references accounts(id) on delete set null,
  primary key (user_id, account_id)
);
create table if not exists interest_rates (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  valid_from date not null,
  valid_to   date,
  rate       numeric(7,4) not null check (rate >= 0 and rate <= 100),
  constraint interest_rates_period check (valid_to is null or valid_to >= valid_from)
);
create index if not exists interest_rates_account_idx on interest_rates (account_id);


-- ---------------------------------------------------------------------
-- 2. SICUREZZA (RLS): ogni utente vede e scrive solo le proprie righe
-- ---------------------------------------------------------------------
alter table accounts enable row level security;
drop policy if exists "own rows" on accounts;
create policy "own rows" on accounts for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table causali enable row level security;
drop policy if exists "own rows" on causali;
create policy "own rows" on causali for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table years enable row level security;
drop policy if exists "own rows" on years;
create policy "own rows" on years for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table months enable row level security;
drop policy if exists "own rows" on months;
create policy "own rows" on months for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table opening_balances enable row level security;
drop policy if exists "own rows" on opening_balances;
create policy "own rows" on opening_balances for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table entries enable row level security;
drop policy if exists "own rows" on entries;
create policy "own rows" on entries for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table budget_accounts enable row level security;
drop policy if exists "own rows" on budget_accounts;
create policy "own rows" on budget_accounts for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table budget_causali enable row level security;
drop policy if exists "own rows" on budget_causali;
create policy "own rows" on budget_causali for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table channel_adjustments enable row level security;
drop policy if exists "own rows" on channel_adjustments;
create policy "own rows" on channel_adjustments for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table reconciliations enable row level security;
drop policy if exists "own rows" on reconciliations;
create policy "own rows" on reconciliations for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table imports enable row level security;
drop policy if exists "own rows" on imports;
create policy "own rows" on imports for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table favorites enable row level security;
drop policy if exists "own rows" on favorites;
create policy "own rows" on favorites for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table favorite_groups enable row level security;
drop policy if exists "own rows" on favorite_groups;
create policy "own rows" on favorite_groups for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table interest_accounts enable row level security;
drop policy if exists "own rows" on interest_accounts;
create policy "own rows" on interest_accounts for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table interest_rates enable row level security;
drop policy if exists "own rows" on interest_rates;
create policy "own rows" on interest_rates for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));



-- ---------------------------------------------------------------------
-- 3. CONTROLLO DEL GIORNALE
--    - il lato fisso della causale viene impostato in automatico
--    - il lato "da scegliere" deve essere indicato e deve essere un conto economico
-- ---------------------------------------------------------------------
create or replace function entries_validate()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  c  causali;
  da accounts;
  ca accounts;
begin
  select * into c from causali where id = new.causale_id;

  -- in modifica i conti si riallineano alla causale solo se la causale cambia
  if tg_op = 'INSERT' or new.causale_id is distinct from old.causale_id then
    if c.debit_account_id  is not null then new.debit_account_id  := c.debit_account_id;  end if;
    if c.credit_account_id is not null then new.credit_account_id := c.credit_account_id; end if;
  end if;

  if new.debit_account_id is null or new.credit_account_id is null then
    raise exception 'Selezionare il conto economico per la causale %', c.code;
  end if;
  if new.debit_account_id = new.credit_account_id then
    raise exception 'Il conto Dare e il conto Avere coincidono';
  end if;

  select * into da from accounts where id = new.debit_account_id;
  select * into ca from accounts where id = new.credit_account_id;

  if c.kind = 'ricavo' and ca.type <> 'economico' then
    raise exception 'Con una causale di ricavo il conto Avere deve essere economico';
  elsif c.kind = 'costo' and da.type <> 'economico' then
    raise exception 'Con una causale di costo il conto Dare deve essere economico';
  elsif c.kind = 'finanziaria' and (da.type <> 'patrimoniale' or ca.type <> 'patrimoniale') then
    raise exception 'Una causale finanziaria muove solo conti patrimoniali';
  end if;

  return new;
end $$;

drop trigger if exists entries_validate_trg on entries;
create trigger entries_validate_trg
  before insert or update on entries
  for each row execute function entries_validate();


-- ---------------------------------------------------------------------
-- 4. VISTA CON L'ALERT DI CANALE
--    channel_alert = true quando la causale usata e' diversa dal canale
--    standard del conto economico (e' l'avviso che ti ricorda le Var +/-).
--    I movimenti provvisori non danno Alert: non entrano nei calcoli.
-- ---------------------------------------------------------------------
create or replace view entries_enriched
with (security_invoker = true) as
select
  e.id, e.entry_date, e.causale_id, e.debit_account_id, e.credit_account_id,
  e.amount, e.note, e.created_at,
  c.code as causale_code,
  c.kind as causale_kind,
  ea.id   as economic_account_id,
  ea.name as economic_account_name,
  ea.standard_causale_id,
  -- Alert: causale diversa dal canale standard, oppure storno (voce di costo con causale di ricavo o
  -- viceversa: rimborsi, resi, vendite), che chiede anch'esso le Var
  coalesce(not e.provisional
           and ea.standard_causale_id is not null
           and (ea.kind <> c.kind or ea.standard_causale_id <> e.causale_id), false) as channel_alert,
  e.provisional,
  coalesce(ea.kind <> c.kind, false) as storno
from entries e
join causali c on c.id = e.causale_id
left join accounts ea
       on ea.id = case c.kind when 'ricavo' then e.credit_account_id
                              when 'costo'  then e.debit_account_id end;


-- ---------------------------------------------------------------------
-- 5. FUNZIONI
-- ---------------------------------------------------------------------

-- Saldo a fine mese dei conti patrimoniali: saldo iniziale dell'anno + movimenti
-- da gennaio a p_month (consuntivo concatenato). I movimenti provvisori non contano.
create or replace function account_balances(p_year int, p_month int default 12)
returns table (account_id uuid, balance numeric)
language sql
stable
set search_path = public
as $$
  with mv as (
    select debit_account_id as account_id, amount as d, 0::numeric as c
      from entries
     where not provisional
       and entry_date >= make_date(p_year, 1, 1)
       and entry_date <  (make_date(p_year, p_month, 1) + interval '1 month')::date
    union all
    select credit_account_id, 0::numeric, amount
      from entries
     where not provisional
       and entry_date >= make_date(p_year, 1, 1)
       and entry_date <  (make_date(p_year, p_month, 1) + interval '1 month')::date
  ),
  agg as (
    select mv.account_id, sum(mv.d) as d, sum(mv.c) as c from mv group by mv.account_id
  )
  select a.id,
         coalesce(ob.amount, 0)
         + case when a.side = 'passivo' then coalesce(g.c, 0) - coalesce(g.d, 0)
                else coalesce(g.d, 0) - coalesce(g.c, 0) end
    from accounts a
    left join opening_balances ob on ob.account_id = a.id and ob.year = p_year
    left join agg g on g.account_id = a.id
   where a.type = 'patrimoniale';
$$;

-- Importi suggeriti per le righe Var +/- di un mese, calcolati dagli Alert del
-- Giornale: l'importo si sposta dal canale standard al canale realmente usato.
create or replace function suggest_channel_adjustments(p_year int, p_month int)
returns table (causale_id uuid, amount numeric)
language sql
stable
set search_path = public
as $$
  with a as (
    select ee.causale_id as actual_causale, ee.standard_causale_id as std_causale, ee.amount, ee.storno
      from entries_enriched ee
     where ee.channel_alert
       and ee.entry_date >= make_date(p_year, p_month, 1)
       and ee.entry_date <  (make_date(p_year, p_month, 1) + interval '1 month')::date
  ),
  -- fuori canale: + sul canale usato, − sul canale standard; storno: + su entrambi
  -- (canali di tipo opposto: costi e ricavi del budget crescono insieme, il risultato non cambia)
  m as (
    select actual_causale as causale_id, amount from a
    union all
    select std_causale, case when storno then amount else -amount end from a
  )
  select m.causale_id, sum(m.amount)::numeric(14,2)
    from m
   group by m.causale_id
  having sum(m.amount) <> 0;
$$;

-- Crea un anno: 12 mesi e saldi iniziali (dai saldi finali dell'anno prima, se esiste)
create or replace function init_year(p_year int)
returns text
language plpgsql
set search_path = public
as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Utente non autenticato'; end if;
  if exists (select 1 from years where user_id = v_user and year = p_year) then
    return 'Anno già esistente: nessuna modifica';
  end if;

  insert into years (user_id, year) values (v_user, p_year);
  insert into months (user_id, year, month)
    select v_user, p_year, g from generate_series(1, 12) g;

  if exists (select 1 from years where user_id = v_user and year = p_year - 1) then
    insert into opening_balances (user_id, year, account_id, amount)
      select v_user, p_year, b.account_id, b.balance
        from account_balances(p_year - 1, 12) b;
    return 'Anno creato: saldi iniziali presi dai saldi finali dell''anno precedente';
  end if;

  insert into opening_balances (user_id, year, account_id, amount)
    select v_user, p_year, a.id, 0 from accounts a
     where a.user_id = v_user and a.type = 'patrimoniale';
  return 'Anno creato: saldi iniziali a zero, da compilare';
end $$;

-- Carica il piano dei conti e le causali del file Excel (una sola volta)
create or replace function seed_default_chart()
returns text
language plpgsql
set search_path = public
as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Utente non autenticato'; end if;
  if exists (select 1 from accounts where user_id = v_user) then
    return 'Piano dei conti già presente: nessuna modifica';
  end if;

  -- 5.1 conti patrimoniali
  insert into accounts (user_id, name, type, side, grp, sort_order)
  select v_user, t.name, 'patrimoniale', t.side, t.grp, t.ord
    from (values
      ('Dossier Titoli FINECO',            'attivo',  'immobilizzato',  1),
      ('Conto corrente FINECO',            'attivo',  'disponibilita',  2),
      ('Conto corrente Trade Republic',    'attivo',  'disponibilita',  3),
      ('Paypal',                           'attivo',  'disponibilita',  4),
      ('Satispay',                         'attivo',  'disponibilita',  5),
      ('Revolut',                          'attivo',  'disponibilita',  6),
      ('Portafoglio',                      'attivo',  'disponibilita',  7),
      ('Cassa CSC',                        'attivo',  'disponibilita',  8),
      ('Crediti vs MT Prof.le',            'attivo',  'crediti',        9),
      ('Altri crediti',                    'attivo',  'crediti',       10),
      ('Carta di credito (corrente)',      'passivo', 'debiti',        11),
      ('Carta di credito (da addebitare)', 'passivo', 'debiti',        12),
      ('Debiti verso CSC',                 'passivo', 'debiti',        13),
      ('Altri debiti',                     'passivo', 'debiti',        14)
    ) as t(name, side, grp, ord);

  -- 5.2 causali finanziarie "singole"
  insert into causali (user_id, code, description, kind, debit_account_id, credit_account_id,
                       grp, budget_rule, sort_order)
  select v_user, t.code, t.descr, 'finanziaria', d.id, c.id, t.grp, t.rule, t.ord
    from (values
      ('RIMCSC',   'Incasso quota CSC su TR',            'Conto corrente Trade Republic',    'Debiti verso CSC',                 'CSC',              null,             1),
      ('PAGCSC',   'Pagamento CSC',                      'Debiti verso CSC',                 'Cassa CSC',                        'CSC',              null,             2),
      ('ACCCSC',   'Accantonamento quote CSC',           'Cassa CSC',                        'Portafoglio',                      'CSC',              null,             3),
      ('PREFIN',   'Prelievo da Fineco',                 'Portafoglio',                      'Conto corrente FINECO',            'Prelievi',         null,             4),
      ('PRETR',    'Prelievo da TradeRepublic',          'Portafoglio',                      'Conto corrente Trade Republic',    'Prelievi',         null,             5),
      ('TRFIN',    'Trasferimenti TR -> Fineco',         'Conto corrente FINECO',            'Conto corrente Trade Republic',    'Trasferimenti',    null,             6),
      ('FINSAT',   'Trasferimenti Fineco -> Satispay',   'Satispay',                         'Conto corrente FINECO',            'Trasferimenti',    null,             7),
      ('FINREV',   'Trasferimenti Fineco -> Revolut',    'Revolut',                          'Conto corrente FINECO',            'Trasferimenti',    null,             8),
      -- CORRETTE rispetto all'Excel: li' Dare e Avere erano invertiti (uguali a FINSAT/FINREV)
      ('PAYFIN',   'Trasferimenti PayPal -> Fineco',     'Conto corrente FINECO',            'Paypal',                           'Trasferimenti',    null,             9),
      ('SATFIN',   'Trasferimenti Satispay -> Fineco',   'Conto corrente FINECO',            'Satispay',                         'Trasferimenti',    null,            10),
      ('REVFIN',   'Trasferimenti Revolut -> Fineco',    'Conto corrente FINECO',            'Revolut',                          'Trasferimenti',    null,            11),
      ('INV',      'Investimento dossier titoli',        'Dossier Titoli FINECO',            'Conto corrente FINECO',            'Investimenti',     null,            12),
      ('DIS',      'Disinvestimento dossier titoli',     'Conto corrente FINECO',            'Dossier Titoli FINECO',            'Investimenti',     null,            13),
      ('RIMMT',    'Incasso rimborsi MT Prof. su TR',    'Conto corrente Trade Republic',    'Crediti vs MT Prof.le',            'MT Prof.le',       'mt_rimborso',   14),
      ('ANTFIN',   'Anticipi MT a mezzo Fineco',         'Crediti vs MT Prof.le',            'Conto corrente FINECO',            'MT Prof.le',       null,            15),
      ('ANTPOR',   'Anticipi MT a mezzo portafoglio',    'Crediti vs MT Prof.le',            'Portafoglio',                      'MT Prof.le',       null,            16),
      ('GCCCRED',  'Giroconto carta di credito',         'Carta di credito (corrente)',      'Carta di credito (da addebitare)', 'Carta di credito', 'card_giroconto', 17),
      ('ADDCCRED', 'Addebito carta di credito',          'Carta di credito (da addebitare)', 'Conto corrente FINECO',            'Carta di credito', 'card_addebito',  18)
    ) as t(code, descr, dare, avere, grp, rule, ord)
    join accounts d on d.user_id = v_user and d.name = t.dare
    join accounts c on c.user_id = v_user and c.name = t.avere;

  -- 5.3 causali finanziarie "per canale": variazione crediti/debiti via ciascun canale
  insert into causali (user_id, code, description, kind, debit_account_id, credit_account_id,
                       grp, sort_order)
  select v_user,
         p.prefix || ch.sfx,
         p.label || ' via ' || ch.label,
         'finanziaria',
         case when p.chan_is_debit then chn.id else oth.id end,
         case when p.chan_is_debit then oth.id else chn.id end,
         p.grp,
         p.ord * 10 + ch.ord
    from (values
      ('ICRED', 'Incremento crediti', 'Altri crediti', false, 'Crediti', 10),
      ('DCRE',  'Decremento crediti', 'Altri crediti', true,  'Crediti', 11),
      ('IDEB',  'Incremento debiti',  'Altri debiti',  true,  'Debiti',  12),
      ('DDEB',  'Decremento debiti',  'Altri debiti',  false, 'Debiti',  13)
    ) as p(prefix, label, other, chan_is_debit, grp, ord)
    cross join (values
      ('FIN',   'Fineco',          'Conto corrente FINECO',         1),
      ('PAY',   'PayPal',          'Paypal',                        2),
      ('SAT',   'Satispay',        'Satispay',                      3),
      ('REV',   'Revolut',         'Revolut',                       4),
      ('TR',    'TradeRepublic',   'Conto corrente Trade Republic', 5),
      ('POR',   'Portafoglio',     'Portafoglio',                   6),
      ('CCRED', 'Carta di credito','Carta di credito (corrente)',   7)
    ) as ch(sfx, label, account, ord)
    join accounts chn on chn.user_id = v_user and chn.name = ch.account
    join accounts oth on oth.user_id = v_user and oth.name = p.other;

  -- 5.4 causali di ricavo (Dare fisso = canale) e di costo (Avere fisso = canale)
  insert into causali (user_id, code, description, kind, debit_account_id, credit_account_id,
                       grp, sort_order)
  select v_user, t.code, t.descr, t.kind,
         case when t.kind = 'ricavo' then a.id end,
         case when t.kind = 'costo'  then a.id end,
         case when t.kind = 'ricavo' then 'Ricavi' else 'Costi' end,
         t.ord
    from (values
      -- NOTA codici: uniformati. RICCCRED = ricavi su carta, RICRED/COSRED = crediti
      ('RICPOR',   'Ricavi Portafoglio',             'ricavo', 'Portafoglio',                   301),
      ('RICFIN',   'Ricavi Fineco',                  'ricavo', 'Conto corrente FINECO',         302),
      ('RICTR',    'Ricavi Trade Republic',          'ricavo', 'Conto corrente Trade Republic', 303),
      ('RICCCRED', 'Ricavi su carta di credito',     'ricavo', 'Carta di credito (corrente)',   304),
      ('RICSAT',   'Ricavi Satispay',                'ricavo', 'Satispay',                      305),
      ('RICPAY',   'Ricavi PayPal',                  'ricavo', 'Paypal',                        306),
      ('RICREV',   'Ricavi Revolut',                 'ricavo', 'Revolut',                       307),
      ('RICRED',   'Ricavi ad incremento crediti',   'ricavo', 'Altri crediti',                 308),
      ('RICDEB',   'Ricavi a decremento debiti',     'ricavo', 'Altri debiti',                  309),
      ('COSPOR',   'Costi Portafoglio',              'costo',  'Portafoglio',                   401),
      ('COSFIN',   'Costi Fineco',                   'costo',  'Conto corrente FINECO',         402),
      ('COSTR',    'Costi Trade Republic',           'costo',  'Conto corrente Trade Republic', 403),
      ('COSCCRED', 'Costi su carta di credito',      'costo',  'Carta di credito (corrente)',   404),
      ('COSSAT',   'Costi Satispay',                 'costo',  'Satispay',                      405),
      ('COSPAY',   'Costi PayPal',                   'costo',  'Paypal',                        406),
      ('COSREV',   'Costi Revolut',                  'costo',  'Revolut',                       407),
      ('COSRED',   'Costi a decremento crediti',     'costo',  'Altri crediti',                 408),
      ('COSDEB',   'Costi ad incremento debiti',     'costo',  'Altri debiti',                  409)
    ) as t(code, descr, kind, channel, ord)
    join accounts a on a.user_id = v_user and a.name = t.channel;

  -- 5.5 conti economici, ognuno col suo canale standard (come nella colonna B del Budget)
  insert into accounts (user_id, name, type, kind, budget_section, is_contingency,
                        standard_causale_id, sort_order)
  select v_user, t.name, 'economico', t.kind, t.sec, t.cont, c.id, t.ord
    from (values
      ('Emolumenti mensili',                   'ricavo', 'Ricavi',               false, 'RICTR',    101),
      ('Sopravvenienze attive',                'ricavo', 'Ricavi',               false, 'RICPOR',   102),
      ('Dividendi attivi',                     'ricavo', 'Ricavi',               false, 'RICFIN',   103),
      ('Interessi Attivi su c/c TR',           'ricavo', 'Ricavi',               false, 'RICTR',    104),
      ('Capital Gain',                         'ricavo', 'Ricavi',               false, 'RICFIN',   105),
      ('Comm.ni c/c FINECO',                   'costo',  'Banca e imposte',      false, 'COSFIN',   106),
      ('Imposte di bollo e comm.ni su titoli', 'costo',  'Banca e imposte',      false, 'COSFIN',   107),
      ('Imposte di bollo FINECO (c/c)',        'costo',  'Banca e imposte',      false, 'COSFIN',   108),
      ('Imposta di bollo Carta di credito',    'costo',  'Banca e imposte',      false, 'COSFIN',   109),
      ('Imposte sostitutive plus. Finanziarie','costo',  'Banca e imposte',      false, 'COSFIN',   110),
      ('Capital Loss',                         'costo',  'Banca e imposte',      false, 'COSFIN',   111),
      ('Imposte di bollo TR (c/c)',            'costo',  'Banca e imposte',      false, 'COSTR',    112),
      ('Comm.ni c/c TR',                       'costo',  'Banca e imposte',      false, 'COSTR',    113),
      ('Contributo convivenza (Hype)',         'costo',  'Convivenza',           false, 'COSTR',    114),
      ('Contributo convivenza (Wi-Fi)',        'costo',  'Convivenza',           false, 'COSFIN',   115),
      ('Storage iCloud',                       'costo',  'Abbonamenti',          false, 'COSCCRED', 116),
      ('Apple Music',                          'costo',  'Abbonamenti',          false, 'COSCCRED', 117),
      ('Abbonamenti TV',                       'costo',  'Abbonamenti',          false, 'COSCCRED', 118),
      ('Amazon Prime',                         'costo',  'Abbonamenti',          false, 'COSCCRED', 119),
      ('Caffè',                                'costo',  'Ristorazione',         false, 'COSCCRED', 120),
      ('Ristoranti',                           'costo',  'Ristorazione',         false, 'COSCCRED', 121),
      ('Sushi',                                'costo',  'Ristorazione',         false, 'COSCCRED', 122),
      ('Pizza',                                'costo',  'Ristorazione',         false, 'COSCCRED', 123),
      ('Gelato',                               'costo',  'Ristorazione',         false, 'COSCCRED', 124),
      ('Aperitivi',                            'costo',  'Ristorazione',         false, 'COSCCRED', 125),
      ('Alcol',                                'costo',  'Ristorazione',         false, 'COSCCRED', 126),
      ('Vestiti/Scarpe',                       'costo',  'Acquisti',             false, 'COSCCRED', 127),
      ('Accessori',                            'costo',  'Acquisti',             false, 'COSCCRED', 128),
      ('Lenti a contatto',                     'costo',  'Acquisti',             false, 'COSCCRED', 129),
      ('Acq. beni inf. 51,65',                 'costo',  'Acquisti',             false, 'COSCCRED', 130),
      ('Barbiere',                             'costo',  'Persona',              false, 'COSCCRED', 131),
      ('Sigarette',                            'costo',  'Persona',              false, 'COSCCRED', 132),
      ('Calcio',                               'costo',  'Sport e svago',        false, 'COSPOR',   133),
      ('Palestra',                             'costo',  'Sport e svago',        false, 'COSTR',    134),
      ('Calcetto',                             'costo',  'Sport e svago',        false, 'COSPOR',   135),
      ('Fantacalcio',                          'costo',  'Sport e svago',        false, 'COSPOR',   136),
      ('Lettino (mare)',                       'costo',  'Sport e svago',        false, 'COSCCRED', 137),
      ('Vacanze',                              'costo',  'Sport e svago',        false, 'COSTR',    138),
      ('Cinema',                               'costo',  'Sport e svago',        false, 'COSCCRED', 139),
      ('Giochi',                               'costo',  'Sport e svago',        false, 'COSCCRED', 140),
      ('Altri costi per divertimenti',         'costo',  'Sport e svago',        false, 'COSCCRED', 141),
      ('Pokèmon',                              'costo',  'Sport e svago',        false, 'COSCCRED', 142),
      ('Fisioterapia',                         'costo',  'Salute e cultura',     false, 'COSCCRED', 143),
      ('Medicinali e integratori',             'costo',  'Salute e cultura',     false, 'COSCCRED', 144),
      ('Visite mediche',                       'costo',  'Salute e cultura',     false, 'COSCCRED', 145),
      ('Libri',                                'costo',  'Salute e cultura',     false, 'COSCCRED', 146),
      ('Regali',                               'costo',  'Altro',                false, 'COSCCRED', 147),
      ('Altri costi',                          'costo',  'Altro',                false, 'COSCCRED', 148),
      -- presente solo nel Budget dell'Excel, non nel PdC
      ('Spese indivise non preventivate',      'costo',  'Imprevisti',           true,  'COSCCRED', 199)
    ) as t(name, kind, sec, cont, std, ord)
    left join causali c on c.user_id = v_user and c.code = t.std;

  return 'Piano dei conti e causali caricati';
end $$;


-- ---------------------------------------------------------------------
-- 6. PERMESSI SULLE FUNZIONI (solo utenti loggati)
-- ---------------------------------------------------------------------
revoke execute on function seed_default_chart()                        from public, anon;
revoke execute on function init_year(int)                              from public, anon;
revoke execute on function account_balances(int, int)                  from public, anon;
revoke execute on function suggest_channel_adjustments(int, int)       from public, anon;
grant  execute on function seed_default_chart()                        to authenticated;
grant  execute on function init_year(int)                              to authenticated;
grant  execute on function account_balances(int, int)                  to authenticated;
grant  execute on function suggest_channel_adjustments(int, int)       to authenticated;

-- =====================================================================
--  EUREKA (portafoglio titoli, app nella cartella eureka/)
-- =====================================================================
-- Dossier (raggruppamento dei portafogli); l'app li cerca per nome
create table if not exists public.dossier (
  id          bigint generated by default as identity primary key,
  user_id     uuid   not null default auth.uid() references auth.users(id) on delete cascade,
  nome        text   not null,
  colore      text   not null default '#d4a853',
  created_at  timestamptz not null default now(),
  unique (user_id, nome)
);

-- Anagrafica titoli
create table if not exists public.anagrafica (
  id          bigint generated by default as identity primary key,
  user_id     uuid   not null default auth.uid() references auth.users(id) on delete cascade,
  nome        text,
  isin        text,
  ticker      text,
  mercato     text,
  tipo        text,
  settore     text,
  valuta      text,
  note        text,
  created_at  timestamptz not null default now()
);
-- categoria per il bilanciamento (torta e grafico di Eureka), separata dal tipo di strumento:
-- un ETF può essere azionario, obbligazionario o commodity. Vuota = quella proposta dal tipo.
alter table public.anagrafica add column if not exists categoria text
  check (categoria is null or categoria in ('Azionario','Obbligazionario','Commodity'));
-- aliquota delle imposte: vuota = 26%; 12,5 per titoli di stato e assimilati (cedole al 12,5%,
-- plus e minusvalenze computate al 48,08%)
alter table public.anagrafica add column if not exists aliquota numeric(4,2)
  check (aliquota is null or aliquota in (26, 12.5));
-- oro e argento fisici (senza ticker): prezzo in euro per grammo o per oncia dal future di Yahoo
-- (GC=F, SI=F) e dal cambio EURUSD=X; sconto di realizzo = % del valore trattenuta da chi ricompra,
-- usata nel Net Liquidation Value al posto della commissione di vendita
alter table public.anagrafica add column if not exists metallo text
  check (metallo is null or metallo in ('oro_g', 'oro_oz', 'argento_g', 'argento_oz'));
alter table public.anagrafica add column if not exists sconto_realizzo numeric(5,2)
  check (sconto_realizzo is null or (sconto_realizzo >= 0 and sconto_realizzo <= 100));
-- imposta di bollo del dossier: true = esente, false = dovuta, vuota = di base (esenti oro e argento fisici)
alter table public.anagrafica add column if not exists bollo_esente boolean;

-- Acquisti
create table if not exists public.acquisti (
  id          bigint generated by default as identity primary key,
  user_id     uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  data        date    not null,
  titolo      text    not null,
  isin        text,
  ticker      text,
  tipo        text,
  settore     text,
  prezzo      numeric not null,
  qty         numeric not null,
  tobin       numeric not null default 0,   -- Tobin tax / imposta sulle transazioni
  comm        numeric not null default 0,   -- commissioni
  dossier_id  bigint,
  created_at  timestamptz not null default now()
);

-- Cedole e dividendi
create table if not exists public.cedole (
  id            bigint generated by default as identity primary key,
  user_id       uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  data          date    not null,               -- data stacco
  dpag          text    not null default '',    -- data pagamento (puo' essere vuota)
  isin          text,
  titolo        text,
  tipo          text,
  unit          numeric,                        -- importo unitario
  qty           numeric,
  lordo         numeric,
  comm          numeric not null default 0,
  tax           numeric not null default 0,
  netto         numeric,
  dossier_id    bigint,
  provvisoria   boolean not null default false, -- cedola "in attesa" da confermare
  qty_prevista  numeric,
  created_at    timestamptz not null default now()
);

-- Vendite
create table if not exists public.vendite (
  id          bigint generated by default as identity primary key,
  user_id     uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  data        date    not null,
  isin        text,
  titolo      text,
  tipo        text,
  qty         numeric not null,
  prez        numeric not null,                 -- prezzo di vendita unitario
  comm        numeric not null default 0,
  pmc         numeric,                          -- PMC (fiscale) usato per il calcolo
  pl          numeric,                          -- plus/minusvalenza fiscale lorda
  mc          numeric not null default 0,       -- minusvalenze compensate
  tax         numeric not null default 0,       -- tasse (26%)
  net         numeric,                          -- netto liquidato
  dossier_id  bigint,
  created_at  timestamptz not null default now()
);

-- Costi di mantenimento
create table if not exists public.costi (
  id           bigint generated by default as identity primary key,
  user_id      uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  data         date    not null,
  tipo         text    not null,                -- commissione | imposta | altro
  descrizione  text,
  imp          numeric not null,
  dossier_id   bigint,
  created_at   timestamptz not null default now()
);

-- Ultimo prezzo per titolo
create table if not exists public.port_prices (
  id          bigint generated by default as identity primary key,
  user_id     uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  isin_key    text    not null,                 -- ISIN (o nome del titolo se manca l'ISIN)
  prez        numeric,
  updated_at  timestamptz not null default now(),
  unique (user_id, isin_key)
);

-- Prezzi storici per titolo, per il grafico "Andamento del dossier": chiusure settimanali di Yahoo
-- per il passato, poi una riga al giorno a ogni aggiornamento dei prezzi
create table if not exists public.port_history (
  id          bigint generated by default as identity primary key,
  user_id     uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  isin_key    text    not null,                 -- ISIN (o nome del titolo se manca l'ISIN)
  data        date    not null,
  prez        numeric not null check (prez > 0),
  unique (user_id, isin_key, data)
);

-- Liquidità in Eureka: un conto patrimoniale di AirTM (es. Trade Republic) trattato come una posizione
-- del portafoglio (vale sempre 1 €, quantità = saldo). Dal primo anno di AirTM i movimenti si leggono
-- dalle registrazioni del conto; quelli di prima stanno in cash_movements, caricati da file.
-- Id uuid: al ripristino del backup restano uguali, così i movimenti seguono il loro conto.
create table if not exists public.cash_accounts (
  id          uuid    primary key default gen_random_uuid(),
  user_id     uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  account_id  uuid    not null references public.accounts(id) on delete cascade,  -- conto di AirTM
  nome        text    not null,                 -- nome della posizione in Eureka
  dossier_id  bigint  references public.dossier(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (user_id, account_id)
);

-- Movimenti della liquidità prima del primo anno di AirTM. importo: sempre positivo; per gli interessi
-- è il lordo e ritenuta è l'imposta trattenuta (per versamenti e prelievi resta 0)
create table if not exists public.cash_movements (
  id               uuid    primary key default gen_random_uuid(),
  user_id          uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  cash_account_id  uuid    not null references public.cash_accounts(id) on delete cascade,
  data             date    not null,
  tipo             text    not null check (tipo in ('versamento', 'prelievo', 'interesse')),
  importo          numeric(14,2) not null check (importo > 0),
  ritenuta         numeric(14,2) not null default 0 check (ritenuta >= 0),
  note             text,
  created_at       timestamptz not null default now(),
  constraint cash_movements_ritenuta check (tipo = 'interesse' or ritenuta = 0),
  constraint cash_movements_ritenuta_max check (ritenuta <= importo)
);

-- Collegamento dei dossier ad AirTM (deciso con Mattia; regole in js/eureka-link-model.js): conto
-- "Dossier titoli" (si muove al costo), conto di regolamento e voci di cedole, costi, plusvalenze,
-- minusvalenze e bollo. I movimenti nuovi di Eureka creano registrazioni provvisorie in AirTM, collegate
-- con entry_id (per le vendite anche result_entry_id: plus o minusvalenza).
alter table public.dossier add column if not exists airtm_account_id  uuid references public.accounts(id) on delete set null;
alter table public.dossier add column if not exists settle_account_id uuid references public.accounts(id) on delete set null;
alter table public.dossier add column if not exists income_account_id uuid references public.accounts(id) on delete set null;
alter table public.dossier add column if not exists cost_account_id   uuid references public.accounts(id) on delete set null;
alter table public.dossier add column if not exists gain_account_id   uuid references public.accounts(id) on delete set null;
alter table public.dossier add column if not exists loss_account_id   uuid references public.accounts(id) on delete set null;
alter table public.dossier add column if not exists stamp_account_id  uuid references public.accounts(id) on delete set null;
alter table public.dossier add column if not exists stamp_period text not null default 'trimestrale'
  check (stamp_period in ('trimestrale', 'annuale'));
alter table public.acquisti add column if not exists entry_id uuid references public.entries(id) on delete set null;
alter table public.vendite  add column if not exists entry_id uuid references public.entries(id) on delete set null;
alter table public.vendite  add column if not exists result_entry_id uuid references public.entries(id) on delete set null;
alter table public.cedole   add column if not exists entry_id uuid references public.entries(id) on delete set null;
alter table public.costi    add column if not exists entry_id uuid references public.entries(id) on delete set null;
-- conto di regolamento del singolo movimento (es. oro pagato da conti diversi): vuoto = quello del dossier
alter table public.acquisti add column if not exists settle_account_id uuid references public.accounts(id) on delete set null;
alter table public.vendite  add column if not exists settle_account_id uuid references public.accounts(id) on delete set null;
alter table public.cedole   add column if not exists settle_account_id uuid references public.accounts(id) on delete set null;
alter table public.costi    add column if not exists settle_account_id uuid references public.accounts(id) on delete set null;

-- voce di costo dell'imposta di bollo del conto della liquidità: le uscite su questa voce sono anche costi
-- di mantenimento (imposte) in Eureka, come il bollo del dossier titoli
alter table public.cash_accounts add column if not exists stamp_account_id uuid references public.accounts(id) on delete set null;

create index if not exists idx_cash_accounts_user on public.cash_accounts (user_id);
create index if not exists idx_cash_movements_acc on public.cash_movements (cash_account_id, data);
create index if not exists idx_dossier_user      on public.dossier     (user_id);
create index if not exists idx_anagrafica_user   on public.anagrafica  (user_id);
create index if not exists idx_acquisti_user     on public.acquisti    (user_id, data);
create index if not exists idx_cedole_user       on public.cedole      (user_id, data);
create index if not exists idx_vendite_user      on public.vendite     (user_id, data);
create index if not exists idx_costi_user        on public.costi       (user_id, data);
create index if not exists idx_port_prices_user  on public.port_prices (user_id);
create index if not exists idx_acquisti_dossier  on public.acquisti (dossier_id);
create index if not exists idx_cedole_dossier    on public.cedole   (dossier_id);
create index if not exists idx_vendite_dossier   on public.vendite  (dossier_id);
create index if not exists idx_costi_dossier     on public.costi    (dossier_id);

-- Ogni utente vede e modifica solo le proprie righe (scritte tabella per tabella, così il controllo
-- del SQL Editor le riconosce; "drop policy if exists" serve solo a poter rieseguire il file)
alter table public.dossier enable row level security;
drop policy if exists "own rows" on public.dossier;
create policy "own rows" on public.dossier for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.dossier to authenticated;

alter table public.anagrafica enable row level security;
drop policy if exists "own rows" on public.anagrafica;
create policy "own rows" on public.anagrafica for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.anagrafica to authenticated;

alter table public.acquisti enable row level security;
drop policy if exists "own rows" on public.acquisti;
create policy "own rows" on public.acquisti for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.acquisti to authenticated;

alter table public.cedole enable row level security;
drop policy if exists "own rows" on public.cedole;
create policy "own rows" on public.cedole for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.cedole to authenticated;

alter table public.vendite enable row level security;
drop policy if exists "own rows" on public.vendite;
create policy "own rows" on public.vendite for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.vendite to authenticated;

alter table public.costi enable row level security;
drop policy if exists "own rows" on public.costi;
create policy "own rows" on public.costi for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.costi to authenticated;

alter table public.port_prices enable row level security;
drop policy if exists "own rows" on public.port_prices;
create policy "own rows" on public.port_prices for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.port_prices to authenticated;

alter table public.port_history enable row level security;
drop policy if exists "own rows" on public.port_history;
create policy "own rows" on public.port_history for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.port_history to authenticated;

alter table public.cash_accounts enable row level security;
drop policy if exists "own rows" on public.cash_accounts;
create policy "own rows" on public.cash_accounts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.cash_accounts to authenticated;

alter table public.cash_movements enable row level security;
drop policy if exists "own rows" on public.cash_movements;
create policy "own rows" on public.cash_movements for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.cash_movements to authenticated;


-- Target di ribilanciamento di Eureka: per Azionario, Obbligazionario e Commodity l'allocazione in %
-- (target) del patrimonio che resta dopo la liquidità target; per la Liquidità i costi mensili in euro
-- (importo) per i mesi alla fine dell'anno, più la liquidità extra (extra): insieme danno la liquidità target.
-- Una riga per categoria; categoria senza riga = nessun target.
create table if not exists public.rebalance_targets (
  user_id     uuid          not null default auth.uid() references auth.users(id) on delete cascade,
  categoria   text          not null check (categoria in ('Azionario','Obbligazionario','Commodity','Liquidità')),
  target      numeric(5,2)  check (target >= 0 and target <= 100),
  importo     numeric(14,2) check (importo >= 0),
  extra       numeric(14,2) check (extra >= 0),     -- liquidità extra (spese previste entro l'anno)
  updated_at  timestamptz   not null default now(),
  primary key (user_id, categoria)
);
-- tabella creata prima della liquidità in euro: target facoltativo e colonna importo
alter table public.rebalance_targets alter column target drop not null;
alter table public.rebalance_targets add column if not exists importo numeric(14,2) check (importo >= 0);
alter table public.rebalance_targets add column if not exists extra numeric(14,2) check (extra >= 0);
-- voci della liquidità extra (finestra di Eureka): [{descrizione, importo}], la somma è extra
alter table public.rebalance_targets add column if not exists extra_items jsonb;

alter table public.rebalance_targets enable row level security;
drop policy if exists "own rows" on public.rebalance_targets;
create policy "own rows" on public.rebalance_targets for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.rebalance_targets to authenticated;

-- Impostazioni dell'utente salvate sul database (una riga per utente). last_backup_at: ultimo backup
-- scaricato dalla scheda Backup (anche quello automatico prima di un ripristino); la Dashboard avvisa
-- dopo 30 giorni (deciso con Mattia). Non è nel backup.
create table if not exists public.user_settings (
  user_id        uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  last_backup_at timestamptz
);
alter table public.user_settings enable row level security;
drop policy if exists "own rows" on public.user_settings;
create policy "own rows" on public.user_settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.user_settings to authenticated;

-- TCG (deciso con Mattia): carte singole raw della collezione. card_number e set_total sono testo
-- (anche «TG05/TG30» o «SWSH001»); un numero oltre il totale è una fuori serie. Nel backup.
create table if not exists public.tcg_raw (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  set_name    text not null,
  set_code    text,
  card_number text not null,
  set_total   text,
  card_name   text not null,
  language    text not null,
  condition   text not null check (condition in ('MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO')),
  created_at  timestamptz not null default now()
);
create index if not exists idx_tcg_raw_user on public.tcg_raw (user_id);
alter table public.tcg_raw enable row level security;
drop policy if exists "own rows" on public.tcg_raw;
create policy "own rows" on public.tcg_raw for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.tcg_raw to authenticated;
-- espansione di TCGdex della carta (deciso con Mattia: scelta dall'elenco ufficiale; l'importazione la cerca da sola)
alter table public.tcg_raw add column if not exists tcgdex_set text;

-- TCG: ordine delle espansioni (deciso con Mattia), scelto trascinandole accanto all'elenco delle carte.
-- Una riga per espansione (per nome); nel backup.
create table if not exists public.tcg_set_order (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  set_name   text not null,
  sort_order integer not null,
  primary key (user_id, set_name)
);
alter table public.tcg_set_order enable row level security;
drop policy if exists "own rows" on public.tcg_set_order;
create policy "own rows" on public.tcg_set_order for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.tcg_set_order to authenticated;

-- TCG, foto delle carte (deciso con Mattia): altra versione (espansione di TCGdex, nome e numero: occidentale
-- per le carte giapponesi, coreane e cinesi, giapponese per le altre), indirizzo di una foto scritto a mano,
-- foto da mostrare (vuota = la prima disponibile) e foto già viste («own,alt», per avvisare di quelle nuove).
-- Tolte le colonne della gemella occidentale e della carta scelta a mano.
alter table public.tcg_raw add column if not exists alt_set text;
alter table public.tcg_raw add column if not exists alt_set_name text;
alter table public.tcg_raw add column if not exists alt_number text;
alter table public.tcg_raw add column if not exists photo_url text;
alter table public.tcg_raw add column if not exists photo_choice text check (photo_choice in ('own', 'alt', 'url'));
alter table public.tcg_raw add column if not exists photo_seen text;
alter table public.tcg_raw drop column if exists tcgdex_west;
alter table public.tcg_raw drop column if exists tcgdex_card;
-- Stato della carta (deciso con Mattia): owned = posseduta, delivering = in arrivo, wish = desiderata
alter table public.tcg_raw add column if not exists status text not null default 'owned';
alter table public.tcg_raw drop constraint if exists tcg_raw_status_check;
alter table public.tcg_raw add constraint tcg_raw_status_check check (status in ('owned', 'delivering', 'wish'));

-- TCG: carte singole gradate (deciso con Mattia): come le raw senza condizioni, con casa di gradazione e
-- voto (da 1 a 10, anche con un decimale) e ordine scelto carta per carta (sort_order). Nel backup.
create table if not exists public.tcg_graded (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  set_name     text not null,
  set_code     text,
  card_number  text not null,
  set_total    text,
  card_name    text not null,
  language     text not null,
  grader       text not null check (grader in ('PSA', 'GRAAD', 'AiGrading', 'Collect Aura', 'BGS')),
  grade        numeric(3,1) not null check (grade between 1 and 10),
  tcgdex_set   text,
  alt_set      text,
  alt_set_name text,
  alt_number   text,
  photo_url    text,
  photo_choice text,
  photo_seen   text,
  status       text not null default 'owned' check (status in ('owned', 'delivering', 'wish')),
  sort_order   integer,
  created_at   timestamptz not null default now()
);
create index if not exists idx_tcg_graded_user on public.tcg_graded (user_id);
alter table public.tcg_graded enable row level security;
drop policy if exists "own rows" on public.tcg_graded;
create policy "own rows" on public.tcg_graded for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.tcg_graded to authenticated;
-- codice di certificazione della gradazione (deciso con Mattia), mostrato sull'etichetta dove lo stampa la casa
alter table public.tcg_graded add column if not exists cert_number text;

-- TCG: sottocollezioni delle carte gradate (deciso con Mattia): come le categorie dei preferiti, con nome, colore
-- facoltativo (palette dell'app) e ordine scelto; una carta in una sola sottocollezione (collection_id, vuoto =
-- senza). Eliminando una sottocollezione le sue carte restano senza. Nel backup.
create table if not exists public.tcg_collections (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null,
  color      text,
  sort_order integer,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);
create index if not exists idx_tcg_collections_user on public.tcg_collections (user_id);
alter table public.tcg_collections enable row level security;
drop policy if exists "own rows" on public.tcg_collections;
create policy "own rows" on public.tcg_collections for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.tcg_collections to authenticated;
alter table public.tcg_graded add column if not exists collection_id uuid references public.tcg_collections(id) on delete set null;

-- TCG, masterset (deciso con Mattia, dicembre 2026): un'espansione in una lingua con le categorie di varianti
-- scelte (categories) e le sue carte generate da TCGdex, una riga per carta e variante, separate dalle Raw
create table if not exists public.tcg_mastersets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  set_code text,
  tcgdex_set text not null,
  language text not null,
  categories text[] not null default '{}',
  sort_order integer,
  created_at timestamptz not null default now(),
  unique (user_id, tcgdex_set, language));
create index if not exists idx_tcg_mastersets_user on public.tcg_mastersets (user_id);
alter table public.tcg_mastersets enable row level security;
drop policy if exists "own rows" on public.tcg_mastersets;
create policy "own rows" on public.tcg_mastersets for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.tcg_mastersets to authenticated;

create table if not exists public.tcg_master_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  masterset_id uuid not null references public.tcg_mastersets(id) on delete cascade,
  card_number text not null,
  card_name text not null,
  variant text not null,
  variant_label text,
  sort_order integer,
  status text not null default 'wish' check (status in ('owned', 'delivering', 'wish')),
  photo_url text,
  photo_choice text,
  created_at timestamptz not null default now(),
  unique (masterset_id, card_number, variant));
create index if not exists idx_tcg_master_cards_set on public.tcg_master_cards (masterset_id);
create index if not exists idx_tcg_master_cards_user on public.tcg_master_cards (user_id);
alter table public.tcg_master_cards enable row level security;
drop policy if exists "own rows" on public.tcg_master_cards;
create policy "own rows" on public.tcg_master_cards for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.tcg_master_cards to authenticated;
-- foto da pokeos.com (deciso con Mattia): «lingua/numero dell'espansione» su pokeos (jap/556) e la scelta «pokeos»
alter table public.tcg_mastersets add column if not exists pokeos_set text;
alter table public.tcg_master_cards drop constraint if exists tcg_master_cards_photo_choice_check;
alter table public.tcg_master_cards add constraint tcg_master_cards_photo_choice_check
  check (photo_choice in ('own', 'pokeos', 'alt', 'url'));

-- TCG, prodotti sealed (deciso con Mattia, dicembre 2026): tipo, espansione facoltativa (TCGdex), lingua,
-- descrizione, quantità, stato e foto nello spazio foto (photo_path) o, per le righe vecchie, da un indirizzo
create table if not exists public.tcg_sealed (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_type text not null check (product_type in ('ETB', 'Box', 'Bundle', 'Collezione', 'Tin', 'Minitin', 'Booster Pack')),
  set_name text,
  set_code text,
  tcgdex_set text,
  language text not null,
  description text,
  quantity integer not null default 1 check (quantity between 1 and 999),
  status text not null default 'owned' check (status in ('owned', 'delivering', 'wish')),
  photo_path text,
  photo_url text,
  created_at timestamptz not null default now());
-- ordine scelto trascinando nel gruppo del tipo (deciso con Mattia); «Booster box» diventato «Booster Pack»
alter table public.tcg_sealed add column if not exists sort_order integer;
alter table public.tcg_sealed drop constraint if exists tcg_sealed_product_type_check;
update public.tcg_sealed set product_type = 'Booster Pack' where product_type = 'Booster box';
alter table public.tcg_sealed add constraint tcg_sealed_product_type_check
  check (product_type in ('ETB', 'Box', 'Bundle', 'Collezione', 'Tin', 'Minitin', 'Booster Pack'));
create index if not exists idx_tcg_sealed_user on public.tcg_sealed (user_id);
alter table public.tcg_sealed enable row level security;
drop policy if exists "own rows" on public.tcg_sealed;
create policy "own rows" on public.tcg_sealed for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.tcg_sealed to authenticated;

-- Spazio foto (deciso con Mattia): bucket privato di Supabase Storage; ognuno legge e scrive solo nella propria
-- cartella (<user_id>/...), le foto si mostrano con indirizzi firmati (js/photo-store.js). Al massimo 5 MB a foto.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tcg-photos', 'tcg-photos', false, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "tcg photos own" on storage.objects;
create policy "tcg photos own" on storage.objects for all to authenticated
  using (bucket_id = 'tcg-photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'tcg-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- TCG, foto «mie» delle carte (deciso con Mattia, dicembre 2026): la foto trovata (TCGdex, pokeos, indirizzo) o un
-- file si carica nello spazio foto e resta per sempre; photo_path = percorso nel bucket tcg-photos, vuoto = foto
-- dalle fonti automatiche. Pokeos anche per Raw e gradate: una pagina per espansione e lingua, condivisa con i masterset.
alter table public.tcg_raw add column if not exists photo_path text;
alter table public.tcg_graded add column if not exists photo_path text;
alter table public.tcg_master_cards add column if not exists photo_path text;
alter table public.tcg_raw drop constraint if exists tcg_raw_photo_choice_check;
alter table public.tcg_raw add constraint tcg_raw_photo_choice_check check (photo_choice in ('own', 'pokeos', 'alt', 'url'));
alter table public.tcg_graded drop constraint if exists tcg_graded_photo_choice_check;
alter table public.tcg_graded add constraint tcg_graded_photo_choice_check check (photo_choice in ('own', 'pokeos', 'alt', 'url'));

create table if not exists public.tcg_pokeos_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tcgdex_set text not null,
  language text not null,
  pokeos_set text not null,
  unique (user_id, tcgdex_set, language));
alter table public.tcg_pokeos_sets enable row level security;
drop policy if exists "own rows" on public.tcg_pokeos_sets;
create policy "own rows" on public.tcg_pokeos_sets for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.tcg_pokeos_sets to authenticated;
-- le pagine già indicate nei masterset passano alla tabella condivisa
insert into public.tcg_pokeos_sets (user_id, tcgdex_set, language, pokeos_set)
select user_id, tcgdex_set, language, pokeos_set from public.tcg_mastersets
where pokeos_set is not null and tcgdex_set is not null
on conflict (user_id, tcgdex_set, language) do nothing;

-- TCG, foto dell'etichetta delle gradate (deciso con Mattia): caricata nello spazio foto, sostituisce l'etichetta disegnata
alter table public.tcg_graded add column if not exists label_path text;

-- Home (deciso con Mattia, dicembre 2026): spese della casa, bollette, conto corrente comune e cassa contanti.
-- Canali: «conto» (conto corrente comune) e «cassa» (contanti). Le spese escono alla loro data, le bollette alla
-- scadenza; versamenti e giroconti muovono conto e cassa. Una data futura è un movimento previsto.
create table if not exists public.home_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  expense_date date not null,
  category text not null check (category in ('spesa', 'paolo', 'pulizie', 'altro')),
  amount numeric(14,2) not null check (amount > 0),
  channel text not null check (channel in ('conto', 'cassa')),
  note text,
  created_at timestamptz not null default now());
create index if not exists idx_home_expenses_user on public.home_expenses (user_id, expense_date);

create table if not exists public.home_transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  transfer_date date not null,
  kind text not null check (kind in ('versamento', 'giroconto')),
  channel text not null check (channel in ('conto', 'cassa')),   -- dove arrivano i soldi
  amount numeric(14,2) not null check (amount > 0),
  note text,
  created_at timestamptz not null default now());
create index if not exists idx_home_transfers_user on public.home_transfers (user_id, transfer_date);

-- Bollette: importo = totale da pagare (riscaldamento: la quota calcolata dalle letture); extra_amount = di cui non
-- della fornitura (canone TV nella luce); building_smc e building_amount = Smc e importo della bolletta condominiale
-- del riscaldamento, kwh_per_smc = conversione delle letture (10,69), rounding = arrotondamento
-- della quota del riscaldamento (+ o −, si aggiunge alla quota calcolata); file_path = PDF nel contenitore home-docs
create table if not exists public.home_bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  bill_type text not null check (bill_type in ('luce', 'gas', 'acqua', 'internet', 'tari', 'riscaldamento')),
  supplier text,
  invoice_number text,
  issue_date date,
  period_from date,
  period_to date,
  consumption numeric(14,3),
  amount numeric(14,2) not null,
  extra_amount numeric(14,2),
  due_date date not null,
  channel text not null default 'conto' check (channel in ('conto', 'cassa')),
  building_smc numeric(14,3),
  building_amount numeric(14,2),
  kwh_per_smc numeric(10,4),
  file_path text,
  note text,
  created_at timestamptz not null default now());
alter table public.home_bills add column if not exists rounding numeric(14,2);
create index if not exists idx_home_bills_user on public.home_bills (user_id, due_date);

-- Letture del contatore del riscaldamento condominiale (kWh totali, di solito a fine mese)
create table if not exists public.home_readings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reading_date date not null,
  kwh numeric(14,3) not null check (kwh >= 0),
  note text,
  created_at timestamptz not null default now(),
  unique (user_id, reading_date));

do $$
declare t text;
begin
  foreach t in array array['home_expenses', 'home_transfers', 'home_bills', 'home_readings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Documenti delle bollette (PDF o foto): contenitore privato, ognuno solo nella propria cartella, al massimo 10 MB
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('home-docs', 'home-docs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "home docs own" on storage.objects;
create policy "home docs own" on storage.objects for all to authenticated
  using (bucket_id = 'home-docs' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'home-docs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- P.IVA (deciso con Mattia, dicembre 2026): posizione professionale di Mattia, in regime forfettario.
-- Fatture emesse: totale = imponibile + cassa previdenza (4% dell'imponibile), senza IVA né ritenuta;
-- stamp = imposta di bollo di 2 € a carico di Mattia, fuori dal totale: 'C' cartacea, 'E' elettronica, vuota = nessuna;
-- fte_date = emissione della fattura elettronica; paid_date = incasso (vuota = da incassare).
-- Il numero è unico nell'anno della fattura (controllo nell'app).
create table if not exists public.piva_invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  number text not null,
  invoice_date date not null,
  fte_date date,
  client text not null,
  taxable numeric(14,2) not null check (taxable > 0),
  cassa numeric(14,2) not null check (cassa >= 0),
  stamp text check (stamp in ('C', 'E')),
  paid_date date,
  created_at timestamptz not null default now());
create index if not exists idx_piva_invoices_user on public.piva_invoices (user_id, invoice_date);
-- emessa o prevista (deciso con Mattia): le previste possono non avere il numero
alter table public.piva_invoices add column if not exists issued boolean not null default true;
alter table public.piva_invoices alter column number drop not null;
alter table public.piva_invoices enable row level security;
drop policy if exists "own rows" on public.piva_invoices;
create policy "own rows" on public.piva_invoices for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_invoices to authenticated;

-- P.IVA: versamenti dell'imposta di bollo sulle fatture elettroniche (anno delle fatture, data e importo)
create table if not exists public.piva_stamp_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  paid_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  note text,
  quarter smallint check (quarter between 1 and 4),
  created_at timestamptz not null default now()
);
-- trimestre del versamento (facoltativo: quello registrato dalla casella «Versato» di un trimestre)
alter table public.piva_stamp_payments add column if not exists quarter smallint check (quarter between 1 and 4);
create index if not exists idx_piva_stamp_payments_user on public.piva_stamp_payments (user_id, year);
alter table public.piva_stamp_payments enable row level security;
drop policy if exists "own rows" on public.piva_stamp_payments;
create policy "own rows" on public.piva_stamp_payments for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_stamp_payments to authenticated;

-- P.IVA: parametri per anno (coefficiente di redditività delle Imposte e parametri CNPADC scritti da Mattia)
create table if not exists public.piva_years (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  coefficient numeric(5,2) check (coefficient > 0 and coefficient <= 100),        -- vuoto = 78
  cnpadc_rate numeric(5,2) check (cnpadc_rate between 0 and 100),                -- aliquota soggettiva, vuota = 12
  cnpadc_int_rate numeric(5,2) check (cnpadc_int_rate between 0 and 100),        -- aliquota integrativa, vuota = 4
  cnpadc_min_sogg numeric(14,2) check (cnpadc_min_sogg >= 0),
  cnpadc_min_int numeric(14,2) check (cnpadc_min_int >= 0),
  cnpadc_maternity numeric(14,2) check (cnpadc_maternity >= 0),
  cnpadc_cap numeric(14,2) check (cnpadc_cap >= 0),                              -- massimale del reddito, facoltativo
  cnpadc_exempt boolean not null default false,                                  -- esonero dai minimi
  cnpadc_split boolean not null default false,                                   -- eccedenze in 4 rate
  cnpadc_interest jsonb,                                                         -- interessi delle 4 rate
  created_at timestamptz not null default now(),
  unique (user_id, year)
);
alter table public.piva_years enable row level security;
drop policy if exists "own rows" on public.piva_years;
create policy "own rows" on public.piva_years for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_years to authenticated;

-- P.IVA: versamenti CNPADC, ognuno per una rata dell'anno di competenza
create table if not exists public.piva_cnpadc_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  installment text not null check (installment in ('M1', 'M2', 'MAT', 'S', 'R1', 'R2', 'R3', 'R4')),
  paid_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists idx_piva_cnpadc_payments_user on public.piva_cnpadc_payments (user_id, year);
-- la maternità è una rata a sé (MAT)
alter table public.piva_cnpadc_payments drop constraint if exists piva_cnpadc_payments_installment_check;
alter table public.piva_cnpadc_payments add constraint piva_cnpadc_payments_installment_check
  check (installment in ('M1', 'M2', 'MAT', 'S', 'R1', 'R2', 'R3', 'R4'));
alter table public.piva_cnpadc_payments enable row level security;
drop policy if exists "own rows" on public.piva_cnpadc_payments;
create policy "own rows" on public.piva_cnpadc_payments for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_cnpadc_payments to authenticated;

-- P.IVA, Imposte (forfettario): parametri dell'anno d'imposta nella stessa riga di piva_years
alter table public.piva_years add column if not exists tax_rate numeric(5,2) check (tax_rate between 0 and 100);   -- vuota = 5% fino al 2022, poi 15%
alter table public.piva_years add column if not exists tax_cpb_income numeric(14,2) check (tax_cpb_income >= 0);   -- reddito concordato (CPB), vuoto = compensi × coefficiente
alter table public.piva_years add column if not exists tax_cpb_rate numeric(5,2) check (tax_cpb_rate between 0 and 100); -- concordato: aliquota del reddito incrementale, vuota = 10%
alter table public.piva_years add column if not exists tax_cpb_base numeric(14,2) check (tax_cpb_base >= 0);       -- concordato: reddito di riferimento scritto a mano, vuoto = reddito lordo dell'ultimo anno senza concordato
alter table public.piva_years add column if not exists tax_deductible numeric(14,2) check (tax_deductible >= 0);   -- contributi dedotti scritti a mano, vuoto = calcolati
alter table public.piva_years add column if not exists tax_deadlines jsonb;                                         -- scadenze prorogate { A1, A2, S }
alter table public.piva_years add column if not exists lm_codes jsonb;                                              -- Quadro LM: { activity (LM22 col. 1), ateco (LM21 col. 4) }, vuoto = quelli dell'anno prima

-- P.IVA: versamenti dell'imposta sostitutiva, ognuno per una rata dell'anno d'imposta (A1, A2 acconti, S saldo)
create table if not exists public.piva_tax_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  installment text not null check (installment in ('A1', 'A2', 'I', 'S', 'IS')),
  paid_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  note text,
  created_at timestamptz not null default now()
);
-- concordato: I = maggiorazione dell'acconto (4072), IS = imposta sul reddito incrementale (4073), aggiunte dopo: si riscrive il controllo
alter table public.piva_tax_payments drop constraint if exists piva_tax_payments_installment_check;
alter table public.piva_tax_payments add constraint piva_tax_payments_installment_check check (installment in ('A1', 'A2', 'I', 'S', 'IS'));
create index if not exists idx_piva_tax_payments_user on public.piva_tax_payments (user_id, year);
alter table public.piva_tax_payments enable row level security;
drop policy if exists "own rows" on public.piva_tax_payments;
create policy "own rows" on public.piva_tax_payments for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_tax_payments to authenticated;

-- P.IVA, Formazione professionale continua (CNDCEC e MEF): esonero per anno e target per triennio in piva_years
alter table public.piva_years add column if not exists fpc_cndcec_exempt text check (fpc_cndcec_exempt in ('Non iscritto', 'Esonero completo'));
alter table public.piva_years add column if not exists fpc_mef_exempt text;
-- «Esonero ESG» solo per il MEF (deciso con Mattia)
alter table public.piva_years drop constraint if exists piva_years_fpc_mef_exempt_check;
alter table public.piva_years add constraint piva_years_fpc_mef_exempt_check check (fpc_mef_exempt in ('Non iscritto', 'Esonero completo', 'Esonero ESG'));
alter table public.piva_years add column if not exists fpc_targets jsonb;   -- sulla riga del primo anno del triennio: { cndcec: {…}, mef: {…} }

-- P.IVA: corsi di formazione con i crediti CNDCEC (di cui obbligatori) e MEF per materia (A, B, C, D)
create table if not exists public.piva_training_courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  course_date date not null,
  title text not null,
  provider text,
  cndcec numeric(6,2) not null default 0 check (cndcec >= 0),
  cndcec_mandatory numeric(6,2) not null default 0 check (cndcec_mandatory >= 0),
  mef_a numeric(6,2) not null default 0 check (mef_a >= 0),
  mef_b numeric(6,2) not null default 0 check (mef_b >= 0),
  mef_c numeric(6,2) not null default 0 check (mef_c >= 0),
  mef_d numeric(6,2) not null default 0 check (mef_d >= 0),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists idx_piva_training_courses_user on public.piva_training_courses (user_id, course_date);
alter table public.piva_training_courses enable row level security;
drop policy if exists "own rows" on public.piva_training_courses;
create policy "own rows" on public.piva_training_courses for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_training_courses to authenticated;

-- P.IVA, CashFlow (deciso con Mattia): saldo iniziale di gennaio scritto a mano e prelievi, ciascuno con la sua data
alter table public.piva_years add column if not exists cash_opening numeric(14,2);
drop table if exists public.piva_cashflow;   -- prima versione, prelievi per mese: sostituita da piva_withdrawals
create table if not exists public.piva_withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  withdrawal_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  note text,
  created_at timestamptz not null default now());
create index if not exists idx_piva_withdrawals_user on public.piva_withdrawals (user_id, withdrawal_date);
-- previsto finché Mattia non lo conferma (deciso con Mattia)
alter table public.piva_withdrawals add column if not exists planned boolean not null default false;
alter table public.piva_withdrawals enable row level security;
drop policy if exists "own rows" on public.piva_withdrawals;
create policy "own rows" on public.piva_withdrawals for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_withdrawals to authenticated;

-- P.IVA, CashFlow: altre spese (deciso con Mattia). Pagamento dal conto, con carta di credito (addebito il 15 del mese
-- dopo) o anticipata da MT (addebito il 1° del mese dopo); carta e MT confermate con l'addebito (charged_on)
create table if not exists public.piva_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  expense_date date not null,
  category text not null,
  description text,
  amount numeric(14,2) not null check (amount > 0),
  method text not null default 'conto' check (method in ('conto', 'carta', 'mt', 'revolut')),
  planned boolean not null default false,
  charged_on date,
  created_at timestamptz not null default now());
create index if not exists idx_piva_expenses_user on public.piva_expenses (user_id, expense_date);
alter table public.piva_expenses enable row level security;
drop policy if exists "own rows" on public.piva_expenses;
create policy "own rows" on public.piva_expenses for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_expenses to authenticated;

-- P.IVA, CashFlow: saldo reale del conto a fine mese, per il confronto con il saldo finale (deciso con Mattia)
create table if not exists public.piva_cash_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year int not null,
  month int not null check (month between 1 and 12),
  balance numeric(14,2) not null,
  created_at timestamptz not null default now(),
  unique (user_id, year, month));
alter table public.piva_cash_checks enable row level security;
drop policy if exists "own rows" on public.piva_cash_checks;
create policy "own rows" on public.piva_cash_checks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_cash_checks to authenticated;

-- Collegamento P.IVA -> AirTM, dal 2027 (deciso con Mattia): la voce di ricavo di AirTM che riceve i prelievi del
-- CashFlow di P.IVA (budget = somma dei prelievi del mese) e la registrazione creata da ogni prelievo confermato.
alter table public.accounts add column if not exists piva_withdrawals boolean not null default false;
create unique index if not exists accounts_piva_withdrawals_one on public.accounts (user_id) where piva_withdrawals;
alter table public.piva_withdrawals add column if not exists entry_id uuid references public.entries(id) on delete set null;

-- P.IVA, CashFlow: Revolut, conto parallelo dal 2027 (deciso con Mattia): spese pagate con Revolut, giroconti con il
-- conto principale e saldo reale per conto.
alter table public.piva_expenses drop constraint if exists piva_expenses_method_check;
alter table public.piva_expenses add constraint piva_expenses_method_check check (method in ('conto', 'carta', 'mt', 'revolut'));
create table if not exists public.piva_transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  transfer_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  direction text not null check (direction in ('to_revolut', 'from_revolut')),
  note text,
  planned boolean not null default false,
  created_at timestamptz not null default now());
create index if not exists idx_piva_transfers_user on public.piva_transfers (user_id, transfer_date);
alter table public.piva_transfers enable row level security;
drop policy if exists "own rows" on public.piva_transfers;
create policy "own rows" on public.piva_transfers for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_transfers to authenticated;
alter table public.piva_cash_checks add column if not exists account text not null default 'conto' check (account in ('conto', 'revolut'));
alter table public.piva_cash_checks drop constraint if exists piva_cash_checks_user_id_year_month_key;
create unique index if not exists piva_cash_checks_account_month on public.piva_cash_checks (user_id, account, year, month);

-- P.IVA, CashFlow con budget dal 2027 (deciso con Mattia): budget scritto a mano per conto, anno, mese e riga
-- (row_key: 'in', 'stamp', 'tax', 'cnpadc', 'exp_<categoria>', 'withdrawals', giroconti…); cella vuota = nessuna riga.
create table if not exists public.piva_cash_budget (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account text not null default 'conto' check (account in ('conto', 'revolut')),
  year int not null,
  month int not null check (month between 1 and 12),
  row_key text not null,
  amount numeric(14,2) not null,
  created_at timestamptz not null default now(),
  unique (user_id, account, year, month, row_key));
alter table public.piva_cash_budget enable row level security;
drop policy if exists "own rows" on public.piva_cash_budget;
create policy "own rows" on public.piva_cash_budget for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_cash_budget to authenticated;

-- P.IVA, Panoramica (deciso con Mattia): spese «extra» che non risultano nel sistema, per anno e categoria di spesa,
-- sommate ai costi per cassa delle voci scelte
create table if not exists public.piva_extra_costs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year int not null,
  category text not null,
  amount numeric(14,2) not null check (amount <> 0),
  note text,
  created_at timestamptz not null default now());
-- anche negative (deciso con Mattia)
alter table public.piva_extra_costs drop constraint if exists piva_extra_costs_amount_check;
alter table public.piva_extra_costs add constraint piva_extra_costs_amount_check check (amount <> 0);
alter table public.piva_extra_costs enable row level security;
drop policy if exists "own rows" on public.piva_extra_costs;
create policy "own rows" on public.piva_extra_costs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.piva_extra_costs to authenticated;
