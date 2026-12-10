/** The test pieces: generated ones with known answers, real scans, and private files that stay out of git. */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface Piece {
  name: string;
  kind: 'generated' | 'real' | 'private';
  /** Each version of the piece, as its files in page order: `score` and `scan` for generated pieces, else `pages`. */
  variants: Record<string, string[]>;
  /** The music as written, for generated pieces. */
  answer?: string;
}

const PAGES = /\.(pdf|png|jpe?g|webp)$/i;

const folders = (path: string) =>
  existsSync(path)
    ? readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];

/** Files of a piece in page order, so that page-2 comes before page-10. */
const pagesIn = (folder: string) =>
  readdirSync(folder)
    .filter((name) => PAGES.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map((name) => join(folder, name));

export function listPieces(root = 'corpus'): Piece[] {
  const generated = folders(join(root, 'pieces')).map((name): Piece => {
    const folder = join(root, 'pieces', name);
    return {
      name,
      kind: 'generated',
      variants: { score: [join(folder, 'score.pdf')], scan: [join(folder, 'scan.pdf')] },
      answer: join(folder, 'answer.musicxml'),
    };
  });
  const other = (kind: 'real' | 'private') =>
    folders(join(root, kind)).map(
      (name): Piece => ({ name, kind, variants: { pages: pagesIn(join(root, kind, name)) } }),
    );
  return [...generated, ...other('real'), ...other('private')];
}
