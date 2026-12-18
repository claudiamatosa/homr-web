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
