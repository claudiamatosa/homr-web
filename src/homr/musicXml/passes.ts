// Ported from homr (https://github.com/liebharc/homr), homr/music_xml/passes.py, AGPL-3.0 with homr's exception.
// Passes that complete the model after all tokens are laid out, in the order of PASSES.
import { Fraction } from '../fraction.ts';
import { addAccidentals } from './accidentals.ts';
import { getXmlVoice } from './builder.ts';
import { BEAMS_PER_TYPE } from './mapping.ts';
import * as m from './model.ts';
import { markTuplets } from './tuplets.ts';

/** Stable, non-overlapping voices per staff for each measure. */
function rebalanceVoices(part: m.Part) {
  for (const measure of part.measures) if (!measure.isRestFiller) rebalanceMeasure(measure);
}

const sameEvent = (a: m.Note, b: m.Note) => a.staff === b.staff && a.start === b.start && a.end === b.end;

function rebalanceMeasure(measure: m.Measure) {
  const events: m.Note[][] = [];
  for (const note of measure.notes()) {
    const last = events.length ? events[events.length - 1][0] : null;
    if (note.isChord && last !== null && sameEvent(last, note)) events[events.length - 1].push(note);
    else events.push([note]);
  }
  const byStaff = new Map<number, m.Note[][]>();
  for (const event of events) byStaff.set(event[0].staff, [...(byStaff.get(event[0].staff) ?? []), event]);
  for (const [staff, staffEvents] of byStaff) {
    let active: [number, number][] = [];
    for (const event of [...staffEvents].sort((a, b) => a[0].start - b[0].start || a[0].end - b[0].end)) {
      const first = event[0];
      active = active.filter(([end]) => end > first.start);
      const used = new Set(active.map(([, voice]) => voice));
      // The second voice of the model (such as upper2) prefers the second voice.
      let voice = first.isSecondVoice ? 2 : 1;
      if (used.has(voice)) for (voice = 1; used.has(voice); voice++);
      active.push([first.end, voice]);
      for (const note of event) note.voice = getXmlVoice(staff, voice - 1);
    }
  }
}

/** The model learns slurs and ties as one class: a slur between the same pitches of a voice's next chord is a tie. */
function convertTies(part: m.Part) {
  const previous = new Map<string, m.Note[]>();
  for (const measure of part.measures)
    for (const event of measure.chords()) {
      const key = `${event[0].staff},${event[0].voice}`;
      const before = previous.get(key);
      previous.set(key, event);
      if (before !== undefined) tieEvent(before, event);
    }
}

const slurOf = (note: m.Note, type: string) => note.slurs.find((s) => s.type === type) ?? null;

function tieEvent(before: m.Note[], after: m.Note[]) {
  let isTied = false;
  for (const startNote of before) {
    const begin = slurOf(startNote, 'start');
    if (begin === null || startNote.pitch === null) continue;
    for (const stopNote of after) {
      if (stopNote.pitch === null || stopNote.pitch.key() !== startNote.pitch.key()) continue;
      const end = slurOf(stopNote, 'stop');
      if (end === null) continue;
      startNote.slurs.splice(startNote.slurs.indexOf(begin), 1);
      stopNote.slurs.splice(stopNote.slurs.indexOf(end), 1);
      startNote.ties.unshift('start');
      stopNote.ties.unshift('stop');
      isTied = true;
      break;
    }
  }
  if (isTied && before.length > 1 && after.length > 1) {
    // A tied chord is engraved with a tie on every held notehead.
    const afterByPitch = new Map(after.filter((n) => n.pitch !== null).map((n) => [n.pitch!.key(), n]));
    for (const startNote of before) {
      if (startNote.pitch === null) continue;
      const held = afterByPitch.get(startNote.pitch.key());
      if (held === undefined || startNote.ties.includes('start') || held.ties.includes('stop')) continue;
      startNote.ties.unshift('start');
      held.ties.unshift('stop');
    }
  }
}

/** Where a staff has two voices in a measure, the first has stems up, the second down. */
function addStems(part: m.Part) {
  for (const measure of part.measures) {
    const notes = measure.notes().filter((n) => !n.isRest);
    for (const staff of new Set(notes.map((n) => n.staff))) {
      const onStaff = notes.filter((n) => n.staff === staff);
      if (new Set(onStaff.filter((n) => n.position).map((n) => n.isSecondVoice)).size < 2) continue;
      for (const note of onStaff) note.stem = note.isSecondVoice ? 'down' : 'up';
    }
  }
}

interface BeamEvent {
  notes: m.Note[];
  isGrace: boolean;
  state: string | null;
  start: [number, number];
  end: [number, number];
}
const positionOf = (e: BeamEvent) => e.notes[0].position ?? '';
const staffOf = (e: BeamEvent) => e.notes[0].staff;
const compareTimes = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];
const beamCount = (note: m.Note) => BEAMS_PER_TYPE[note.type ?? ''] ?? 0;

/** Turns the primary beam states into complete beams, grouped per position of the model. */
function convertBeams(part: m.Part) {
  const openGroups = new Map<string, BeamEvent[]>();
  const groups: BeamEvent[][] = [];
  const close = (key: string) => {
    const group = openGroups.get(key) ?? [];
    openGroups.delete(key);
    if (group.length >= 2) groups.push(group);
  };
  for (const event of beamEvents(part)) {
    const key = `${positionOf(event)}|${event.isGrace}`;
    if (event.state === null || beamCount(event.notes[0]) === 0) {
      close(key);
      continue;
    }
    if (event.state === 'begin') close(key);
    else if (!openGroups.has(key)) {
      const other = crossStaffGroup(openGroups, event);
      if (other !== null) {
        openGroups.get(other)!.push(event);
        if (event.state === 'end') close(other);
        continue;
      }
    }
    if (!openGroups.has(key)) openGroups.set(key, []);
    openGroups.get(key)!.push(event);
    if (event.state === 'end') close(key);
  }
  for (const key of [...openGroups.keys()]) close(key);
  for (const group of groups) {
    joinVoice(group);
    writeBeams(group.map((e) => e.notes[0]));
  }
}

/** A beam across staves belongs to the voice of the staff with most of its notes; on a tie, the lower staff. */
function joinVoice(group: BeamEvent[]) {
  const staves = new Map<number, number>();
  for (const event of group) staves.set(staffOf(event), (staves.get(staffOf(event)) ?? 0) + 1);
  const main = [...staves.keys()].reduce((a, b) =>
    staves.get(b)! > staves.get(a)! || (staves.get(b) === staves.get(a) && b > a) ? b : a,
  );
  const voice = group.find((e) => staffOf(e) === main)!.notes[0].voice;
  for (const event of group) for (const note of event.notes) note.voice = voice;
}

function beamEvents(part: m.Part): BeamEvent[] {
  const events: BeamEvent[] = [];
  for (const [measureNo, measure] of part.measures.entries())
    for (const chord of measure.chords()) {
      const first = chord[0];
      const state = chord.find((n) => n.beamState)?.beamState ?? null;
      if (first.position === null || first.isRest) continue;
      events.push({
        notes: chord,
        isGrace: first.isGrace,
        state,
        start: [measureNo, first.start],
        end: [measureNo, first.end],
      });
    }
  return events.sort((a, b) => compareTimes(a.start, b.start));
}

/** The open group on the other staff that the event can continue, if there is exactly one. */
function crossStaffGroup(openGroups: Map<string, BeamEvent[]>, event: BeamEvent): string | null {
  const candidates = [...openGroups.entries()]
    .filter(
      ([key, group]) =>
        key.endsWith(`|${event.isGrace}`) &&
        staffOf(group[0]) !== staffOf(event) &&
        compareTimes(group[group.length - 1].end, event.start) <= 0,
    )
    .map(([key]) => key);
  return candidates.length === 1 ? candidates[0] : null;
}

function writeBeams(notes: m.Note[]) {
  const counts = notes.map(beamCount);
  for (const [index, note] of notes.entries())
    for (let level = 1; level <= counts[index]; level++) {
      const hasPrevious = index > 0 && counts[index - 1] >= level;
      const hasNext = index < notes.length - 1 && counts[index + 1] >= level;
      const beam =
        hasPrevious && hasNext
          ? 'continue'
          : hasPrevious
            ? 'end'
            : hasNext
              ? 'begin'
              : index === 0
                ? 'forward hook'
                : 'backward hook';
      note.beams.push([level, beam]);
    }
}

export const PASSES = [rebalanceVoices, convertTies, addAccidentals, addStems, convertBeams, markTuplets];

/** A part with nothing in its first measure gets a rest there as short as another part's pickup. */
export function shortenMeasureRestsInPickup(parts: m.Part[]) {
  if (parts.some((p) => !p.measures.length || p.divisions <= 0)) return;
  const played = parts
    .filter((p) => p.measures[0].notes().some((n) => !n.isRest))
    .map((p) => new Fraction(p.measures[0].end(), p.divisions));
  if (!played.length) return;
  const pickup = played.reduce((a, b) => (b.compare(a) > 0 ? b : a));
  for (const part of parts) {
    const measure = part.measures[0];
    const duration = Math.max(1, Math.trunc((pickup.numerator * part.divisions) / pickup.denominator));
    const notes = measure.notes();
    if (!notes.length) {
      for (const staff of part.hasTwoStaves ? [1, 2] : [1])
        measure.items.push(new m.Note(staff, staff === 1 ? 1 : 5, { isMeasureRest: true, duration }));
      continue;
    }
    if (notes.every((n) => n.isMeasureRest) && new Fraction(measure.end(), part.divisions).compare(pickup) > 0)
      for (const note of notes) note.duration = duration;
  }
}
