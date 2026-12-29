// Avvio dell'app: sessione, navigazione a hash (#/vista/parametri) e viste
import { sb, configured, countRows } from './db.js';
import { $, h, say, clearMsg } from './ui.js';
import * as login from './views/login.js';
import * as setup from './views/setup.js';
import * as settings from './views/settings.js';
import * as opening from './views/opening.js';
import * as journal from './views/journal.js';
import * as budget from './views/budget.js';
import * as accounts from './views/accounts.js';
import * as position from './views/position.js';
import * as dashboard from './views/dashboard.js';
import * as closing from './views/closing.js';
import * as importView from './views/import.js';
import * as backup from './views/backup.js';
import * as eureka from './views/eureka.js';
import * as tcg from './views/tcg.js';
import * as home from './views/home.js';
import * as piva from './views/piva.js';
import * as interest from './views/interest.js';

const routes = { dashboard, giornale: journal, budget, partitario: accounts, patrimonio: position, interessi: interest,
                 chiusure: closing, apertura: opening, avvio: setup, impostazioni: settings, importa: importView, backup, eureka, tcg, home, piva };
let session = null;

// Senza piano dei conti si parte dall'Avvio; altrimenti dalla Dashboard, su desktop e telefono
async function defaultRoute() {
  const n = await countRows('accounts');
  if (!n) return 'avvio';
  return 'dashboard';
}

// Logo animato (loop continuo: l'ultimo fotogramma si raccorda con il primo): sul desktop nel menu
// laterale, sul telefono nel pulsante volante del menu. Parte solo quello visibile (l'altro non si
// scarica) e mai con "riduci movimento": lì resta il poster, che è il primo fotogramma.
function setupLogoVideo() {
  const wide = window.matchMedia('(min-width: 56.01rem)');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const play = (v, on) => {
    if (!v) return;
    if (on && !still.matches) {
      v.preload = 'auto';
      v.play().catch(() => {});   // se il browser blocca l'avvio resta il poster
    } else {
      v.pause();
    }
  };
  const sync = () => {
    // in Eureka il menu di AirTM è nascosto: il suo logo animato si ferma (Eureka ha il proprio)
    play($('logo-video'), wide.matches && !document.body.classList.contains('in-eureka'));
    play($('tab-video'), !wide.matches && Boolean(session));
  };
  wide.addEventListener('change', sync);
  still.addEventListener('change', sync);
  sync();
  return sync;
}
let syncLogoVideo = () => {};

// Sul telefono il logo volante in basso a destra apre e chiude la barra verticale delle icone;
// l'icona Impostazioni apre a fianco il riquadro delle sotto-schede
function setMenu(open) {
  document.body.classList.toggle('fab-open', open);
  $('menu-fab')?.setAttribute('aria-expanded', String(open));
  if (!open) setPanel(null);
}
// Riquadro a fianco della barra: Impostazioni (AirTM) o Mastersets (TCG); uno solo alla volta, null = nessuno
const FAB_PANELS = { settings: 'fab-settings', masters: 'fab-masters' };
function setPanel(name) {
  for (const [k, id] of Object.entries(FAB_PANELS)) {
    document.body.classList.toggle(`fab-${k}-open`, k === name);
    $(id)?.setAttribute('aria-expanded', String(k === name));
  }
}
const togglePanel = (name) => setPanel(document.body.classList.contains(`fab-${name}-open`) ? null : name);
const SETTINGS_ROUTES = ['impostazioni', 'chiusure', 'apertura', 'importa', 'backup'];
// Menu laterale: le sotto-schede delle Impostazioni si vedono solo con il gruppo aperto
function setSettingsNav(open) {
  $('nav-settings')?.setAttribute('aria-expanded', String(open));
  if ($('nav-sub')) $('nav-sub').hidden = !open;
}
// Menu laterale di TCG: i masterset si vedono solo con il gruppo «Mastersets» aperto (deciso con Mattia, come le Impostazioni)
function setMastersNav(open) {
  $('nav-masters')?.setAttribute('aria-expanded', String(open));
  if ($('nav-master-sub')) $('nav-master-sub').hidden = !open;
}

async function route() {
  clearMsg();
  const view = $('view');
  if ($('side')) $('side').hidden = !session;
  document.body.classList.toggle('auth', Boolean(session));   // con l'accesso compare il menu laterale
  document.body.classList.remove('booting');                    // ora si sa se c'è una sessione
  // gli elementi del guscio possono mancare se il browser tiene ancora un index.html vecchio: mai bloccarsi
  for (const id of ['menu-fab', 'fab-bar', 'fab-panel', 'fab-masters-panel', 'fab-dim']) if ($(id)) $(id).hidden = !session;
  syncLogoVideo();
  setMenu(false);
  if (!session) {
    login.render(view);
    return;
  }

  // #/vista/parametri?chiave=valore: la parte dopo ? arriva alla vista come query
  const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name, ...params] = path.split('/');
  const query = new URLSearchParams(qs);
  // indirizzo vecchio delle schede conto: si passa al Partitario con gli stessi parametri
  if (name === 'schede') {
    location.replace(['#/partitario', ...params].join('/'));
    return;
  }
  try {
    if (!routes[name]) {
      location.replace('#/' + await defaultRoute()); // fa scattare di nuovo route()
      return;
    }
    // Voce del menu da evidenziare: le Impostazioni hanno una voce per scheda (senza scheda è la prima);
    // l'Apertura anno non è nel menu, ci si arriva dalle Chiusure, che restano evidenziate
    const navName = name === 'impostazioni' ? 'impostazioni/' + (params[0] || 'patrimoniali')
      : name === 'apertura' ? 'chiusure' : name === 'tcg' ? 'tcg/' + (params[0] || 'raw')
      : name === 'home' ? 'home/' + (params[0] || 'panoramica')
      : name === 'piva' ? 'piva/' + (params[0] || 'panoramica') : name;
    for (const a of document.querySelectorAll('#nav a[data-route], #fab-bar a[data-route], .fab-panel a[data-route]')) {
      if (a.dataset.route === navName) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    // nelle pagine delle Impostazioni il gruppo del menu laterale è aperto, altrove chiuso
    setSettingsNav(SETTINGS_ROUTES.includes(name));
    setMastersNav(name === 'tcg' && params[0] === 'mastersets');
    // telefono: l'icona Impostazioni della barra si accende nelle sue sotto-schede
    if (SETTINGS_ROUTES.includes(name)) $('fab-settings')?.setAttribute('aria-current', 'page');
    else $('fab-settings')?.removeAttribute('aria-current');
    if (name === 'tcg' && params[0] === 'mastersets') $('fab-masters')?.setAttribute('aria-current', 'page');
    else $('fab-masters')?.removeAttribute('aria-current');
    // Eureka occupa tutta la pagina (sul desktop senza il menu di AirTM); il selettore AirTM/Eureka segue
    document.body.classList.toggle('in-eureka', name === 'eureka');
    syncLogoVideo();
    // sezione dell'app: il selettore la evidenzia; in TCG, Home e P.IVA il menu mostra le loro schede (CSS: body.in-tcg, body.in-home, body.in-piva)
    const app = ['eureka', 'tcg', 'home', 'piva'].includes(name) ? name : 'airtm';
    document.body.classList.toggle('in-tcg', app === 'tcg');
    document.body.classList.toggle('in-home', app === 'home');
    document.body.classList.toggle('in-piva', app === 'piva');
    for (const a of document.querySelectorAll('.app-switch a')) {
      if (a.dataset.app === app) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    await routes[name].render(view, { session, params, query });
  } catch (e) {
    view.replaceChildren();
    say('Non riesco a leggere i dati: ' + e.message + '. Controlla di aver eseguito lo script SQL.', true);
  }
}

if (!configured) {
  $('view').replaceChildren(h('p', { class: 'narrow' },
    'Mancano i dati del progetto. Apri ', h('code', null, 'index.html'), ', inserisci in ',
    h('code', null, 'APP_CONFIG'), ' l\'URL e la chiave anon di Project Settings → API e ricarica la pagina. ',
    'Usa solo la chiave pubblica (anon), mai la ', h('code', null, 'service_role'), '.'));
} else {
  // Eureka (nella cartella eureka/, stessa origine) usa la sessione di AirTM: supabase-js la rinnova da sé
  window.airtmSession = async () => (await sb.auth.getSession()).data.session;
  window.addEventListener('hashchange', route);
  syncLogoVideo = setupLogoVideo();
  $('menu-fab')?.addEventListener('click', () => setMenu(!document.body.classList.contains('fab-open')));
  $('nav-settings')?.addEventListener('click', () => setSettingsNav($('nav-settings').getAttribute('aria-expanded') !== 'true'));
  $('nav-masters')?.addEventListener('click', () => setMastersNav($('nav-masters').getAttribute('aria-expanded') !== 'true'));
  $('fab-settings')?.addEventListener('click', () => togglePanel('settings'));
  $('fab-masters')?.addEventListener('click', () => togglePanel('masters'));
  // un tocco fuori dal menu lo chiude; scegliendo una voce si chiude da solo
  document.addEventListener('click', (ev) => {
    if (document.body.classList.contains('fab-open') && !ev.target.closest('#fab-bar, .fab-panel, #menu-fab')) setMenu(false);
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') setMenu(false); });
  for (const id of ['fab-bar', 'fab-panel', 'fab-masters-panel']) $(id)?.addEventListener('click', (ev) => { if (ev.target.closest('a')) setMenu(false); });

  const logout = async () => {
    const { error } = await sb.auth.signOut();
    if (error) say('Uscita non riuscita: ' + error.message + '.', true);
  };
  $('btn-logout')?.addEventListener('click', logout);
  $('btn-logout-m')?.addEventListener('click', logout);

  // Ridisegna solo quando cambia l'utente: i rinnovi del token non devono cancellare i form aperti
  sb.auth.onAuthStateChange((event, s) => {
    const changed = (s?.user?.id ?? null) !== (session?.user?.id ?? null);
    session = s;
    if (changed || event === 'INITIAL_SESSION') setTimeout(route, 0);
  });
}
