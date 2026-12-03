// Porta in AirTM i dati della vecchia Eureka (progetto Supabase separato). Dal vecchio progetto si legge
// soltanto: le sue tabelle restano intatte. In AirTM i dati di Eureka già presenti vengono sostituiti
// (dopo conferma); i dossier ricevono id nuovi e acquisti, cedole, vendite e costi li seguono per nome.
import { sb, rows } from './db.js';
import { h, say, clearMsg, confirmBox } from './ui.js';
import * as B from './backup-model.js';

// Vecchio progetto di Eureka: indirizzo e chiave pubblica (anon), già pubblicati nel suo repository
const OLD = {
  url: 'https://tdauygxibfsdplamhivz.supabase.co',
  key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRkYXV5Z3hpYmZzZHBsYW1oaXZ6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg0OTAxOTMsImV4cCI6MjA5NDA2NjE5M30.Y3_MtlgUkyzE0xY52BF4ItH5VDHuZFjXoPmsg5dluAw'
};
const EUREKA_TABLES = B.BACKUP_TABLES.filter((t) => t.eureka);

async function oldLogin(email, password) {
  const res = await fetch(`${OLD.url}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: OLD.key },
    body: JSON.stringify({ email, password })
  });
  const d = await res.json();
  if (!res.ok) throw new Error(d.error_description || d.msg || d.message || 'accesso alla vecchia Eureka non riuscito');
  return d.access_token;
}

// Tutte le righe di una tabella del vecchio progetto (le RLS mostrano solo quelle dell'utente), a pagine
async function oldRows(token, table) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${OLD.url}/rest/v1/${table}?select=*&order=id.asc&offset=${from}&limit=1000`, {
      headers: { apikey: OLD.key, Authorization: `Bearer ${token}` }
    });
    if (!res.ok) throw new Error(`lettura di ${table}: ${await res.text()}`);
    const page = await res.json();
    out.push(...page.map(({ user_id, ...r }) => r));
    if (page.length < 1000) return out;
  }
}

// Riquadro della scheda Backup: email e password della vecchia Eureka, poi "Porta i dati in AirTM"
export function eurekaMigrationCard(session, status) {
  const email = h('input', { id: 'old-email', type: 'email', autocomplete: 'username', value: session.user.email || '' });
  const password = h('input', { id: 'old-pass', type: 'password', autocomplete: 'current-password' });
  const go = h('button', { type: 'submit' }, 'Porta i dati in AirTM');
  const form = h('form', { class: 'old-eureka', novalidate: true },
    h('div', { class: 'pair' },
      h('div', { class: 'field' }, h('label', { for: 'old-email' }, 'Email della vecchia Eureka'), email),
      h('div', { class: 'field' }, h('label', { for: 'old-pass' }, 'Password'), password)),
    h('div', { class: 'actions tight' }, go));

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMsg();
    if (!email.value.trim() || !password.value) { say('Scrivi email e password della vecchia Eureka.', true); return; }
    go.disabled = true;
    const progress = (t) => { status.textContent = t; };
    try {
      progress('Accedo alla vecchia Eureka…');
      const token = await oldLogin(email.value.trim(), password.value);
      const old = {};
      for (const t of EUREKA_TABLES) {
        progress('Leggo ' + t.label + '…');
        old[t.name] = await oldRows(token, t.name);
      }
      const counts = EUREKA_TABLES.map((t) => `${old[t.name].length} ${t.label}`).join(', ');
      // dati di Eureka già in AirTM (per esempio il "Dossier principale" creato alla prima apertura)
      const present = (await Promise.all(EUREKA_TABLES.map((t) =>
        rows(sb.from(t.name).select('id', { count: 'exact', head: false }).limit(1))))).some((r) => r.length);
      progress('');
      const ok = await confirmBox({ title: 'Portare i dati della vecchia Eureka in AirTM?', ok: 'Porta i dati', danger: present,
        lines: [`Nella vecchia Eureka: ${counts}.`,
                present ? 'I dati di Eureka già presenti in AirTM vengono eliminati e sostituiti. I dati di AirTM (conti, giornale, budget…) non si toccano.'
                        : 'I dati di AirTM (conti, giornale, budget…) non si toccano.',
                'La vecchia Eureka resta com\'è: da lì si legge soltanto.'] });
      if (!ok) return;

      // prima si eliminano i dati di Eureka in AirTM (dalle tabelle che puntano ai dossier verso i dossier)
      for (const t of [...EUREKA_TABLES].reverse()) {
        progress('Svuoto ' + t.label + ' in AirTM…');
        await rows(sb.from(t.name).delete().not('id', 'is', null));
      }
      const userId = session.user.id;
      const pseudo = { tables: old };
      const skipped = [];
      let dossierMap = new Map();
      for (const t of EUREKA_TABLES) {
        let list = B.restoreRows(pseudo, t.name, userId, dossierMap);
        if (!list.length) continue;
        progress(`Inserisco ${list.length} ${t.label}…`);
        // colonne che il vecchio database ha in più (non usate dall'app): si saltano e si segnalano
        const insert = async (q) => {
          for (;;) {
            try { return await q(list); } catch (e) {
              const col = e.message.match(/Could not find the '([^']+)' column/)?.[1];
              if (!col || !(col in list[0])) throw e;
              skipped.push(t.name + '.' + col);
              list = list.map(({ [col]: _, ...r }) => r);
            }
          }
        };
        if (t.name === 'dossier') {
          dossierMap = B.dossierIdMap(old.dossier, await insert((l) => rows(sb.from('dossier').insert(l).select('id, nome'))));
          continue;
        }
        await insert(async (l) => { for (const part of B.chunks(l)) await rows(sb.from(t.name).insert(part)); });
      }
      progress('');
      password.value = '';
      say('Dati della vecchia Eureka portati in AirTM: ' + counts + '.' +
          (skipped.length ? ' Colonne del vecchio database non usate dall\'app e quindi saltate: ' + skipped.join(', ') + '.' : '') +
          ' Aprila dal menu per controllarli.');
    } catch (e) {
      progress('');
      say('Dati di Eureka non portati: ' + e.message + '. Puoi riprovare: i dati già portati vengono sostituiti.', true);
    } finally {
      go.disabled = false;
    }
  });
  return form;
}
