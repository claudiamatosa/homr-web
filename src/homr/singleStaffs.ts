// Ported from homr (https://github.com/liebharc/homr), homr/main.py (detect_single_staffs), AGPL-3.0 with homr's
// exception. The staffs of a page, with their bar lines and notes, before they are grouped into systems.
import { addBarLinesToStaffs, detectBarLines } from './barLineDetection.ts';
import type { BoundingEllipse, RotatedBoundingBox } from './boundingBoxes.ts';
import type { InputPredictions, Note, Staff } from './model.ts';
import { addNotesToStaffs, combineNoteheadsWithStems, type NoteheadWithStem } from './noteDetection.ts';
import { median } from './python.ts';
import { breakWideFragments, detectStaff, estimateUnitSizeFromClefs } from './staffDetection.ts';
import { type PredictedSymbols, predictSymbols } from './symbols.ts';

/** The page has no staff. */
export class NoStaffDetectedError extends Error {
  override name = 'NoStaffDetectedError';
}

export interface SingleStaffs {
  noteheadsWithStems: NoteheadWithStem[];
  barLineBoxes: RotatedBoundingBox[];
  staffs: Staff[];
  notes: Note[];
}

/** The rest of detect_single_staffs, from the symbols on: predictSymbols and breakWideFragments come first. */
export function staffsFromSymbols(predictions: InputPredictions, symbols: PredictedSymbols): SingleStaffs {
  const noteheadsWithStems = combineNoteheadsWithStems(symbols.noteheads, symbols.stemsRest);
  let averageNoteHeadHeight: number;
  if (noteheadsWithStems.length > 0) averageNoteHeadHeight = median(noteheadsWithStems.map((n) => n.notehead.size[1]));
  else {
    const unitSize = estimateUnitSizeFromClefs(symbols.staffFragments, symbols.clefsKeys);
    if (unitSize === null) throw new NoStaffDetectedError('No noteheads or clefs found');
    averageNoteHeadHeight = unitSize;
  }
  const noteheads: BoundingEllipse[] = noteheadsWithStems.map((n) => n.notehead);
  const stems = noteheadsWithStems.flatMap((n) => (n.stem === null ? [] : [n.stem]));
  const barLinesOrRests = symbols.barLines.filter(
    (line) => !line.isOverlappingWithAny(noteheads) && !line.isOverlappingWithAny(stems),
  );
  const barLineBoxes = detectBarLines(barLinesOrRests, averageNoteHeadHeight);
  const staffs = detectStaff(
    predictions.staff,
    symbols.staffFragments,
    symbols.clefsKeys,
    barLineBoxes,
    predictions.symbols,
  );
  if (staffs.length === 0) throw new NoStaffDetectedError('No staffs found');
  addBarLinesToStaffs(staffs, barLineBoxes);
  const notes = addNotesToStaffs(staffs, noteheadsWithStems, predictions.notehead);
  return { noteheadsWithStems, barLineBoxes, staffs, notes };
}

export function detectSingleStaffs(predictions: InputPredictions): SingleStaffs {
  const symbols = predictSymbols(predictions);
  symbols.staffFragments = breakWideFragments(symbols.staffFragments);
  return staffsFromSymbols(predictions, symbols);
}
