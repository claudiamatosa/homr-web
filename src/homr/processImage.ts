// Ported from homr (https://github.com/liebharc/homr), homr/main.py (process_image, detect_staffs_in_image,
// load_and_preprocess_predictions, group_staffs, run_homr), AGPL-3.0 with homr's exception. Reads pages into MusicXML,
// without title detection, as homr's reference runs.
import { autocropWithOffset } from './autocrop.ts';
import { applyClahe } from './colorAdjust.ts';
import type { Image } from './image.ts';
import { InputPredictions } from './model.ts';
import type { Models } from './models.ts';
import { generateXml, lastTimeSignatures, type TimeSignature } from './musicXmlGenerator.ts';
import { filterPredictions } from './noiseFiltering.ts';
import { chain, type PointMapping, undoCrop, undoResize } from './pointMapping.ts';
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

/** The segmentation of a page, filtered, and the mapping from its coordinates back to the input image. */
async function predictionsOf(input: Image, models: Models): Promise<[InputPredictions, PointMapping]> {
  const { image: cropped, topLeft } = autocropWithOffset(input);
  const image = resizeImage(cropped);
  const preprocessed = applyClahe(image);
  const result = await extract(preprocessed, models.segmentation, { stepSize: 320 });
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

/** The MusicXML of one page; inheritedTimes are the time signatures the previous page ends in. */
export async function processImage(
  image: Image,
  models: Models,
  inheritedTimes: (TimeSignature | null)[] | null = null,
): Promise<Element> {
  const [predictions, toInputImage] = await predictionsOf(image, models);
  let { staffs } = detectSingleStaffs(predictions);
  staffs = await joinPiecesWithModel(predictions, staffs, models.staffPieces);
  const [pairs, crops] = pageInputs(predictions, staffs);
  const multiStaffs = repairSystems(groupStaffs(staffs, pairs, await models.staffRelations.predict(crops)));
  const voices = await parseStaffs(multiStaffs, predictions.preprocessed, models, toInputImage);
  return generateXml({}, voices, '', inheritedTimes);
}

export interface RunOptions {
  /** Called after each page, with its index and the seconds it took. */
  onPage?: (page: number, seconds: number) => void;
}

/** Reads pages in order into one piece; pages without a staff are skipped. */
export async function runHomr(images: Image[], models: Models, { onPage }: RunOptions = {}): Promise<Element> {
  const pages: Element[] = [];
  // Each page continues in the time signature the previous page ends in.
  let times: (TimeSignature | null)[] | null = null;
  for (const [index, image] of images.entries()) {
    const started = performance.now();
    try {
      const xml = await processImage(image, models, times);
      pages.push(xml);
      times = lastTimeSignatures(xml);
    } catch (error) {
      if (!(error instanceof NoStaffDetectedError)) throw error;
    }
    onPage?.(index, (performance.now() - started) / 1000);
  }
  if (!pages.length) throw new NoStaffDetectedError('No staffs found on any page');
  return pages.length === 1 ? pages[0] : processConcat(pages)!;
}
