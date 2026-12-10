/**
 * Where the test pages were drawn. homr's reference answers were made from those exact pixels, and another Chromium,
 * or the same Chromium on another kind of computer, can draw text and curves slightly differently.
 */
export interface Drawing {
  chromium: string;
  platform: string;
  arch: string;
}

/** Why pages can't be drawn here, or undefined if they can. */
export function drawingProblem(recorded: Drawing, here: Drawing): string | undefined {
  if (recorded.chromium !== here.chromium)
    return `The pages were drawn with Chromium ${recorded.chromium}, not ${here.chromium}. Install Playwright's.`;
  if (recorded.platform !== here.platform || recorded.arch !== here.arch)
    return (
      `The pages were drawn on ${recorded.platform} ${recorded.arch}, not ${here.platform} ${here.arch}: ` +
      'they would differ slightly from the ones homr read.'
    );
  return undefined;
}
