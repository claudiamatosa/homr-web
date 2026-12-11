/**
 * OpenCV.js, loaded once. Its memory is not garbage collected, so the port makes images and vectors only through
 * the helpers here, which count them until they are deleted, and keeps them in withMats where it can.
 */
// biome-ignore lint/suspicious/noExplicitAny: OpenCV.js's own types lack functions homr uses, such as ellipse2Poly.
export type Cv = any;
export interface Deletable {
  delete(): void;
  isDeleted(): boolean;
}

let loaded: Cv | undefined;
let loading: Promise<void> | undefined;
/** The loader wraps the module, because a module with then() can't be returned from a promise. */
let loader: (() => Promise<{ cv: Cv }>) | undefined;
const live = new Set<Deletable>();

/**
 * Says how to get the OpenCV.js module: require() in Node, importScripts or an import in a worker. OpenCV.js's
 * module has a then() of its own, which bundlers and Node's import treat as a promise, so it is never imported here.
 */
export function setCvLoader(load: () => Promise<{ cv: Cv }>) {
  loader = load;
}

/** Loads OpenCV.js once, with the loader setCvLoader was given. */
export function loadCv(): Promise<void> {
  loading ??= (async () => {
    if (!loader) throw new Error('No OpenCV.js loader: call setCvLoader first');
    loaded = (await loader()).cv;
    return { cv: loaded };
  })().then(() => undefined);
  return loading;
}

/** OpenCV.js, once loadCv has finished. */
export function cv(): Cv {
  if (!loaded) throw new Error('OpenCV.js is not loaded yet: await loadCv() first');
  return loaded;
}

/** Counts an OpenCV.js object until it is deleted. */
export function track<T extends Deletable>(object: T): T {
  live.add(object);
  const remove = object.delete.bind(object);
  object.delete = () => {
    live.delete(object);
    remove();
  };
  return object;
}

/** How many images and vectors are alive: zero once a page is read. */
export const liveCount = () => live.size;

export const mat = (rows?: number, cols?: number, type?: number, scalar?: number[]) =>
  track(
    rows === undefined
      ? new (cv().Mat)()
      : scalar
        ? new (cv().Mat)(rows, cols, type, scalar)
        : new (cv().Mat)(rows, cols, type),
  );
export const matFromArray = (rows: number, cols: number, type: number, data: ArrayLike<number>) =>
  track(cv().matFromArray(rows, cols, type, data));
export const matVector = () => track(new (cv().MatVector)());
export const pointVector = () => track(new (cv().PointVector)());

/** Runs work with a keep() that marks objects to delete when the work returns or throws. */
export function withMats<T>(run: (keep: <M extends Deletable>(object: M) => M) => T): T {
  const kept: Deletable[] = [];
  try {
    return run((object) => {
      kept.push(object);
      return object;
    });
  } finally {
    for (const object of kept) if (!object.isDeleted()) object.delete();
  }
}

/** The size of OpenCV.js's WebAssembly memory, which only grows: read through a Mat's view onto it. */
export function heapBytes(): number {
  return withMats((keep) => (keep(mat(1, 1, cv().CV_8UC1)).data as Uint8Array).buffer.byteLength);
}
