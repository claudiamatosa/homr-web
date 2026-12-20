// Ported from homr (https://github.com/liebharc/homr), homr/main.py (process_image, detect_staffs_in_image,
// load_and_preprocess_predictions, group_staffs, run_homr), AGPL-3.0 with homr's exception. Reads pages into MusicXML,
// without title detection, as homr's reference runs.
import { autocropWithOffset } from './autocrop.ts';
import { applyClahe } from './colorAdjust.ts';
import type { Image } from './image.ts';
import { countMeasures, countQuarters, type LineLayout, lineStarts, linesOf } from './layout.ts';
import { InputPredictions } from './model.ts';
import type { Models } from './models.ts';
import { generateXml, lastTimeSignatures, type TimeSignature } from './musicXmlGenerator.ts';
import { filterPredictions } from './noiseFiltering.ts';
import { chain, type PointMapping, undoCrop, undoResize } from './pointMapping.ts';
import { median } from './python.ts';
import { processConcat } from './relieur.ts';
import { resizeImage } from './resize.ts';
import { extract } from './segmentation/inferenceSegnet.ts';
import { detectSingleStaffs, NoStaffDetectedError } from './singleStaffs.ts';
import { makeLinesStronger } from './staffDetection.ts';
import { parseStaffs } from './staffParsing.ts';
import { groupStaffs, joinPiecesWithModel, pageInputs } from './staffRelations.ts';
import { repairSystems } from './systemRepair.ts';
import type { Element } from './xml.ts';

export { NoStaffDetectedError };

const shapeOf = (image: Image) => [image.height, image.width, image.channels];

/** The steps of reading a page, for measuring where the time goes. */
export type Stage = 'prepare' | 'segmentation' | 'staffs' | 'parsing' | 'musicXml';
/** Ends a stage: the time since the last one ended goes to it. */
type Timer = (stage: Stage) => void;

function timer(stages: Partial<Record<Stage, number>>): Timer {
  let last = performance.now();
  return (stage) => {
    const now = performance.now();
    stages[stage] = (now - last) / 1000;
    last = now;
  };
}

/** The segmentation of a page, filtered, and the mapping from its coordinates back to the input image. */
async function predictionsOf(input: Image, models: Models, time: Timer): Promise<[InputPredictions, PointMapping]> {
  const { image: cropped, topLeft } = autocropWithOffset(input);
  const image = resizeImage(cropped);
  const preprocessed = applyClahe(image);
  time('prepare');
  const result = await extract(preprocessed, models.segmentation, { stepSize: 320 });
  time('segmentation');
  // homr resizes the page and its CLAHE image to the masks, which have the CLAHE image's size already.
  let predictions = new InputPredictions(
    image,
    preprocessed,
    result.notehead,
    result.symbols,
    result.staff,
    result.clefsKeys,
    result.stemsRests,
  );
  const toInputImage = chain(undoResize(shapeOf(cropped), shapeOf(preprocessed)), undoCrop(...topLeft));
  predictions = filterPredictions(predictions);
  predictions.staff = makeLinesStronger(predictions.staff, [1, 2]);
  return [predictions, toInputImage];
}

/** What reading a page found, besides its MusicXML. */
export interface PageInfo {
  /** Staffs found; 0 for a page without any, which is skipped. */
  staves: number;
  /** The median distance between staff lines, in pixels of the page as given; 0 without staffs. */
  staffSpace: number;
  /** Seconds each stage took. */
  stages: Partial<Record<Stage, number>>;
  /** Where each line of music is on the page, from top to bottom, with the measure that starts it. */
  lines: LineLayout[];
  /** How long the music of this page and the pages before is, in quarter notes. */
  quarters: number;
}

/** One page's MusicXML and what was found on it. */
export async function readPage(
  image: Image,
  models: Models,
  inheritedTimes: (TimeSignature | null)[] | null = null,
): Promise<{ xml: Element; info: Omit<PageInfo, 'quarters'> }> {
  const stages: Partial<Record<Stage, number>> = {};
  const time = timer(stages);
  const [predictions, toInputImage] = await predictionsOf(image, models, time);
  let { staffs } = detectSingleStaffs(predictions);
  staffs = await joinPiecesWithModel(predictions, staffs, models.staffPieces);
  const [pairs, crops] = pageInputs(predictions, staffs);
  const multiStaffs = repairSystems(groupStaffs(staffs, pairs, await models.staffRelations.predict(crops)));
  time('staffs');
  const voices = await parseStaffs(multiStaffs, predictions.preprocessed, models, toInputImage);
  time('parsing');
  // Staff spaces are measured on the resized page; the mapping back gives the page's own pixels.
  const [x0] = toInputImage([0, 0]);
  const [x1] = toInputImage([1, 0]);
  const staffSpace = median(staffs.map((s) => s.averageUnitSize)) * Math.abs(x1 - x0);
  const xml = generateXml({}, voices, '', inheritedTimes);
  time('musicXml');
  // The top staff of each line, in shares of the page, as the page was given.
  const bounds = multiStaffs.map(({ staffs: [top] }) => {
    const [left, upper] = toInputImage([top.minX, top.minY]);
    const [right, lower] = toInputImage([top.maxX, top.maxY]);
    return {
      top: upper / image.height,
      bottom: lower / image.height,
      left: left / image.width,
      right: right / image.width,
    };
  });
  const lines = linesOf(bounds, lineStarts(xml), 0);
  return { xml, info: { staves: staffs.length, staffSpace, stages, lines } };
}

/** The MusicXML of one page; inheritedTimes are the time signatures the previous page ends in. */
export async function processImage(
  image: Image,
  models: Models,
  inheritedTimes: (TimeSignature | null)[] | null = null,
): Promise<Element> {
  return (await readPage(image, models, inheritedTimes)).xml;
}

export interface RunOptions {
  /** Called after each page, with its index, the seconds it took and what was found on it. */
  onPage?: (page: number, seconds: number, info: PageInfo) => void;
}

/** Reads pages in order into one piece, taking one page at a time; pages without a staff are skipped. */
export async function runHomr(
  images: Iterable<Image> | AsyncIterable<Image>,
  models: Models,
  { onPage }: RunOptions = {},
): Promise<Element> {
  const pages: Element[] = [];
  // Each page continues in the time signature the previous page ends in.
  let times: (TimeSignature | null)[] | null = null;
  let index = 0;
  /** Measures on the pages before, so that lines count measures through the piece, as the joined pages do. */
  let measures = 0;
  /** The length of the music so far, so that the page can tell a piece is too long before it has all been read. */
  let quarters = 0;
  for await (const image of images) {
    const started = performance.now();
    let info: PageInfo = { staves: 0, staffSpace: 0, stages: {}, lines: [], quarters };
    try {
      const page = await readPage(image, models, times);
      pages.push(page.xml);
      quarters += countQuarters(page.xml, times);
      info = {
        ...page.info,
        lines: page.info.lines.map((line) => ({ ...line, measure: line.measure + measures })),
        quarters,
      };
      measures += countMeasures(page.xml);
      times = lastTimeSignatures(page.xml);
    } catch (error) {
      if (!(error instanceof NoStaffDetectedError)) throw error;
    }
    onPage?.(index++, (performance.now() - started) / 1000, info);
  }
  if (!pages.length) throw new NoStaffDetectedError('No staffs found on any page');
  return pages.length === 1 ? pages[0] : processConcat(pages)!;
}
