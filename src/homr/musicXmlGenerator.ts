// Ported from homr (https://github.com/liebharc/homr), homr/music_xml_generator.py, AGPL-3.0 with homr's exception.
// Tokens to MusicXML: the builder lays out each part, the passes complete it, and the writer writes it.
import { PartBuilder } from './musicXml/builder.ts';
import * as m from './musicXml/model.ts';
import { PASSES, shortenMeasureRestsInPickup } from './musicXml/passes.ts';
import type { TimeSignature } from './musicXml/tokens.ts';
import { writePart } from './musicXml/writer.ts';
import { type EncodedSymbol, isLowerPosition } from './transformer/vocabulary.ts';
import { Element, subElement } from './xml.ts';

export type { TimeSignature };

export interface XmlGeneratorArguments {
  largePage?: boolean;
  metronome?: number;
  tempo?: number;
}

const text = (parent: Element, tag: string, value: string, attrib: Record<string, string> = {}) => {
  const element = subElement(parent, tag, attrib);
  element.text = value;
  return element;
};

export const getPartId = (index: number) => `P${index + 1}`;

/**
 * The MusicXML of a page. inheritedTimes: the time signature at the end of the previous page, per part; a part that
 * doesn't start with a time signature continues in it.
 */
export function generateXml(
  args: XmlGeneratorArguments,
  staffs: EncodedSymbol[][],
  title: string,
  inheritedTimes: (TimeSignature | null)[] | null = null,
): Element {
  const root = new Element('score-partwise', { version: '4.0' });
  const work = subElement(root, 'work');
  text(work, 'work-title', title);
  text(subElement(subElement(root, 'identification'), 'encoding'), 'software', 'homr');
  const defaults = subElement(root, 'defaults');
  if (args.largePage) {
    const layout = subElement(defaults, 'page-layout');
    text(layout, 'page-height', '300');
    text(layout, 'page-width', '110');
  }
  const parts = staffs.map(
    (staff, index) =>
      new m.Part(
        getPartId(index),
        staff.some((s) => isLowerPosition(s.position)),
      ),
  );
  root.append(buildPartList(parts.map((p) => p.hasTwoStaves)));
  const metronome = args.metronome ? new m.Metronome(args.metronome, args.tempo || args.metronome) : null;
  for (const [index, part] of parts.entries()) {
    const inherited = inheritedTimes && index < inheritedTimes.length ? inheritedTimes[index] : null;
    new PartBuilder(staffs[index], part, index === 0 ? metronome : null, inherited).build();
    for (const complete of PASSES) complete(part);
  }
  shortenMeasureRestsInPickup(parts);
  for (const part of parts) root.append(writePart(part));
  return root;
}

/** The last time signature of each part, such as to continue a score on the next page. */
export function lastTimeSignatures(root: Element): (TimeSignature | null)[] {
  return [...root.iter('part')].map((part) => {
    const times = [...part.iter('time')];
    const last = times.at(-1);
    return last ? [last.findtext('beats', ''), last.findtext('beat-type', '')] : null;
  });
}

/** Single-staff parts are voices, two-staff parts pianos. */
const partMetadata = (hasTwoStaves: boolean): [string, string, string, number] =>
  hasTwoStaves ? ['Piano', 'Piano', 'keyboard.piano', 1] : ['Voice', 'Voice', 'voice', 54];

function buildPartList(hasTwoStavesByPart: boolean[]): Element {
  const partList = new Element('part-list');
  for (const [part, hasTwoStaves] of hasTwoStavesByPart.entries()) {
    const id = getPartId(part);
    const [partName, instrumentName, instrumentSound, midiProgram] = partMetadata(hasTwoStaves);
    const scorePart = subElement(partList, 'score-part', { id });
    text(scorePart, 'part-name', partName);
    const instrument = subElement(scorePart, 'score-instrument', { id: `${id}-I1` });
    text(instrument, 'instrument-name', instrumentName);
    text(instrument, 'instrument-sound', instrumentSound);
    const midi = subElement(scorePart, 'midi-instrument', { id: `${id}-I1` });
    text(midi, 'midi-channel', String(part + 1));
    text(midi, 'midi-program', String(midiProgram));
    text(midi, 'volume', '100');
    text(midi, 'pan', '0');
  }
  return partList;
}
