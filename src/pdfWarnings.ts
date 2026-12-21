/**
 * The warnings of PDF.js, watched while a PDF is open. PDF.js removes an image of more than `maxImageSize` pixels from
 * a page before decoding it, and the only trace is a warning, written with console.warn in the thread that parses the
 * file. In both entries that is the thread of the reader. Counting these warnings is what makes such a page fail as
 * too large, rather than be drawn without the image and read as a page without music.
 *
 * The warnings are recognised by the exact text of PDF.js 6.5.438, the version pinned in package.json. A test of each
 * entry draws a PDF with an image over the limit and fails if the text changes.
 */

/** What PDF.js writes when it removes an image over the limit. */
export const REMOVED_IMAGE = 'Warning: Image exceeded maximum allowed size and was removed.';
/** The start of every warning of PDF.js, about the file or about PDF.js itself. */
const WARNING = 'Warning: ';

let removed = 0;
/** For each watch, the console.warn it replaced, and whether it is still on: a stopped watch only passes messages on. */
const watches = new Map<typeof console.warn, { before: typeof console.warn; on: boolean }>();

/**
 * How many images PDF.js has removed in this thread so far: the difference over a page is the images removed from that
 * page.
 */
export const removedImages = () => removed;

/**
 * Starts watching the warnings of PDF.js in this thread; the function given back stops it. Each watch wraps the
 * console.warn of the moment, so a watch started after something else replaced console.warn still receives the
 * warnings. While a watch is on, a removed image is counted once and not written, and with `quiet` no warning of
 * PDF.js is written at all. Anything else written with console.warn is written as before.
 */
export function watchPdfWarnings({ quiet }: { quiet: boolean }): () => void {
  const watch = { before: console.warn, on: true };
  const wrapper = (...args: unknown[]) => {
    const [message] = args;
    if (watch.on && typeof message === 'string' && message.startsWith(WARNING)) {
      if (message === REMOVED_IMAGE) {
        removed++;
        return;
      }
      if (quiet) return;
    }
    watch.before.apply(console, args);
  };
  watches.set(wrapper, watch);
  console.warn = wrapper;
  return () => {
    watch.on = false;
    // From the top, what each stopped watch replaced is put back. A watch under something that replaced it since
    // stays in place, and only passes messages on.
    for (let top = watches.get(console.warn); top && !top.on; top = watches.get(console.warn)) {
      watches.delete(console.warn);
      console.warn = top.before;
    }
  };
}
