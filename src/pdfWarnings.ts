/**
 * The warnings of PDF.js, watched while a PDF is open. PDF.js removes an image of more than `maxImageSize` pixels from
 * a page before decoding it, and the only trace is a warning, written with console.warn in the thread that parses the
 * file. In both entries that is the thread of the reader. Counting these warnings is what makes such a page fail as
 * too large, rather than be drawn without the image and read as a page without music.
 *
 * The warnings are recognised by the exact text of PDF.js 6.5.438, the version that package.json pins. A test of each
 * entry draws a PDF with an image over the limit and fails if the text changes.
 */

/** What PDF.js writes when it removes an image over the limit. */
export const REMOVED_IMAGE = 'Warning: Image exceeded maximum allowed size and was removed.';
/** The start of every warning of PDF.js, about the file or about PDF.js itself. */
const WARNING = 'Warning: ';

let watching = 0;
let quiet = 0;
let removed = 0;
let original: typeof console.warn | undefined;
let wrapper: typeof console.warn | undefined;

/** How many images PDF.js has removed in this thread so far: the difference over a page is what that page lost. */
export const removedImages = () => removed;

/**
 * Starts watching the warnings of PDF.js in this thread; the function given back stops it. While any watch is on, a
 * removed image is counted and not written, and with `quiet` no warning of PDF.js is written at all. Anything else
 * written with console.warn is written as before.
 */
export function watchPdfWarnings({ quiet: silent }: { quiet: boolean }): () => void {
  if (watching++ === 0) {
    const before = console.warn;
    original = before;
    wrapper = (...args: unknown[]) => {
      const [message] = args;
      if (typeof message === 'string' && message.startsWith(WARNING)) {
        if (message === REMOVED_IMAGE) {
          removed++;
          return;
        }
        if (quiet > 0) return;
      }
      before.apply(console, args);
    };
    console.warn = wrapper;
  }
  if (silent) quiet++;
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (silent) quiet--;
    if (--watching === 0) {
      // Put back only if nothing replaced the wrapper since: what replaced it then stays.
      if (console.warn === wrapper) console.warn = original!;
      original = wrapper = undefined;
    }
  };
}
