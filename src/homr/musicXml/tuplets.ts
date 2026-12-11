// Ported from homr (https://github.com/liebharc/homr), homr/music_xml/tuplets.py, AGPL-3.0 with homr's exception.
// Where tuplets start and stop, per voice once the voices are final.
import { Fraction } from '../fraction.ts';
import type * as m from './model.ts';

/** Start and duration in whole notes of each chord of a run of tuplet chords. */
type Run = [m.Note[], Fraction, Fraction][];

/** A tuplet ends with the chord that ends on the beat grid again, such as after three eighth triplets. */
export function markTuplets(part: m.Part) {
  const whole = 4 * part.divisions;
  if (whole <= 0) return;
  for (const measure of part.measures) {
    const byVoice = new Map<number, m.Note[][]>();
    for (const chord of measure.chords())
      if (!chord[0].isGrace) byVoice.set(chord[0].voice, [...(byVoice.get(chord[0].voice) ?? []), chord]);
    for (const chords of byVoice.values()) {
      let run: Run = [];
      let runFormat: string | null = null;
      for (const chord of [...chords].sort((a, b) => a[0].start - b[0].start)) {
        const tuplet = chord.filter((n) => n.timeModification !== null);
        const chordFormat = tuplet.length ? tuplet[0].timeModification!.join(',') : null;
        if (chordFormat !== runFormat && run.length) {
          markRun(run);
          run = [];
        }
        runFormat = chordFormat;
        if (tuplet.length)
          run.push([tuplet, new Fraction(chord[0].start, whole), new Fraction(tuplet[0].duration ?? 0, whole)]);
      }
      if (run.length) markRun(run);
    }
  }
}

/** Splits consecutive tuplet chords into tuplets: by their own length, or else where they reach the beat grid. */
function markRun(run: Run) {
  const byLength = split(run, (_start, total) => total);
  const byGrid = split(run, (_start, _total, end) => end);
  const [tuplets, leftOver] = byLength[1].length <= byGrid[1].length ? byLength : byGrid;
  if (leftOver.length) tuplets.push([leftOver[0], leftOver[leftOver.length - 1]]);
  for (const [first, last] of tuplets) {
    for (const note of run[first][0]) note.tuplets.push('start');
    for (const note of run[last][0]) note.tuplets.push('stop');
  }
}

/** The complete tuplets as [first, last] indices into the run, and the indices left over. */
function split(
  run: Run,
  measure: (start: Fraction, total: Fraction, end: Fraction) => Fraction,
): [[number, number][], number[]] {
  const tuplets: [number, number][] = [];
  let pending: number[] = [];
  let total = Fraction.ZERO;
  for (const [index, [, start, duration]] of run.entries()) {
    pending.push(index);
    total = total.add(duration);
    const denominator = measure(start, total, start.add(duration)).denominator;
    if ((denominator & (denominator - 1)) === 0) {
      tuplets.push([pending[0], index]);
      pending = [];
      total = Fraction.ZERO;
    }
  }
  return [tuplets, pending];
}
