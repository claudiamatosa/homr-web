/**
 * A small ElementTree, for building MusicXML in a worker, where there is no DOM. serialize writes what Python's
 * ElementTree.write(..., encoding="unicode") writes.
 */
export class Element {
  text: string | null = null;
  tail: string | null = null;
  children: Element[] = [];

  constructor(
    public tag: string,
    public attrib: Record<string, string> = {},
  ) {}

  append(child: Element) {
    this.children.push(child);
  }

  remove(child: Element) {
    const index = this.children.indexOf(child);
    if (index < 0) throw new Error('Element.remove(x): x not in list');
    this.children.splice(index, 1);
  }

  get(name: string): string | undefined {
    return this.attrib[name];
  }

  set(name: string, value: string) {
    this.attrib[name] = value;
  }

  /** Every element below, and this one, in document order; only those with the tag when given. */
  *iter(tag?: string): Generator<Element> {
    if (!tag || tag === '*' || this.tag === tag) yield this;
    for (const child of this.children) yield* child.iter(tag);
  }

  /** ElementTree paths: "a/b", "*", "." and ".//a". */
  findall(path: string): Element[] {
    let current: Element[] = [this];
    for (const [i, step] of path.split('/').entries()) {
      if (step === '.' && i === 0) continue;
      if (step === '') {
        current = current.flatMap((e) => [...e.iter()]);
        continue;
      }
      current = current.flatMap((e) => e.children.filter((c) => step === '*' || c.tag === step));
    }
    return current;
  }

  find(path: string): Element | undefined {
    return this.findall(path)[0];
  }

  findtext(path: string, fallback = ''): string {
    const found = this.find(path);
    return found ? (found.text ?? '') : fallback;
  }
}

/** The tag of comments, as ElementTree's Comment. */
export const COMMENT = '!--';

export const comment = (text: string) => Object.assign(new Element(COMMENT), { text });

export function subElement(parent: Element, tag: string, attrib: Record<string, string> = {}): Element {
  const child = new Element(tag, attrib);
  parent.append(child);
  return child;
}

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (text: string) =>
  escapeText(text).replace(/"/g, '&quot;').replace(/\r/g, '&#13;').replace(/\n/g, '&#10;').replace(/\t/g, '&#09;');

function write(element: Element, out: string[]) {
  if (element.tag === COMMENT) {
    out.push(`<!--${element.text ?? ''}-->`);
    if (element.tail) out.push(escapeText(element.tail));
    return;
  }
  out.push(`<${element.tag}`);
  for (const [name, value] of Object.entries(element.attrib)) out.push(` ${name}="${escapeAttribute(value)}"`);
  if (element.text || element.children.length) {
    out.push('>');
    if (element.text) out.push(escapeText(element.text));
    for (const child of element.children) write(child, out);
    out.push(`</${element.tag}>`);
  } else out.push(' />');
  if (element.tail) out.push(escapeText(element.tail));
}

export function serialize(root: Element, { declaration = false } = {}): string {
  const out: string[] = declaration ? ["<?xml version='1.0' encoding='utf-8'?>\n"] : [];
  write(root, out);
  return out.join('');
}
