// Ported from homr (https://github.com/liebharc/homr), homr/staff_parsing_tromr.py, AGPL-3.0 with homr's exception.
import type { Image } from './image.ts';
import type { Staff } from './model.ts';
import type { Staff2Score } from './transformer/staff2score.ts';
import { type EncodedSymbol, isUpperOrHasNoPosition } from './transformer/vocabulary.ts';

/** Without a grand staff, symbols the transformer put on a lower staff are left out. */
export const predictBest = (symbols: EncodedSymbol[], staff: Staff) =>
  staff.isGrandstaff ? symbols : symbols.filter((s) => isUpperOrHasNoPosition(s.position));

export async function parseStaffTromr(model: Staff2Score, staff: Staff, image: Image): Promise<EncodedSymbol[]> {
  return predictBest(await model.predict(image), staff);
}
