import { expect, test } from 'vitest';
import { Element, serialize, subElement } from './xml.ts';

test("writes what Python's ElementTree writes", () => {
  const root = new Element('score-partwise', { version: '4.0' });
  const work = subElement(root, 'work');
  subElement(work, 'work-title').text = '';
  subElement(root, 'defaults');
  const part = subElement(root, 'part', { id: 'P1' });
  const measure = subElement(part, 'measure', { number: '1' });
  subElement(subElement(measure, 'note'), 'words').text = 'A & B <c> "d" \'e\'';
  subElement(measure, 'direction', { placement: 'above', type: 'x"y&z<' });
  expect(serialize(root, { declaration: true })).toBe(
    "<?xml version='1.0' encoding='utf-8'?>\n" +
      '<score-partwise version="4.0"><work><work-title /></work><defaults /><part id="P1"><measure number="1">' +
      '<note><words>A &amp; B &lt;c&gt; "d" \'e\'</words></note><direction placement="above" type="x&quot;y&amp;z&lt;" />' +
      '</measure></part></score-partwise>',
  );
});

test('finds elements by path, as ElementTree does', () => {
  const root = new Element('score-partwise');
  const part = subElement(root, 'part');
  for (const n of ['1', '2']) subElement(subElement(part, 'measure', { number: n }), 'note');
  expect(root.findall('part/measure').map((m) => m.attrib.number)).toEqual(['1', '2']);
  expect(root.find('part/measure')?.attrib.number).toBe('1');
  expect([...root.iter('note')]).toHaveLength(2);
});
