// TCG, prodotti sealed: controlli, ordine, gruppi per tipo, ricerca, misure della foto
import { test, eq, ok } from './runner.js';
import { SEALED_TYPES, validateSealed, sortSealed, groupSealed, matchSealed, fitSize } from '../js/tcg-sealed-model.js';

test('Sealed controlli: tipo, lingua e quantità obbligatori, espansione facoltativa', () => {
  const r = validateSealed({ product_type: 'ETB', language: 'IT', quantity: ' 2 ', description: '  Pokémon Center ', status: 'wish',
                             set_name: 'Evoluzioni Prismatiche', set_code: 'PRE', tcgdex_set: 'sv08.5' });
  eq(r.errors, []);
  eq(r.row, { product_type: 'ETB', language: 'IT', quantity: 2, description: 'Pokémon Center', status: 'wish',
              set_name: 'Evoluzioni Prismatiche', set_code: 'PRE', tcgdex_set: 'sv08.5' });
  const bad = validateSealed({ product_type: 'Scatola', language: 'XX', quantity: '0', description: 'x'.repeat(201) });
  eq(bad.errors.length, 4);
  ok(validateSealed({ product_type: 'Tin', language: 'EN', quantity: '1,5' }).errors.length === 1, 'quantità non intera');
  eq(validateSealed({ product_type: 'Tin', language: 'EN', quantity: 1, status: 'boh' }).row.status, 'owned');
  eq(validateSealed({ product_type: 'Tin', language: 'EN', quantity: 1 }).row.set_name, null);
});

test('Sealed ordine e gruppi per tipo, con il numero di pezzi', () => {
  const list = [
    { id: 1, product_type: 'Tin', set_name: 'B', language: 'IT', quantity: 1 },
    { id: 2, product_type: 'ETB', set_name: 'Z', language: 'IT', quantity: 2 },
    { id: 3, product_type: 'ETB', set_name: 'A', language: 'JP', quantity: 1 },
    { id: 4, product_type: 'ETB', set_name: 'A', language: 'IT', quantity: 3 },
  ];
  eq(sortSealed(list).map((p) => p.id), [4, 3, 2, 1]);
  eq(groupSealed(list).map((g) => `${g.type} ${g.items.length} ${g.pieces}`), ['ETB 3 6', 'Tin 1 1']);
  eq(SEALED_TYPES.length, 7);
  eq(SEALED_TYPES.at(-1), 'Booster Pack');
  // ordine scelto trascinando: prima di espansione e lingua; i nuovi (senza posizione) in fondo al tipo
  const sorted = [...list.map((p) => ({ ...p })), { id: 5, product_type: 'ETB', set_name: 'A', language: 'IT', quantity: 1 }];
  sorted.find((p) => p.id === 2).sort_order = 1;
  sorted.find((p) => p.id === 3).sort_order = 2;
  sorted.find((p) => p.id === 4).sort_order = 3;
  eq(sortSealed(sorted).map((p) => p.id), [2, 3, 4, 5, 1]);
});

test('Sealed ricerca e misure della foto', () => {
  const p = { product_type: 'Minitin', set_name: 'Evoluzioni Prismatiche', set_code: 'PRE', language: 'JP', description: 'Artwork Sylveon' };
  ok(matchSealed(p, 'minitin sylveon') && matchSealed(p, 'giapponese pre') && matchSealed(p, '') && !matchSealed(p, 'etb'));
  eq(fitSize(3000, 2000), { w: 1000, h: 667 });
  eq(fitSize(400, 600), { w: 400, h: 600 });
});
