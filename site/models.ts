import type { Model } from '@claudiamatosa/homr-web';

const CACHE = 'homr-web-models';

/** The browser's cache, or nothing where it is blocked, as in some private windows. */
const openCache = () => caches.open(CACHE).catch(() => undefined);

/** A model's bytes: from the browser's cache, or downloaded and then kept there. */
export async function loadModel(
  model: Model,
  { signal, onBytes }: { signal?: AbortSignal; onBytes?(bytes: number): void } = {},
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const cache = 'caches' in globalThis ? await openCache() : undefined;
  const kept = await cache?.match(model.url);
  if (kept) {
    onBytes?.(model.bytes);
    return new Uint8Array(await kept.arrayBuffer());
  }
  const response = await fetch(model.url, { signal });
  if (!response.ok || !response.body) throw new Error(`The ${model.name} model: ${response.status}`);
  const bytes = new Uint8Array(model.bytes);
  let length = 0;
  for (const reader = response.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > model.bytes) throw new Error(`The ${model.name} model is too large`);
    bytes.set(value, length);
    length += value.length;
    onBytes?.(value.length);
  }
  if (length !== model.bytes) throw new Error(`The ${model.name} model is incomplete`);
  // A full cache only means downloading again next time.
  await cache?.put(model.url, new Response(bytes)).catch(() => {});
  return bytes;
}

/** Removes the kept models, for when one turns out to be damaged. */
export const forgetModels = async () => {
  if ('caches' in globalThis) await caches.delete(CACHE).catch(() => false);
};
