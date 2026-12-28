// Home: testo di una bolletta in PDF con pdf.js (Mozilla, licenza Apache 2.0) da CDN con versione fissata,
// scaricato solo al primo file. Le bollette scansionate (immagini) non hanno testo: restituisce ''.
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
let lib = null;

async function pdfjs() {
  if (!lib) {
    lib = import(PDFJS + 'pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
      return m;
    }).catch((e) => { lib = null; throw new Error('non riesco a scaricare il lettore dei PDF (' + e.message + ')'); });
  }
  return lib;
}

// File PDF -> testo di tutte le pagine (una riga per riga del PDF)
export async function pdfText(file) {
  const m = await pdfjs();
  const doc = await m.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.map((it) => (it.str ?? '') + (it.hasEOL ? '\n' : ' ')).join(''));
    }
  } finally {
    doc.destroy();
  }
  return pages.join('\n');
}
