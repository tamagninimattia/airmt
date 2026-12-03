// Eureka (portafoglio titoli) dentro AirTM: è un'app a sé, nella cartella eureka/, aperta in un riquadro
// a tutta pagina. Stessa origine, stesso progetto Supabase e stessa sessione (window.airtmSession in app.js);
// stile e codice restano separati da quelli di AirTM. Sul desktop si torna con "Passa ad AirTM" nel suo
// menu o con il selettore in cima al menu di AirTM; sul telefono il logo volante resta sopra.

export function render(root) {
  const frame = document.createElement('iframe');
  frame.className = 'eureka-frame';
  frame.title = 'Eureka';
  frame.src = 'eureka/index.html';
  root.replaceChildren(frame);
}
