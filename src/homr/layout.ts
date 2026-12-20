import type { Image } from './image.ts';
import type { TimeSignature } from './musicXml/tokens.ts';
import type { Element } from './xml.ts';

/** Where a line of music is on its page, as shares of the page from its top left, with the first measure on it. */
export interface LineLayout {
  /** Counted from 0 through the whole piece, as in its MusicXML. */
  measure: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** A piece of a PDF's text, with its place as shares of the page from its top left. */
export interface TextItem {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

type Bounds = Omit<LineLayout, 'measure'>;

const measuresOf = (page: Element) => page.find('part')?.findall('measure') ?? [];

/** How many measures the first part of a page has. */
export const countMeasures = (page: Element) => measuresOf(page).length;

/**
 * How long the first part of a page is, in quarter notes, from its time signatures: enough to tell how long a piece
 * is before all of it has been read. `carried` is what the page before ended in; 4/4 when nothing is known.
 */
export function countQuarters(page: Element, carried: (TimeSignature | null)[] | null): number {
  const [beats, beatType] = carried?.[0] ?? ['4', '4'];
  let quarters = (Number(beats) * 4) / Number(beatType) || 4;
  let total = 0;
  for (const measure of measuresOf(page)) {
    const time = measure.find('attributes')?.find('time');
    if (time) quarters = (Number(time.findtext('beats')) * 4) / Number(time.findtext('beat-type')) || quarters;
    total += quarters;
  }
  return total;
}

/** The measures of the first part where a line starts, counted from 0 on the page, the first one included. */
export function lineStarts(page: Element): number[] {
  const starts = measuresOf(page).flatMap((measure, i) =>
    measure.findall('print').some((p) => p.get('new-system') === 'yes' || p.get('new-page') === 'yes') ? [i] : [],
  );
  return starts[0] === 0 ? starts : [0, ...starts];
}

/**
 * The lines of a page, from top to bottom, each with the first measure on it: `bounds` are of the top staff of each
 * line, and `offset` is how many measures the pages before have. Where the two disagree, the lines they share are kept.
 */
export function linesOf(bounds: Bounds[], starts: number[], offset: number): LineLayout[] {
  const sorted = [...bounds].sort((a, b) => a.top - b.top);
  return sorted.slice(0, starts.length).map((line, i) => ({ measure: starts[i] + offset, ...line }));
}

interface Viewport {
  width: number;
  height: number;
  scale: number;
  convertToViewportPoint(x: number, y: number): number[];
}

/** The words on a PDF page, from PDF.js's getTextContent, without empty ones. */
export function textItemsOf(items: unknown[], viewport: Viewport): TextItem[] {
  return items.flatMap((item) => {
    const { str, transform, width } = item as { str?: string; transform?: number[]; width?: number };
    if (!str?.trim() || !transform) return [];
    const [x, y] = viewport.convertToViewportPoint(transform[4], transform[5]);
    const height = Math.hypot(transform[2], transform[3]) * viewport.scale;
    return [
      {
        text: str.trim(),
        left: x / viewport.width,
        top: (y - height) / viewport.height,
        width: ((width ?? 0) * viewport.scale) / viewport.width,
        height: height / viewport.height,
      },
    ];
  });
}

/** The part of a picture page above a line of music, where its heading would be printed, for text recognition. */
export interface Strip {
  /** The measure that starts the line below. */
  measure: number;
  /** Where the strip is, as shares of the page from its top. It spans the whole width. */
  top: number;
  bottom: number;
  /** RGBA, as ImageData has it. */
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** A line that starts this much further in than the usual line of its page, in page widths, is indented. */
const INDENT = 0.01;
/** A line with this much more space above it than usual, in stave heights, may start something new. */
const MORE_SPACE = 0.5;
/** Text recognition reads headings well at this width; wider strips take longer for nothing. */
const WIDEST = 2000;

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * The strips above the lines of a page where a title or a heading may be: above the first line, an indented line and
 * a line with more space above it than the others. Each runs from the line above, or the top of the page.
 */
export function stripsOf(image: Image, lines: LineLayout[]): Strip[] {
  const usualLeft = middle(lines.map(({ left }) => left));
  const usualGap = middle(lines.slice(1).map((line, i) => line.top - lines[i].bottom));
  const step = Math.ceil(image.width / WIDEST);
  return lines.flatMap((line, i) => {
    const top = i === 0 ? 0 : lines[i - 1].bottom;
    const isApart = i > 0 && lines.length > 2 && line.top - top - usualGap >= MORE_SPACE * (line.bottom - line.top);
    if (i > 0 && !isApart && line.left - usualLeft <= INDENT) return [];
    const from = Math.round(top * image.height);
    const to = Math.round(line.top * image.height);
    if (to <= from) return [];
    const width = Math.ceil(image.width / step);
    const height = Math.ceil((to - from) / step);
    const data = new Uint8ClampedArray(width * height * 4);
    const { channels } = image;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const at = ((from + y * step) * image.width + x * step) * channels;
        const to = (y * width + x) * 4;
        // BGR to RGB; a grey picture has one channel.
        data[to] = image.data[at + (channels === 3 ? 2 : 0)];
        data[to + 1] = image.data[at + (channels === 3 ? 1 : 0)];
        data[to + 2] = image.data[at];
        data[to + 3] = 255;
      }
    return [{ measure: line.measure, top, bottom: line.top, width, height, data }];
  });
}
