/**
 * Small PDFs made in the tests, of A4 pages that are each covered by one black image of one bit a pixel: the pixels are
 * zeros compressed twice with Flate, so an image of 20,000 by 20,000 pixels takes a few kilobytes. Used by the unit
 * tests and by the test page of the browser tests.
 */
import { zlibSync } from 'fflate';

/** Where the image is: a page resource, an image inside the content of the page, or a resource of a form on the page. */
export type ImagePlace = 'xobject' | 'inline' | 'form';

const text = (value: string) => Uint8Array.from(value, (c) => c.charCodeAt(0));
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** A PDF of one page that shows one black image of the given size in pixels. */
export function pdfWithImage(width: number, height: number, place: ImagePlace = 'xobject'): Uint8Array<ArrayBuffer> {
  return pdfWithImages([[width, height]], place);
}

/** A PDF with one page for each size, each page showing one black image of that size in pixels. */
export function pdfWithImages(sizes: [number, number][], place: ImagePlace = 'xobject'): Uint8Array<ArrayBuffer> {
  const stream = (dict: string, data: Uint8Array) => [
    text(`<< ${dict} /Length ${data.length} >>\nstream\n`),
    data,
    text('\nendstream'),
  ];
  const objects: Uint8Array[][] = [[text('<< /Type /Catalog /Pages 2 0 R >>')], []];
  const kids: number[] = [];
  for (const [width, height] of sizes) {
    const pixels = zlibSync(zlibSync(new Uint8Array(Math.ceil(width / 8) * height), { level: 9 }), { level: 9 });
    const image = `/Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 1`;
    // The page, then the content of the page, then the objects that it draws, numbered from 1.
    const at = objects.length + 1;
    kids.push(at);
    const page = (resources: string) =>
      text(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources ${resources} /Contents ${at + 1} 0 R >>`);
    if (place === 'inline') {
      objects.push([page('<< >>')]);
      const content = `q 595 0 0 842 0 0 cm BI /W ${width} /H ${height} /CS /G /BPC 1 /F [/AHx /Fl /Fl] ID\n${hex(pixels)}>\nEI Q`;
      objects.push(stream('', text(content)));
    } else if (place === 'xobject') {
      objects.push([page(`<< /XObject << /Im1 ${at + 2} 0 R >> >>`)]);
      objects.push(stream('', text('q 595 0 0 842 0 0 cm /Im1 Do Q')));
      objects.push(stream(`/Type /XObject /Subtype /Image ${image} /Filter [/FlateDecode /FlateDecode]`, pixels));
    } else {
      objects.push([page(`<< /XObject << /Fm1 ${at + 2} 0 R >> >>`)]);
      objects.push(stream('', text('q 595 0 0 842 0 0 cm /Fm1 Do Q')));
      objects.push(
        stream(
          `/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /Im1 ${at + 3} 0 R >> >>`,
          text('/Im1 Do'),
        ),
      );
      objects.push(stream(`/Type /XObject /Subtype /Image ${image} /Filter [/FlateDecode /FlateDecode]`, pixels));
    }
  }
  objects[1] = [text(`<< /Type /Pages /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] /Count ${kids.length} >>`)];
  const parts: Uint8Array[] = [text('%PDF-1.7\n')];
  let length = parts[0].length;
  const offsets: number[] = [];
  const add = (part: Uint8Array) => {
    parts.push(part);
    length += part.length;
  };
  for (const [index, object] of objects.entries()) {
    offsets.push(length);
    add(text(`${index + 1} 0 obj\n`));
    for (const part of object) add(part);
    add(text('\nendobj\n'));
  }
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  add(
    text(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`,
    ),
  );
  const pdf = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    pdf.set(part, at);
    at += part.length;
  }
  return pdf;
}
