// Ported from homr (https://github.com/liebharc/homr), homr/circle_of_fifths.py, AGPL-3.0 with homr's exception.
import { type EncodedSymbol, empty } from './transformer/vocabulary.ts';

/** The symbols with natural signs removed. */
export const stripNaturals = (symbols: EncodedSymbol[]) =>
  symbols.map((s) => (s.lift === 'N' ? s.changeLift(empty) : s));
