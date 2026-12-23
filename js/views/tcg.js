// TCG (deciso con Mattia): la collezione di carte collezionabili, sezione dell'app accanto ad AirTM ed Eureka.
// Una scheda per categoria (#/tcg/<scheda>), per ora vuote: si riempiono più avanti.
import { h } from '../ui.js';

export const TCG_TABS = {
  raw: 'Carte singole Raw',
  gradate: 'Carte singole gradate',
  sealed: 'Prodotti sealed',
  mastersets: 'Mastersets'
};

export async function render(root, { params }) {
  const tab = params[0];
  // senza scheda (o con una che non c'è) si apre la prima
  if (!TCG_TABS[tab]) {
    location.replace('#/tcg/raw');
    return;
  }
  root.replaceChildren(h('div', { class: 'tcg' }, h('h1', null, TCG_TABS[tab])));
}
