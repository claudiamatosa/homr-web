// Ported from homr (https://github.com/liebharc/homr), homr/relieur.py, AGPL-3.0 with homr's exception; based on
// relieur (https://github.com/papoteur-mga/relieur), Apache-2.0. Joins the MusicXML of pages into one piece, taking
// trees instead of files.
import { COMMENT, Element } from './xml.ts';

type Attributes = Record<string, string | null>;
interface InForce {
  Divisions?: string | null;
  Key?: Attributes;
  Time?: Attributes;
  Clef?: Attributes;
}

/** A copy without comments, as ElementTree reads a file. */
function parsedCopy(element: Element): Element {
  const copy = new Element(element.tag, { ...element.attrib });
  copy.text = element.text;
  copy.tail = element.tail;
  copy.children = element.children.filter((c) => c.tag !== COMMENT).map(parsedCopy);
  return copy;
}

function readChildren(element: Element, names: [string, string][]): Attributes {
  const attributes: Attributes = {};
  for (const [tag, name] of names) for (const a of element.findall(tag)) attributes[name] = a.text;
  return attributes;
}

// As relieur, Line is read from <sign>.
const clefAttributes = (clef: Element) =>
  readChildren(clef, [
    ['sign', 'Sign'],
    ['sign', 'Line'],
    ['clef-octave-change', 'ClefOctaveChange'],
  ]);
const timeAttributes = (time: Element) =>
  readChildren(time, [
    ['beats', 'Beats'],
    ['beat-type', 'BeatType'],
    ['interchangeable', 'Interchangeable'],
    ['senza-misura', 'SenzaMisura'],
  ]);
const keyAttributes = (key: Element) =>
  readChildren(key, [
    ['fifths', 'Fifths'],
    ['key-alter', 'KeyAlter'],
    ['mode', 'Mode'],
  ]);

const sameAttributes = (a: Attributes | undefined, b: Attributes) =>
  a !== undefined &&
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([k, v]) => k in b && b[k] === v);

function updateAttributesInForce(inForce: InForce, measure: Element) {
  for (const attrib of measure.findall('attributes')) {
    for (const div of attrib.findall('divisions')) inForce.Divisions = div.text;
    for (const key of attrib.findall('key')) inForce.Key = keyAttributes(key);
    for (const time of attrib.findall('time')) inForce.Time = timeAttributes(time);
    for (const clef of attrib.findall('clef')) inForce.Clef = clefAttributes(clef);
  }
}

/** The pages' parts joined in order, measures renumbered, and repeated divisions, keys, times and clefs left out. */
export function processConcat(pages: Element[]): Element | null {
  if (!pages.length) return null;
  const main = parsedCopy(pages[0]);
  const lastPartsAttributes: InForce[] = main.findall('part').map((part) => {
    const inForce: InForce = {};
    for (const measure of part.findall('measure')) updateAttributesInForce(inForce, measure);
    return inForce;
  });
  for (const page of pages.slice(1)) {
    const b = parsedCopy(page);
    for (const [ip, part1] of main.findall('part').entries()) {
      let currentLength = part1.findall('measure').length;
      for (const [ib, part] of b.findall('part').entries()) {
        if (ib !== ip) continue;
        for (const measure of part.findall('measure')) {
          const number = Number.parseInt(measure.get('number')!, 10);
          const newNumber = String(number + currentLength);
          if (number === 1) {
            const inForce = lastPartsAttributes[ib];
            for (const attrib of measure.findall('attributes')) {
              for (const div of attrib.findall('divisions')) if (inForce.Divisions === div.text) attrib.remove(div);
              for (const key of attrib.findall('key'))
                if (sameAttributes(inForce.Key, keyAttributes(key))) attrib.remove(key);
              for (const time of attrib.findall('time'))
                if (sameAttributes(inForce.Time, timeAttributes(time))) attrib.remove(time);
              for (const clef of attrib.findall('clef'))
                if (sameAttributes(inForce.Clef, clefAttributes(clef))) attrib.remove(clef);
            }
          }
          measure.set('number', newNumber);
          part1.append(measure);
          // What is in force after this measure, so the next page is compared with the previous one.
          updateAttributesInForce(lastPartsAttributes[ib], measure);
        }
        currentLength = part1.findall('measure').length;
      }
    }
  }
  return main;
}
