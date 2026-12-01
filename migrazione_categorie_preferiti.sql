-- =====================================================================
--  MIGRAZIONE: categorie dei preferiti del Giornale (riquadri espandibili con un nome)
--  Da eseguire una volta nel SQL Editor. Si puo' rieseguire senza danni.
--  Lo schema aggiornato (contabilita_schema.sql) include gia' tutto questo.
-- =====================================================================

-- ordine dei preferiti (se non l'hai gia' aggiunto con migrazione_ordine_preferiti.sql)
alter table favorites add column if not exists sort_order int not null default 0;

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

alter table favorite_groups enable row level security;
drop policy if exists "own rows" on favorite_groups;
create policy "own rows" on favorite_groups for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
