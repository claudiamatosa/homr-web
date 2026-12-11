// Ported from homr (https://github.com/liebharc/homr), homr/music_xml/builder.py, AGPL-3.0 with homr's exception.
// Tokens to the model, one handler per kind of token group.
import { DURATION_OF_QUARTER } from '../constants.ts';
import { Fraction } from '../fraction.ts';
import { pyRound } from '../python.ts';
import {
  type EncodedSymbol,
  empty,
  isLowerPosition,
  nonote,
  OCTAVE_SHIFT_STOP,
  octavesOfClef,
  octavesOfShift,
  splitSlurAndBeam,
  transposeOctaves,
} from '../transformer/vocabulary.ts';
import { ARTICULATIONS, at, BAR_STYLES, BEAMS, DURATION_NAMES, LIFT_TO_ALTER } from './mapping.ts';
import * as m from './model.ts';
import {
  divisionAndMeasureLengths,
  groupIntoChords,
  type SymbolChord,
  startsWithTimeSignature,
  type TimeSignature,
  timeSignatureLength,
  timeSignatureOf,
} from './tokens.ts';

export const getStaff = (symbol: EncodedSymbol) => (isLowerPosition(symbol.position) ? 2 : 1);

/** Voice numbers belong to the part: staff 1 has voices 1-4, staff 2 voices 5-8. */
export const getXmlVoice = (staff: number, layer: number) => (staff - 1) * 4 + layer + 1;

type Kind =
  | 'notes'
  | 'multi_rest'
  | 'measureRest'
  | 'newline'
  | 'clef'
  | 'keySignature'
  | 'timeSignature'
  | 'barline'
  | 'volta'
  | 'marking'
  | 'unsupported';

/** The handler for a group, by its first symbol. */
function kindOf(group: SymbolChord): Kind {
  const symbol = group.symbols[0];
  const rhythm = symbol.rhythm;
  if (rhythm.startsWith('note') || rhythm.startsWith('rest'))
    return group.symbols.length === 1 && rhythm.endsWith('m') ? 'multi_rest' : 'notes';
  if (rhythm === 'measureRest' || rhythm === 'newline') return rhythm;
  for (const prefix of ['clef', 'keySignature', 'timeSignature'] as const) if (rhythm.startsWith(prefix)) return prefix;
  if (group.isBarline()) return 'barline';
  if (['voltaStart', 'voltaStop', 'voltaDiscontinue'].some((p) => rhythm.startsWith(p))) return 'volta';
  if (rhythm.startsWith('dynamic') || rhythm.startsWith('octaveShift') || symbol.articulation.startsWith('dynamic'))
    return 'marking';
  return 'unsupported';
}

/** Signs for the right bar line of the measure a repeat ends (null: it doesn't end one) and the next one's left. */
const REPEATS: Record<string, [m.Repeat[] | null, m.Repeat[]]> = {
  repeatStart: [null, [new m.Repeat('forward')]],
  repeatEnd: [[new m.Repeat('backward')], []],
  repeatEndStart: [[new m.Repeat('backward')], [new m.Repeat('forward')]],
};

/** No style for a plain bar line: it comes with every measure. */
const barStyle = (rhythm: string): m.BarStyle[] =>
  rhythm === 'barline' ? [] : [new m.BarStyle(BAR_STYLES[rhythm] ?? 'light-light')];

function addSigns(barline: m.Barline, signs: (m.Repeat | m.BarStyle)[]) {
  for (const sign of signs) {
    if (sign instanceof m.Repeat && barline.children.some((c) => c instanceof m.Repeat)) continue;
    barline.children.push(sign instanceof m.Repeat ? new m.Repeat(sign.direction) : sign);
  }
}

/** The notes of one position by duration, ascending: grace notes at 0, notes without a length at the longest. */
function groupNotes(notes: EncodedSymbol[]): [Fraction, EncodedSymbol[]][] {
  const groups = new Map<string, [Fraction, EncodedSymbol[]]>();
  const max = notes.map((n) => n.getDuration().fraction).reduce((a, b) => (b.compare(a) > 0 ? b : a));
  for (const note of notes) {
    let duration = note.getDuration().fraction;
    if (note.rhythm.includes('G')) duration = Fraction.ZERO;
    else if (duration.numerator === 0) duration = max;
    const key = duration.toString();
    if (!groups.has(key)) groups.set(key, [duration, []]);
    groups.get(key)![1].push(note);
  }
  return [...groups.values()].sort((a, b) => a[0].compare(b[0]));
}

/** Lays out the token groups of one part into measures. */
export class PartBuilder {
  private groups: SymbolChord[];
  private division: number;
  private nominators: Fraction[];
  private leadingLength: Fraction;
  private nominator: Fraction;
  private inheritedTime: TimeSignature | null;
  private beats = 4 * DURATION_OF_QUARTER;
  private timeSignatureNo = 0;
  private voltaNumber = 1;
  private lastVoltaMeasure = -10;
  private clefOctaves = new Map<number, number>();
  private shiftOctaves = new Map<number, number>();
  private time = 0;
  private restMeasures = 0;
  private measure = new m.Measure(1);

  constructor(
    voice: EncodedSymbol[],
    private part: m.Part,
    metronome: m.Metronome | null,
    inheritedTime: TimeSignature | null,
  ) {
    this.groups = groupIntoChords(voice);
    [this.division, this.nominators, this.leadingLength] = divisionAndMeasureLengths(this.groups);
    this.nominator = this.leadingLength;
    // Without a printed time signature at its start, a page continues in the previous page's one.
    const inheritedLength = timeSignatureLength(inheritedTime);
    if (inheritedLength !== null && !startsWithTimeSignature(this.groups)) this.nominator = inheritedLength;
    else inheritedTime = null;
    this.inheritedTime = inheritedTime;
    part.divisions = Math.floor(this.division / 4);
    if (metronome !== null) this.measure.items.push(metronome);
  }

  build(): m.Measure[] {
    for (const [index, group] of this.groups.entries()) {
      this.time = this.divisions(group.start, 0);
      const kind = kindOf(group);
      if (kind === 'notes') this.onNotes(group);
      else if (kind === 'multi_rest') this.onMultiRest(group);
      else if (kind === 'measureRest') this.onMeasureRest(group);
      else if (kind === 'newline') this.onNewline(index);
      else if (kind === 'clef') this.onClef(group);
      else if (kind === 'keySignature')
        this.measure.items.push(new m.Key(Number.parseInt(group.symbols[0].rhythm.split('_')[1], 10), null, this.time));
      else if (kind === 'timeSignature') this.onTime(group);
      else if (kind === 'barline') this.onBarline(group);
      else if (kind === 'volta') this.onVolta(group);
      else if (kind === 'marking') this.onMarking(group);
      // 'unsupported': homr only logs that the symbol isn't supported yet, such as a PAD or BOS the decoder picked.
    }
    const measures = this.part.measures;
    if (this.measure.hasNotes() || !measures.length) {
      this.stopOctaveShifts(this.measure);
      this.closeMeasure();
    } else this.stopOctaveShifts(measures[measures.length - 1]);
    if (!measures[0].items.some((item) => item instanceof m.Time)) {
      if (this.inheritedTime !== null) measures[0].items.push(new m.Time(...this.inheritedTime));
      else {
        const [beats, beatType] = timeSignatureOf('timeSignature/4', this.leadingLength);
        measures[0].items.push(new m.Time(String(beats), String(beatType)));
      }
    }
    return measures;
  }

  private closeMeasure() {
    this.markWholeMeasureRests();
    this.part.measures.push(this.measure);
    // MusicXML writes a multi-measure rest as that many measures.
    let number = this.measure.number;
    for (let i = 0; i < this.restMeasures; i++) {
      number++;
      const filler = new m.Measure(number, true);
      this.addMeasureRests(filler);
      this.part.measures.push(filler);
    }
    this.restMeasures = 0;
    this.measure = new m.Measure(number + 1);
  }

  /** The measure a bar line ends: the current one, or the last if this has no notes. */
  private closeOrReuseMeasure(): m.Measure | null {
    if (this.measure.hasNotes()) return this.measure;
    return this.part.measures.length ? this.part.measures[this.part.measures.length - 1] : null;
  }

  private onNotes(group: SymbolChord) {
    for (const chord of group.intoPositions()) this.measure.items.push(...this.noteChord(chord));
  }

  private onMultiRest(group: SymbolChord) {
    if (this.measure.items.some((item) => item instanceof m.MultipleRest)) return;
    const duration = Number.parseInt(group.symbols[0].rhythm.split('_')[1].replace('m', ''), 10);
    this.measure.items.push(new m.MultipleRest(duration, this.time));
    if (duration > 0) {
      this.addMeasureRests(this.measure);
      this.restMeasures = duration - 1;
    }
  }

  private onMeasureRest(group: SymbolChord) {
    for (const rest of [...group.symbols].sort((a, b) => getStaff(a) - getStaff(b)))
      this.measure.items.push(this.measureRest(getStaff(rest)));
  }

  private onNewline(index: number) {
    // An octave shift ends with its staff; the next staff repeats it if it continues.
    this.stopOctaveShifts(this.measure);
    if (index !== this.groups.length - 1) this.measure.items.push(new m.NewSystem(this.time));
  }

  private onClef(group: SymbolChord) {
    for (const clef of group.symbols)
      if (clef.rhythm.startsWith('clef')) {
        const signAndLine = clef.rhythm.split('_')[1];
        const octaves = octavesOfClef(clef.rhythm);
        const staff = getStaff(clef);
        this.measure.items.push(new m.Clef(staff, signAndLine[0], signAndLine[1], octaves, this.time));
        this.clefOctaves.set(staff, octaves);
      }
  }

  private onTime(group: SymbolChord) {
    this.nominator = this.nominators[Math.min(this.timeSignatureNo, this.nominators.length - 1)];
    this.timeSignatureNo++;
    let denominator: number;
    [this.beats, denominator] = timeSignatureOf(group.symbols[0].rhythm, this.nominator);
    this.nominator = new Fraction(this.beats, denominator);
    this.measure.items.push(new m.Time(String(this.beats), String(denominator), this.time));
  }

  /** A sign that ends a measure goes to its right bar line and closes it; with no notes yet, to the measure before. */
  private onBarline(group: SymbolChord) {
    const rhythm = group.rhythm;
    const [right, left] = Object.hasOwn(REPEATS, rhythm) ? REPEATS[rhythm] : [barStyle(rhythm), []];
    if (right !== null) {
      const isEmptyPickup = rhythm.includes('barline') && !this.part.measures.length;
      const ending = isEmptyPickup ? this.measure : this.closeOrReuseMeasure();
      if (ending !== null && right.length) addSigns(ending.barline('right'), right);
      if (ending === this.measure) this.closeMeasure();
    } else if (this.measure.hasNotes()) this.closeMeasure();
    if (left.length) addSigns(this.measure.barline('left'), left);
  }

  private onVolta(group: SymbolChord) {
    if (group.rhythm.startsWith('voltaStart')) {
      this.voltaNumber = this.measure.number === this.lastVoltaMeasure + 1 ? this.voltaNumber + 1 : 1;
      this.measure.barline('left').children.push(new m.Ending('start', this.voltaNumber));
      return;
    }
    // A stop comes after the bar line that ended the volta's last measure.
    const stopped = this.closeOrReuseMeasure();
    if (stopped !== null) {
      this.lastVoltaMeasure = stopped.number;
      stopped
        .barline('right')
        .children.push(new m.Ending(group.rhythm.startsWith('voltaStop') ? 'stop' : 'discontinue', this.voltaNumber));
    }
  }

  private onMarking(group: SymbolChord) {
    for (const marking of group.symbols) {
      if (marking.rhythm.startsWith('octaveShift')) this.octaveShift(marking);
      else this.dynamic(marking);
    }
  }

  private divisions(duration: Fraction, minimum = 1): number {
    return Math.max(minimum, Math.trunc((duration.numerator * this.division) / duration.denominator));
  }

  /** A rest that fills the measure, such as in a staff hidden in a system. */
  private measureRest(staff: number): m.Note {
    return new m.Note(staff, 1, { isMeasureRest: true, duration: this.divisions(this.nominator) });
  }

  /** A whole rest alone in its staff fills the measure in any meter, such as 9/8. */
  private markWholeMeasureRests() {
    for (const staff of new Set(this.measure.notes().map((n) => n.staff))) {
      const notes = this.measure.notes().filter((n) => n.staff === staff && !n.isGrace);
      if (notes.length !== 1) continue;
      const rest = notes[0];
      if (rest.isRest && rest.type === 'whole' && rest.dots === 0 && rest.timeModification === null) {
        rest.isMeasureRest = true;
        rest.start = 0;
        rest.duration = this.divisions(this.nominator);
      }
    }
  }

  private addMeasureRests(measure: m.Measure) {
    for (const staff of this.part.hasTwoStaves ? [1, 2] : [1]) measure.items.push(this.measureRest(staff));
  }

  private dynamic(symbol: EncodedSymbol) {
    const marks: [string, string | null][] = [];
    if (symbol.rhythm.startsWith('dynamic')) {
      const name = symbol.rhythm.slice(symbol.rhythm.indexOf('_') + 1);
      // dynamic_empty is a modifier-only marking, such as "più".
      if (name !== 'empty') marks.push([name, null]);
    }
    if (symbol.articulation.startsWith('dynamic'))
      marks.push([
        'other-dynamics',
        symbol.articulation.slice(symbol.articulation.indexOf('_') + 1).replaceAll('piu', 'più'),
      ]);
    if (marks.length) this.measure.items.push(new m.Dynamics(getStaff(symbol), marks, this.time));
  }

  private octaveShift(symbol: EncodedSymbol) {
    const staff = getStaff(symbol);
    if ((this.shiftOctaves.get(staff) ?? 0) !== 0) {
      this.measure.items.push(new m.OctaveShift(staff, 'stop', 'above', this.time));
      this.shiftOctaves.set(staff, 0);
    }
    if (symbol.rhythm === OCTAVE_SHIFT_STOP) return;
    const octaves = octavesOfShift(symbol.rhythm);
    if (octaves === 0) return;
    // MusicXML names the direction in which the notes are printed: 8va is down.
    const [type, placement] = octaves > 0 ? ['down', 'above'] : ['up', 'below'];
    this.measure.items.push(new m.OctaveShift(staff, type, placement, this.time));
    this.shiftOctaves.set(staff, octaves);
  }

  /** A shift stops after the last note of its measure. */
  private stopOctaveShifts(measure: m.Measure) {
    for (const [staff, octaves] of this.shiftOctaves)
      if (octaves !== 0) measure.items.push(new m.OctaveShift(staff, 'stop', 'above', measure.end()));
    this.shiftOctaves = new Map();
  }

  /** The notes of one position: a chord per duration, rests after the notes. */
  private noteChord(chord: SymbolChord): m.Note[] {
    const start = this.divisions(chord.start, 0);
    const result: m.Note[] = [];
    for (const [layer, [layerDuration, symbols]] of groupNotes(chord.symbols).entries()) {
      const isRest = (n: EncodedSymbol) => n.pitch === empty || n.pitch === nonote;
      const notes = symbols.filter((n) => !isRest(n));
      const rests = symbols.filter(isRest);
      for (const [i, note] of notes.entries()) result.push(this.note(note, layer, i > 0, start));
      // A grace note without pitch would be a rest that takes no time; of several rests, the first.
      if (rests.length && layerDuration.compare(Fraction.ZERO) > 0)
        result.push(this.note(rests[0], layer, false, start));
    }
    return result;
  }

  private note(symbol: EncodedSymbol, layer: number, isChord: boolean, start: number): m.Note {
    const staff = getStaff(symbol);
    const duration = symbol.getDuration();
    const note = new m.Note(staff, getXmlVoice(staff, layer), { isChord, start });
    note.isGrace = symbol.rhythm.includes('G');
    note.position = symbol.position;
    if (symbol.pitch === empty) note.isMeasureRest = duration.fraction.numerator === 0;
    else if (symbol.pitch !== nonote) {
      const octaves = (this.clefOctaves.get(staff) ?? 0) + (this.shiftOctaves.get(staff) ?? 0);
      const sounding = transposeOctaves(symbol.pitch, octaves);
      note.pitch = new m.Pitch(sounding[0], sounding.slice(1));
      if (symbol.lift !== nonote && symbol.lift !== empty) note.pitch.alter = at(LIFT_TO_ALTER, symbol.lift);
    }
    if (note.isGrace) note.type = at(DURATION_NAMES, duration.kern);
    else if (duration.fraction.numerator > 0) {
      note.duration = Math.max(
        1,
        Math.trunc((duration.fraction.numerator * this.division) / duration.fraction.denominator),
      );
      note.type = at(DURATION_NAMES, duration.kern === 0 ? 1 : duration.kern);
    } else {
      note.duration = this.beats;
      note.type = at(DURATION_NAMES, 0);
    }
    note.dots = duration.dots;
    if (duration.actualNotes !== duration.normalNotes)
      note.timeModification = [duration.actualNotes, duration.normalNotes];
    const [slurs, beam] = splitSlurAndBeam(symbol.slur);
    if (Object.hasOwn(BEAMS, beam) && note.pitch !== null) note.beamState = BEAMS[beam];
    this.addArticulations(note, symbol.articulation);
    addSlurs(note, slurs, staff);
    if (symbol.imageCoordinates !== null) {
      const [x, y] = symbol.imageCoordinates;
      note.imagePosition = [pyRound(x), pyRound(y)];
    }
    return note;
  }

  private addArticulations(note: m.Note, articulations: string) {
    if (articulations.startsWith('dynamic')) return;
    for (const articulation of articulations.split('_')) {
      if (articulation === '' || articulation === nonote) continue;
      if (!Object.hasOwn(ARTICULATIONS, articulation)) throw new Error(`Unsupported articulation ${articulation}`);
      const [container, tag] = ARTICULATIONS[articulation];
      if (container === '') note.direct.push(tag);
      else if (container === 'articulations') note.articulations.push(tag);
      else if (articulation === 'tremolo') note.hasTremolo = true;
      else note.ornaments.push([tag, {}, null]);
    }
  }
}

const SLUR_TYPES: Record<string, string[]> = {
  slurStart: ['start'],
  slurStop: ['stop'],
  slurStart_slurStop: ['stop', 'start'],
};

function addSlurs(note: m.Note, slurs: string, number: number) {
  if (slurs === nonote || slurs === '_' || slurs === '') return;
  if (!Object.hasOwn(SLUR_TYPES, slurs)) throw new Error(`Unsupported slur ${slurs}`);
  note.slurs.push(...SLUR_TYPES[slurs].map((t) => new m.Slur(t, number)));
}
