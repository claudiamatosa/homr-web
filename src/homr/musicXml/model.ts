// Ported from homr (https://github.com/liebharc/homr), homr/music_xml/model.py, AGPL-3.0 with homr's exception.
// A typed model of MusicXML: the builder makes it from tokens, the passes complete it, the writer writes it. Notes know
// when they start; the writer adds the backups and forwards.

export class Pitch {
  constructor(
    public step: string,
    public octave: string,
    public alter: number | null = null,
  ) {}

  key = () => `${this.step}|${this.alter === null ? '' : this.alter}|${this.octave}`;
}

export class Slur {
  constructor(
    public type: string,
    public number: number | null = null,
  ) {}
}

export class Note {
  pitch: Pitch | null = null;
  isChord = false;
  isGrace = false;
  isMeasureRest = false;
  duration: number | null = null;
  type: string | null = null;
  dots = 0;
  accidental: string | null = null;
  timeModification: [number, number] | null = null;
  /** The model's position, such as upper2; null for rests that fill a measure. */
  position: string | null = null;
  /** The primary beam as the model predicted it. */
  beamState: string | null = null;
  beams: [number, string][] = [];
  stem: string | null = null;
  hasTremolo = false;
  ties: string[] = [];
  direct: string[] = [];
  tuplets: string[] = [];
  articulations: string[] = [];
  ornaments: [string, Record<string, string>, string | null][] = [];
  slurs: Slur[] = [];
  imagePosition: [number, number] | null = null;
  /** In divisions from the start of the measure. */
  start = 0;

  constructor(
    public staff: number,
    public voice: number,
    init: Partial<Note> = {},
  ) {
    Object.assign(this, init);
  }

  get end() {
    return this.start + (this.duration ?? 0);
  }
  get isRest() {
    return this.pitch === null;
  }
  get isSecondVoice() {
    return (this.position ?? '').endsWith('2');
  }
}

export class Clef {
  constructor(
    public staff: number,
    public sign: string,
    public line: string,
    public octaveChange: number,
    public time = 0,
  ) {}
}

export class Key {
  constructor(
    public fifths: number,
    public staff: number | null = null,
    public time = 0,
  ) {}
}

export class Time {
  constructor(
    public beats: string,
    public beatType: string,
    public time = 0,
  ) {}
}

export class MultipleRest {
  constructor(
    public measures: number,
    public time = 0,
  ) {}
}

export type Attribute = Clef | Key | Time | MultipleRest;
export const isAttribute = (item: Item): item is Attribute =>
  item instanceof Clef || item instanceof Key || item instanceof Time || item instanceof MultipleRest;

export class Dynamics {
  constructor(
    public staff: number,
    public marks: [string, string | null][],
    public time = 0,
  ) {}
}

export class OctaveShift {
  constructor(
    public staff: number,
    public type: string,
    public placement: string,
    public time = 0,
  ) {}
}

export class Metronome {
  constructor(
    public perMinute: number,
    public tempo: number,
    public time = 0,
  ) {}
}

export class NewSystem {
  constructor(public time = 0) {}
}

export class BarStyle {
  constructor(public style: string) {}
}

export class Ending {
  constructor(
    public type: string,
    public number: number,
  ) {}
}

export class Repeat {
  constructor(public direction: string) {}
}

export class Barline {
  children: (BarStyle | Ending | Repeat)[] = [];
  constructor(
    public location: string,
    public time = 0,
  ) {}
}

export type Item = Note | Attribute | Dynamics | OctaveShift | Metronome | NewSystem | Barline;

export class Measure {
  items: Item[] = [];
  constructor(
    public number: number,
    /** Added for a multi-measure rest: its voices aren't rebalanced. */
    public isRestFiller = false,
  ) {}

  notes = () => this.items.filter((item): item is Note => item instanceof Note);
  hasNotes = () => this.items.some((item) => item instanceof Note);

  /** The notes, a chord as one list. */
  chords(): Note[][] {
    const result: Note[][] = [];
    for (const note of this.notes()) {
      if (note.isChord && result.length) result[result.length - 1].push(note);
      else result.push([note]);
    }
    return result;
  }

  /** Where the last note ends. */
  end = () => Math.max(0, ...this.notes().map((n) => n.end));

  barline(location: string): Barline {
    for (const item of this.items) if (item instanceof Barline && item.location === location) return item;
    const barline = new Barline(location);
    this.items.push(barline);
    return barline;
  }
}

export class Part {
  measures: Measure[] = [];
  /** Per quarter note. */
  divisions = 0;
  constructor(
    public id: string,
    public hasTwoStaves: boolean,
  ) {}
}
