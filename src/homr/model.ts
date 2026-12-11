// Ported from homr (https://github.com/liebharc/homr), homr/model.py, AGPL-3.0 with homr's exception.
import {
  type AngledBoundingBox,
  BoundingBox,
  BoundingEllipse,
  type Point,
  RotatedBoundingBox,
} from './boundingBoxes.ts';
import * as constants from './constants.ts';
import type { Image } from './image.ts';
import type { NdArray } from './ndarray.ts';
import { mean, median, pyInt, pyRound } from './python.ts';

export type Transformation = (point: Point) => Point;

export class InputPredictions {
  constructor(
    public original: Image,
    public preprocessed: Image,
    public notehead: Image,
    public symbols: Image,
    public staff: Image,
    public clefsKeys: Image,
    public stemsRest: Image,
  ) {}
}

/** A Python Enum member. */
export class HomrEnum {
  constructor(
    readonly type: string,
    readonly name: string,
    readonly value: number,
  ) {}
}

export const StemDirection = {
  UP: new HomrEnum('StemDirection', 'UP', 1),
  DOWN: new HomrEnum('StemDirection', 'DOWN', 2),
};
export const NoteHeadType = {
  HOLLOW: new HomrEnum('NoteHeadType', 'HOLLOW', 1),
  SOLID: new HomrEnum('NoteHeadType', 'SOLID', 2),
};

export abstract class SymbolOnStaff {
  constructor(public center: Point) {}

  abstract copy(): SymbolOnStaff;

  transformCoordinates(transformation: Transformation): this {
    const copy = this.copy() as this;
    copy.center = transformation(this.center);
    return copy;
  }
}

export class Accidental extends SymbolOnStaff {
  constructor(
    public box: BoundingBox,
    public position: number,
  ) {
    super(box.center);
  }

  copy() {
    return new Accidental(this.box, this.position);
  }
}

export class Rest extends SymbolOnStaff {
  hasDot = false;

  constructor(public box: BoundingBox) {
    super(box.center);
  }

  /** As homr's: the copy loses the dot. */
  copy() {
    return new Rest(this.box);
  }
}

export const noteNames = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

export class Note extends SymbolOnStaff {
  hasDot = false;
  beams: RotatedBoundingBox[] = [];
  flags: RotatedBoundingBox[] = [];

  constructor(
    public box: BoundingEllipse,
    public position: number,
    public stem: RotatedBoundingBox | null,
    public stemDirection: HomrEnum | null,
  ) {
    super(box.center);
  }

  /** As homr's: the copy loses the dot, beams and flags. */
  copy() {
    return new Note(this.box, this.position, this.stem, this.stemDirection);
  }
}

export class BarLine extends SymbolOnStaff {
  constructor(
    public box: RotatedBoundingBox,
    center: Point | null = null,
  ) {
    super(center ?? box.center);
  }

  copy() {
    return new BarLine(this.box, this.center);
  }
}

export class Clef extends SymbolOnStaff {
  constructor(public box: BoundingBox) {
    super(box.center);
  }

  copy() {
    return new Clef(this.box);
  }
}

export class StaffPoint {
  averageUnitSize: number;

  constructor(
    public x: number,
    public y: number[],
    public angle: number,
  ) {
    if (y.length % constants.numberOfLinesOnAStaff !== 0) throw new Error('A staff must consist of 5, 10, ... lines');
    this.averageUnitSize = mean(y.slice(1).map((v, i) => v - y[i]));
  }

  merge(other: StaffPoint): StaffPoint {
    if (Math.abs(this.x - other.x) > 1e-3) throw new Error("Can't merge points at different positions");
    return new StaffPoint(
      this.x,
      [...this.y, ...other.y].sort((a, b) => a - b),
      (this.angle + other.angle) / 2,
    );
  }

  findPositionInUnitSizes(box: AngledBoundingBox): number {
    const center = box.center;
    const distances = this.y.map((y) => Math.abs(y - center[1]));
    const closest = distances.indexOf(Math.min(...distances));
    const distance = this.y[closest] - center[1];
    const inUnitSizes = pyRound((2 * distance) / this.averageUnitSize);
    return 2 * (this.y.length - closest) + inUnitSizes - 1;
  }

  transformCoordinates(transformation: Transformation): StaffPoint {
    const xy = this.y.map((y) => transformation([this.x, y]));
    return new StaffPoint(
      mean(xy.map(([x]) => x)),
      xy.map(([, y]) => y),
      this.angle,
    );
  }
}

export class Staff {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  averageUnitSize: number;
  symbols: SymbolOnStaff[] = [];
  isGrandstaff = false;
  _yTolerance: number;

  constructor(public grid: StaffPoint[]) {
    this.minX = grid[0].x;
    this.maxX = grid[grid.length - 1].x;
    this.minY = Math.min(...grid.map((p) => Math.min(...p.y)));
    this.maxY = Math.max(...grid.map((p) => Math.max(...p.y)));
    this.averageUnitSize = median(grid.map((p) => p.averageUnitSize));
    this._yTolerance = constants.maxNumberOfLedgerLines * this.averageUnitSize;
  }

  isOnStaffZone(item: AngledBoundingBox): boolean {
    const point = this.getAt(item.center[0]);
    if (point === null) return false;
    return !(
      item.center[1] > point.y[point.y.length - 1] + this._yTolerance || item.center[1] < point.y[0] - this._yTolerance
    );
  }

  merge(other: Staff): Staff {
    const byX = (grid: StaffPoint[]) => new Map(grid.map((p) => [pyInt(pyRound(p.x)), p]));
    const a = byX(this.grid);
    const b = byX(other.grid);
    const xs = [...a.keys()].filter((x) => b.has(x)).sort((p, q) => p - q);
    const result = new Staff(xs.map((x) => a.get(x)!.merge(b.get(x)!)));
    result.symbols.push(...this.symbols, ...other.symbols);
    result.isGrandstaff = true;
    return result;
  }

  /** The inverse of merge: a grand staff's upper and lower staff. */
  split(): [Staff, Staff] | null {
    const lines = constants.numberOfLinesOnAStaff;
    const grid = this.grid.filter((p) => p.y.length === 2 * lines);
    if (grid.length === 0) return null;
    const upper = new Staff(grid.map((p) => new StaffPoint(p.x, p.y.slice(0, lines), p.angle)));
    const lower = new Staff(grid.map((p) => new StaffPoint(p.x, p.y.slice(lines), p.angle)));
    const boundary = median(grid.map((p) => (p.y[lines - 1] + p.y[lines]) / 2));
    for (const symbol of this.symbols) (symbol.center[1] < boundary ? upper : lower).addSymbol(symbol);
    return [upper, lower];
  }

  addSymbol(symbol: SymbolOnStaff) {
    this.symbols.push(symbol);
  }

  getAt(x: number): StaffPoint | null {
    let closest = this.grid[0];
    for (const p of this.grid) if (Math.abs(p.x - x) < Math.abs(closest.x - x)) closest = p;
    return Math.abs(closest.x - x) > constants.staffPositionTolerance ? null : closest;
  }

  getNotes(): Note[] {
    return this.symbols.filter((s): s is Note => s instanceof Note);
  }

  extendToXRange(minX: number, maxX: number): Staff {
    const grid = [...this.grid];
    if (minX >= 0 && minX < grid[0].x) grid.unshift(new StaffPoint(minX, grid[0].y, grid[0].angle));
    const last = grid[grid.length - 1];
    if (maxX >= 0 && maxX > last.x) grid.push(new StaffPoint(maxX, last.y, last.angle));
    return new Staff(grid);
  }

  copy(): Staff {
    return new Staff(this.grid);
  }

  transformCoordinates(transformation: Transformation): Staff {
    const copy = new Staff(this.grid.map((p) => p.transformCoordinates(transformation)));
    copy.symbols = this.symbols.map((s) => s.transformCoordinates(transformation));
    copy.isGrandstaff = this.isGrandstaff;
    return copy;
  }
}

/** A grand staff or a staff with several voices. */
export class MultiStaff {
  staffs: Staff[];

  constructor(
    staffs: Staff[],
    public connections: RotatedBoundingBox[],
    /** The staff relation model is sure that the staffs belong together. */
    public certain = false,
  ) {
    this.staffs = [...staffs].sort((a, b) => a.minY - b.minY);
  }

  merge(other: MultiStaff): MultiStaff {
    const staffs: Staff[] = [];
    for (const staff of [...this.staffs, ...other.staffs]) if (!staffs.includes(staff)) staffs.push(staff);
    const connections: RotatedBoundingBox[] = [];
    for (const c of [...this.connections, ...other.connections])
      if (!connections.some((known) => known.equals(c))) connections.push(c);
    return new MultiStaff(staffs, connections);
  }

  breakApart(): MultiStaff[] {
    return this.staffs.map((staff) => new MultiStaff([staff], []));
  }
}

// Recordings of homr's objects: { class, ...fields in snake_case }, arrays as NdArrays, enums as { enum }.

const CLASSES: Record<string, { prototype: object }> = {
  BoundingBox,
  RotatedBoundingBox,
  BoundingEllipse,
  Accidental,
  Rest,
  Note,
  BarLine,
  Clef,
  StaffPoint,
  Staff,
  MultiStaff,
  InputPredictions,
};
const ENUMS: Record<string, HomrEnum> = Object.fromEntries(
  [...Object.values(StemDirection), ...Object.values(NoteHeadType)].map((e) => [`${e.type}.${e.name}`, e]),
);

/** Lets other modules' classes be rebuilt from recordings. */
export function registerClass(name: string, type: { prototype: object }) {
  CLASSES[name] = type;
}
export function registerEnum(value: HomrEnum) {
  ENUMS[`${value.type}.${value.name}`] = value;
}

const camel = (name: string) => name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const snake = (name: string) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const isNdArray = (v: unknown): v is NdArray =>
  typeof v === 'object' && v !== null && 'shape' in v && 'dtype' in v && 'data' in v;

/** Points from an array of shape (n, 2) or (n, 1, 2). */
const points = (array: NdArray): Point[] => {
  const values = Array.from(array.data as ArrayLike<number | bigint>, Number);
  const out: Point[] = [];
  for (let i = 0; i < values.length; i += 2) out.push([values[i], values[i + 1]]);
  return out;
};

/** Rebuilds homr's objects from a recording, field by field, as homr left them. */
export function fromRecord(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fromRecord);
  if (isNdArray(value) || value === null || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (typeof record.enum === 'string') return ENUMS[record.enum] ?? record;
  if (typeof record.class !== 'string')
    return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, fromRecord(v)]));
  const type = CLASSES[record.class];
  const object: Record<string, unknown> = type ? Object.create(type.prototype) : { class: record.class };
  for (const [key, field] of Object.entries(record)) {
    if (key === 'class') continue;
    object[camel(key)] = key === 'polygon' && isNdArray(field) ? points(field) : fromRecord(field);
  }
  return object;
}

/** The recording homr would make of an object, for comparing. */
export function toRecord(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toRecord);
  if (value instanceof HomrEnum) return { enum: `${value.type}.${value.name}` };
  if (isNdArray(value) || value === null || typeof value !== 'object') return value;
  const record: Record<string, unknown> = {};
  const name = (value as object).constructor?.name;
  if (name && name !== 'Object') record.class = name;
  for (const [key, field] of Object.entries(value)) record[snake(key)] = toRecord(field);
  return record;
}
