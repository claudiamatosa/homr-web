// Ported from homr (https://github.com/liebharc/homr), homr/note_detection.py, AGPL-3.0 with homr's exception.
import { BoundingEllipse, type Rect, type RotatedBoundingBox, touchCandidates } from './boundingBoxes.ts';
import * as constants from './constants.ts';
import type { Image } from './image.ts';
import { type HomrEnum, Note, registerClass, type Staff, StemDirection } from './model.ts';
import { floorDiv, pyInt, pyRound } from './python.ts';

export class NoteheadWithStem {
  constructor(
    public notehead: BoundingEllipse,
    public stem: RotatedBoundingBox | null,
    public stemDirection: HomrEnum | null = null,
  ) {}
}
registerClass('NoteheadWithStem', NoteheadWithStem);

/** The box shrunk to the rows of the notehead mask that have ink, with a pixel of margin. */
function adjustBbox(bbox: Rect, noteheads: Image): Rect {
  const rows: number[] = [];
  for (let y = Math.max(0, bbox[1]); y < Math.min(noteheads.height, bbox[3]); y++)
    for (let x = Math.max(0, bbox[0]); x < Math.min(noteheads.width, bbox[2]); x++)
      if (noteheads.data[y * noteheads.width + x] > 0) {
        rows.push(y - bbox[1]);
        break;
      }
  if (rows.length === 0) return bbox;
  return [bbox[0], Math.min(...rows) + bbox[1] - 1, bbox[2], Math.max(...rows) + bbox[1] + 1];
}

const getCenter = (bbox: Rect): [number, number] => [
  pyInt(pyRound((bbox[0] + bbox[2]) / 2)),
  pyInt(pyRound((bbox[1] + bbox[3]) / 2)),
];

function checkBboxSize(bbox: Rect, noteheads: Image, unitSize: number): Rect[] {
  const w = bbox[2] - bbox[0];
  const h = bbox[3] - bbox[1];
  const [centerX] = getCenter(bbox);
  const noteW = constants.NOTEHEAD_SIZE_RATIO * unitSize;
  let boxes: Rect[] = [];
  if (Math.abs(w - noteW) > Math.abs(w - noteW * 2)) {
    // At least two notes, one left and one right.
    const left = adjustBbox([bbox[0], bbox[1], centerX, bbox[3]], noteheads);
    const right = adjustBbox([centerX, bbox[1], bbox[2], bbox[3]], noteheads);
    boxes.push(...checkBboxSize(left, noteheads, unitSize), ...checkBboxSize(right, noteheads, unitSize));
  }
  if (boxes.length > 0) boxes = boxes.flatMap((box) => checkBboxSize(box, noteheads, unitSize));
  else {
    const count = pyInt(pyRound(h / unitSize));
    if (count > 0) {
      const subH = floorDiv(h, count);
      for (let i = 0; i < count; i++)
        boxes.push([bbox[0], pyRound(bbox[1] + i * subH), bbox[2], pyRound(bbox[1] + (i + 1) * subH)]);
    }
  }
  return boxes;
}

/** Noteheads the detection clumped together, split apart. */
function splitClumpsOfNoteheads(notehead: NoteheadWithStem, noteheads: Image, staff: Staff): NoteheadWithStem[] {
  const n = notehead.notehead;
  const bbox: Rect = [pyInt(n.topLeft[0]), pyInt(n.topLeft[1]), pyInt(n.bottomRight[0]), pyInt(n.bottomRight[1])];
  const split = checkBboxSize(bbox, noteheads, staff.averageUnitSize);
  if (split.length <= 1) return [notehead];
  return split.map((box) => {
    const center = getCenter(box);
    const ellipse = new BoundingEllipse([center, [box[2] - box[0], box[3] - box[1]], 0], n.contours, n.debugId);
    return new NoteheadWithStem(ellipse, notehead.stem, notehead.stemDirection);
  });
}

/** Pairs noteheads with their stems, which tells stems apart from bar lines. */
export function combineNoteheadsWithStems(
  noteheads: BoundingEllipse[],
  stems: RotatedBoundingBox[],
): NoteheadWithStem[] {
  const result: NoteheadWithStem[] = [];
  const sorted = [...noteheads].sort((a, b) => a.box[0][1] - b.box[0][1]);
  for (const notehead of sorted) {
    const thickened = notehead.makeBoxThicker(15);
    let found = false;
    for (const i of touchCandidates(stems, thickened, 0)) {
      const stem = stems[i];
      if (stem.isOverlapping(thickened)) {
        const direction = stem.center[1] < notehead.center[1] ? StemDirection.UP : StemDirection.DOWN;
        result.push(new NoteheadWithStem(notehead, stem, direction));
        found = true;
        break;
      }
    }
    if (!found) result.push(new NoteheadWithStem(notehead, null, null));
  }
  return result;
}

export function addNotesToStaffs(staffs: Staff[], noteheads: NoteheadWithStem[], notehead: Image): Note[] {
  const result: Note[] = [];
  for (const staff of staffs)
    for (const chunk of noteheads) {
      if (!staff.isOnStaffZone(chunk.notehead)) continue;
      const center = chunk.notehead.center;
      let point = staff.getAt(center[0]);
      if (point === null) continue;
      const size = chunk.notehead.size;
      if (size[0] < 0.5 * point.averageUnitSize || size[1] < 0.5 * point.averageUnitSize) continue;
      for (const head of splitClumpsOfNoteheads(chunk, notehead, staff)) {
        point = staff.getAt(center[0]);
        if (point === null) continue;
        const [w, h] = head.notehead.size;
        const unit = point.averageUnitSize;
        if (w < 0.5 * unit || w > 3 * unit || h < 0.5 * unit || h > 2 * unit) continue;
        const note = new Note(
          head.notehead,
          point.findPositionInUnitSizes(head.notehead),
          head.stem,
          head.stemDirection,
        );
        result.push(note);
        staff.addSymbol(note);
      }
    }
  return result;
}
