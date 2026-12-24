// Aiuti per il DOM condivisi dalle viste.

export const $ = (id) => document.getElementById(id);

// Crea un elemento: h('button', { class: 'quiet', onclick: fn }, 'Salva').
// I figli si aggiungono prima degli attributi, così value funziona anche sui select.
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value' || k === 'checked' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return el;
}

export function say(text, isError) {
  const el = $('msg');
  el.textContent = text;
  el.className = 'show' + (isError ? ' error' : '');
}

export function clearMsg() { $('msg').className = ''; }

// Disattiva il pulsante finché fn non termina; gli errori finiscono nel messaggio
export async function busy(button, label, fn) {
  button.disabled = true;
  clearMsg();
  try {
    await fn();
  } catch (e) {
    say(label + ' non riuscito: ' + e.message + '.', true);
  } finally {
    button.disabled = false;
  }
}

// Dialogo di conferma; restituisce true se l'utente conferma
export function confirmBox({ title, lines = [], ok = 'Conferma', danger = false }) {
  return new Promise((resolve) => {
    // finish rimuove subito il dialogo; l'evento close copre la chiusura con Esc
    const finish = (result) => { dlg.close(); dlg.remove(); resolve(result); };
    const dlg = h('dialog', { class: 'sheet small' },
      h('h2', null, title),
      lines.map((t) => h('p', null, t)),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: danger ? 'danger' : null, onclick: () => finish(true) }, ok),
        h('button', { type: 'button', class: 'quiet', onclick: () => finish(false) }, 'Annulla')));
    dlg.addEventListener('close', () => finish(false));
    document.body.append(dlg);
    dlg.showModal();
  });
}

// Dialogo con un campo di testo obbligatorio. Restituisce { value } se si conferma,
// { alt: true } se si sceglie il pulsante alternativo (alt: { label, danger }), null se si annulla.
export function promptBox({ title, lines = [], label, value = '', ok = 'Salva', alt = null, maxlength = 60 }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      dlg.close(); dlg.remove(); resolve(result);
    };
    const input = h('input', { id: 'prompt-input', autocomplete: 'off', maxlength, value });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true }, 'Scrivi un nome.');
    const form = h('form', { method: 'dialog', novalidate: true },
      h('h2', null, title),
      lines.map((t) => h('p', null, t)),
      h('div', { class: 'field' }, h('label', { for: 'prompt-input' }, label), input),
      error,
      h('div', { class: 'actions' },
        h('button', { type: 'submit' }, ok),
        h('button', { type: 'button', class: 'quiet', onclick: () => finish(null) }, 'Annulla'),
        alt && h('button', { type: 'button', class: (alt.danger ? 'danger ' : '') + 'quiet push',
                             onclick: () => finish({ alt: true }) }, alt.label)));
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!input.value.trim()) {
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      finish({ value: input.value.trim() });
    });
    const dlg = h('dialog', { class: 'sheet small' }, form);
    dlg.addEventListener('close', () => finish(null));
    document.body.append(dlg);
    dlg.showModal();
    input.select();
  });
}

// Avvisi dei controlli (quadrature, Var, ...): se è tutto a posto non si vede nulla; altrimenti
// un simbolo di alert con il numero degli avvisi, che cliccato apre l'elenco (deciso con Mattia).
// items: elementi li (null e false ignorati). box: il riquadro da riusare quando gli avvisi si
// aggiornano senza ridisegnare la pagina (resta aperto se lo era).
export function alertsMark(items, box = h('details', { class: 'alerts' })) {
  const list = items.flat(Infinity).filter(Boolean);
  box.hidden = !list.length;
  if (!list.length) box.open = false;
  const icon = h('span', { class: 'alerts-ico', 'aria-hidden': 'true' });
  icon.innerHTML = '<svg class="ico" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/></svg>';
  const n = list.length;
  box.replaceChildren(
    h('summary', { title: n === 1 ? '1 avviso' : n + ' avvisi', 'aria-label': (n === 1 ? '1 avviso' : n + ' avvisi') + ': mostra' },
      icon, h('span', { class: 'alerts-n' }, n)),
    h('ul', { class: 'checks', role: 'status' }, list));
  return box;
}

// L'elenco degli avvisi si chiude cliccando fuori o con Esc
document.addEventListener('click', (ev) => {
  for (const d of document.querySelectorAll('details.alerts[open]')) if (!d.contains(ev.target)) d.open = false;
});
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  for (const d of document.querySelectorAll('details.alerts[open]')) { d.open = false; d.querySelector('summary')?.focus(); }
});

// Pagina vuota quando non esiste ancora nessun anno
export function noYear(root, title) {
  root.replaceChildren(h('div', { class: 'narrow' }, h('h1', null, title),
    h('p', null, 'Non hai ancora creato nessun anno. ', h('a', { href: '#/avvio' }, 'Crea il primo anno'), '.')));
}

// Finestra di una categoria (preferiti del Giornale, sottocollezioni di TCG): nome e colore (colors: [{ key, label }],
// classi cat-<key> della palette dell'app), più "Elimina" per una categoria esistente.
// Restituisce { name, color }, { remove: true } oppure null.
export function groupDialog({ title, name = '', color = null, ok, canDelete = false, colors = [] }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(v); };
    const input = h('input', { id: 'grp-name', autocomplete: 'off', maxlength: 40, value: name });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true }, 'Scrivi un nome.');
    const swatch = (key, label) => h('label', { class: 'swatch-pick' + (key ? ' cat-' + key : ' none'), title: label },
      h('input', { type: 'radio', name: 'grp-color', value: key ?? '', checked: (color ?? null) === key }),
      h('span', { class: 'swatch-dot', 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }, label));
    const form = h('form', { method: 'dialog', novalidate: true },
      h('h2', null, title),
      h('div', { class: 'field' }, h('label', { for: 'grp-name' }, 'Nome'), input),
      h('fieldset', { class: 'swatches' }, h('legend', null, 'Colore'),
        swatch(null, 'Nessun colore'), colors.map((c) => swatch(c.key, c.label))),
      error,
      h('div', { class: 'actions' },
        h('button', { type: 'submit' }, ok),
        h('button', { type: 'button', class: 'quiet', onclick: () => finish(null) }, 'Annulla'),
        canDelete && h('button', { type: 'button', class: 'danger quiet push', onclick: () => finish({ remove: true }) }, 'Elimina')));
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!input.value.trim()) { error.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
      finish({ name: input.value.trim(), color: form.querySelector('input[name=grp-color]:checked')?.value || null });
    });
    const dlg = h('dialog', { class: 'sheet small' }, form);
    dlg.addEventListener('close', () => finish(null));
    document.body.append(dlg);
    dlg.showModal();
    input.select();
  });
}

