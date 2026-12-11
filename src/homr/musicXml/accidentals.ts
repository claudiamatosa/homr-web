// Ported from homr (https://github.com/liebharc/homr), homr/music_xml/accidentals.py, AGPL-3.0 with homr's exception.
// Printed accidentals, from the sounding pitches of the model.
import { ALTER_TO_ACCIDENTAL } from './mapping.ts';
import * as m from './model.ts';

function keySignatureAlters(fifths: number): Map<string, number> {
  if (fifths > 0) return new Map([...'FCGDAEB'.slice(0, fifths)].map((step) => [step, 1]));
  if (fifths < 0) return new Map([...'BEADGCF'.slice(0, -fifths)].map((step) => [step, -1]));
  return new Map();
}

/** Adds printed signs to the notes, without changing sounding pitches. */
export function addAccidentals(part: m.Part) {
  let keyAlters = new Map<string, number>();
  for (const measure of part.measures) {
    for (const item of measure.items) if (item instanceof m.Key) keyAlters = keySignatureAlters(item.fifths);
    addMeasureAccidentals(measure, keyAlters);
  }
}

/** A sign holds until the end of the measure for its staff, step and octave. */
function addMeasureAccidentals(measure: m.Measure, keyAlters: Map<string, number>) {
  // A note tied into the first measure of a new line restates its sign.
  const newLine = measure.items.some((item) => item instanceof m.NewSystem);
  const active = new Map<string, number>();
  const printed = new Set<string>();
  // Grace notes share the onset of the note they precede, but sound first.
  const notes = measure.notes().sort((a, b) => a.start - b.start || Number(!a.isGrace) - Number(!b.isGrace));
  for (const note of notes) {
    if (note.pitch === null || (note.ties.includes('stop') && !(newLine && note.start === 0))) continue;
    const step = note.pitch.step;
    const pitchKey = `${note.staff}|${step}|${note.pitch.octave}`;
    const alter = Math.trunc(note.pitch.alter ?? 0);
    if (alter !== (active.get(pitchKey) ?? keyAlters.get(step) ?? 0)) {
      // Two voices on the same note at the same time share one sign.
      const unison = `${note.start}|${pitchKey}|${alter}`;
      if (note.isGrace || !printed.has(unison)) {
        note.accidental = ALTER_TO_ACCIDENTAL[alter];
        if (!note.isGrace) printed.add(unison);
      }
    }
    active.set(pitchKey, alter);
  }
}
