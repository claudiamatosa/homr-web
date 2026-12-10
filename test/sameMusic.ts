/**
 * Compares two MusicXML files as music: the same parts, bars, clefs, keys, time signatures, notes, rests, pitches,
 * rhythms, ties, tuplets, chords, grace notes and voices, whatever the layout, units or order of elements.
 */
import { DOMParser } from 'linkedom';

export interface Music {
  parts: { bars: Bar[] }[];
}

interface Bar {
  /** Clef, key and time changes at the start of the bar, as text such as "time 3/4". */
  changes: string[];
  notes: Note[];
}

interface Note {
  /** Such as "F#5", or "rest". */
  pitch: string;
  /** Length in quarter notes, as a reduced fraction such as "3/2"; grace notes have none. */
  length: string;
  /** The written type, such as "quarter", for messages. */
  type: string;
  tie: string;
  tuplet: string;
  chord: boolean;
  /** "grace eighth", "slash 16th", or empty. */
  grace: string;
  voice: number;
  staff: string;
  /** Where the note starts, in quarter notes from the start of the bar. */
  onset: string;
  /** For a chord: each note's pitch, length, tie and tuplet, from the lowest. */
  notes?: string;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
const fraction = (top: number, bottom: number) => {
  const d = gcd(top, bottom) || 1;
  return bottom / d === 1 ? `${top / d}` : `${top / d}/${bottom / d}`;
};
const text = (parent: Element, selector: string) => parent.querySelector(selector)?.textContent?.trim() ?? '';
const children = (parent: Element, name: string) => [...parent.children].filter((child) => child.localName === name);

export function musicOf(xml: string): Music {
  const document = new DOMParser().parseFromString(xml, 'text/xml');
  const parts = [...document.querySelectorAll('part')].map((part) => {
    let divisions = 1;
    const voices = new Map<string, number>();
    const bars = children(part, 'measure').map((measure): Bar => {
      const changes: string[] = [];
      const notes: Note[] = [];
      // Where the next note starts, in divisions; backup and forward move it.
      let cursor = 0;
      let lastStart = 0;
      for (const element of measure.children) {
        if (element.localName === 'attributes') {
          const given = Number(text(element, 'divisions'));
          if (given) divisions = given;
          for (const key of children(element, 'key')) changes.push(`key ${text(key, 'fifths')}`);
          for (const time of children(element, 'time'))
            changes.push(`time ${text(time, 'beats')}/${text(time, 'beat-type')}`);
          for (const clef of children(element, 'clef')) {
            const octave = text(clef, 'clef-octave-change');
            changes.push(
              `clef ${clef.getAttribute('number') ?? '1'} ${text(clef, 'sign')}${text(clef, 'line')}${octave ? ` ${octave}` : ''}`,
            );
          }
        }
        if (element.localName === 'backup') cursor -= Number(text(element, 'duration') || 0);
        if (element.localName === 'forward') cursor += Number(text(element, 'duration') || 0);
        if (element.localName !== 'note') continue;
        const step = text(element, 'pitch > step');
        const alter = Number(text(element, 'pitch > alter') || 0);
        const pitch = step
          ? `${step}${alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter)}${text(element, 'pitch > octave')}`
          : 'rest';
        const grace = element.querySelector('grace');
        const duration = Number(text(element, ':scope > duration') || 0);
        const voice = text(element, 'voice') || '1';
        if (!voices.has(voice)) voices.set(voice, voices.size + 1);
        const actual = text(element, 'time-modification > actual-notes');
        const chord = Boolean(element.querySelector('chord'));
        const start = chord || grace ? lastStart : cursor;
        if (!chord && !grace) {
          lastStart = cursor;
          cursor += duration;
        }
        notes.push({
          pitch,
          length: grace ? '' : fraction(duration, divisions),
          type: text(element, 'type'),
          tie: [...element.querySelectorAll(':scope > tie')].map((tie) => tie.getAttribute('type')).join(' '),
          tuplet: actual ? `${actual}:${text(element, 'time-modification > normal-notes')}` : '',
          chord,
          grace: grace ? `${grace.getAttribute('slash') === 'yes' ? 'slash' : 'grace'} ${text(element, 'type')}` : '',
          voice: voices.get(voice)!,
          staff: text(element, ':scope > staff') || '1',
          onset: fraction(chord || !grace ? start : cursor, divisions),
        });
      }
      return { changes: changes.sort(), notes: withChords(notes) };
    });
    return { bars };
  });
  return { parts };
}

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const height = (pitch: string) => {
  const match = /^([A-G])([#b]*)(-?\d+)$/.exec(pitch);
  if (!match) return -1;
  const alter = [...match[2]].reduce((sum, mark) => sum + (mark === '#' ? 1 : -1), 0);
  return Number(match[3]) * 12 + SEMITONES[match[1]] + alter;
};

/** A chord is one event whose pitch lists its notes from the lowest, whatever order the file wrote them in. */
function withChords(notes: Note[]): Note[] {
  const merged: Note[] = [];
  let chord: Note[] = [];
  const close = () => {
    if (!chord.length) return;
    const sorted = [...chord].sort((a, b) => height(a.pitch) - height(b.pitch));
    merged.push({
      ...chord[0],
      pitch: sorted.map((note) => note.pitch).join('+'),
      chord: chord.length > 1,
      notes: sorted.map((note) => [note.pitch, note.length, note.tie, note.tuplet].join('/')).join('+'),
    });
    chord = [];
  };
  for (const note of notes) {
    if (!note.chord) close();
    chord.push(note);
  }
  close();
  return merged;
}

const describe = (note?: Note) =>
  note
    ? [
        note.grace && `${note.grace} note`,
        note.chord && 'chord',
        `${note.pitch} ${note.type || note.length}`,
        note.tie && `tie ${note.tie}`,
        note.tuplet && `tuplet ${note.tuplet}`,
        note.voice > 1 && `voice ${note.voice}`,
        note.staff !== '1' && `staff ${note.staff}`,
        `at ${note.onset}`,
      ]
        .filter(Boolean)
        .join(' ')
    : 'nothing';

const same = (a?: Note, b?: Note) =>
  a !== undefined &&
  b !== undefined &&
  (['pitch', 'length', 'tie', 'tuplet', 'chord', 'grace', 'voice', 'staff', 'onset', 'notes'] as const).every(
    (key) => a[key] === b[key],
  );

/** What differs, one line each, such as "part 1, bar 12, note 3: expected F#5 quarter, found F5 quarter". */
export function differences(expected: Music, actual: Music): string[] {
  const found: string[] = [];
  if (expected.parts.length !== actual.parts.length)
    found.push(`expected ${expected.parts.length} parts, found ${actual.parts.length}`);
  expected.parts.forEach((part, p) => {
    const other = actual.parts[p];
    if (!other) return;
    if (part.bars.length !== other.bars.length)
      found.push(`part ${p + 1}: expected ${part.bars.length} bars, found ${other.bars.length}`);
    part.bars.forEach((bar, b) => {
      const otherBar = other.bars[b];
      if (!otherBar) return;
      const where = `part ${p + 1}, bar ${b + 1}`;
      if (bar.changes.join(', ') !== otherBar.changes.join(', '))
        found.push(
          `${where}: expected ${bar.changes.join(', ') || 'no changes'}, found ${otherBar.changes.join(', ') || 'no changes'}`,
        );
      for (let n = 0; n < Math.max(bar.notes.length, otherBar.notes.length); n++) {
        const [a, c] = [bar.notes[n], otherBar.notes[n]];
        if (!same(a, c)) {
          const length =
            a && c && a.pitch === c.pitch && a.length !== c.length ? ` (${a.length} against ${c.length} quarters)` : '';
          found.push(`${where}, note ${n + 1}: expected ${describe(a)}, found ${describe(c)}${length}`);
        }
      }
    });
  });
  return found;
}
