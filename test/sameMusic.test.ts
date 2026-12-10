import { describe, expect, test } from 'vitest';
import { differences, musicOf } from './sameMusic.ts';

/** One violin bar in G: G4 quarter, A4 quarter, B4 half; `divisions` sets the unit. */
function bar({ divisions = 1, extra = '', a = '<step>A</step>', layout = '' } = {}) {
  const d = (quarters: number) => quarters * divisions;
  return `<?xml version="1.0"?><score-partwise version="4.0">${layout}
  <part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>
  <part id="P1"><measure number="1">
    <attributes><divisions>${divisions}</divisions><key><fifths>1</fifths></key>
      <time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
    <note><pitch><step>G</step><octave>4</octave></pitch><duration>${d(1)}</duration><voice>1</voice><type>quarter</type><stem>up</stem></note>
    <note><pitch>${a}<octave>4</octave></pitch><duration>${d(1)}</duration><voice>1</voice><type>quarter</type>${extra}</note>
    <note><pitch><step>B</step><octave>4</octave></pitch><duration>${d(2)}</duration><voice>1</voice><type>half</type></note>
  </measure></part></score-partwise>`;
}

test('finds no differences in the same music written differently', () => {
  const reordered = bar().replace(
    '<key><fifths>1</fifths></key>\n      <time><beats>4</beats><beat-type>4</beat-type></time>',
    '<time><beats>4</beats><beat-type>4</beat-type></time><key><fifths>1</fifths></key>',
  );
  expect(differences(musicOf(bar()), musicOf(bar({ divisions: 960 })))).toEqual([]);
  expect(differences(musicOf(bar()), musicOf(reordered))).toEqual([]);
});

test('names a wrong pitch by part, bar and note', () => {
  expect(differences(musicOf(bar()), musicOf(bar({ a: '<step>C</step>' })))).toEqual([
    'part 1, bar 1, note 2: expected A4 quarter at 1, found C4 quarter at 1',
  ]);
});

test('notices rhythm, ties, tuplets and missing bars', () => {
  const tied = bar({ extra: '<tie type="start"/><notations><tied type="start"/></notations>' });
  expect(differences(musicOf(bar()), musicOf(tied))).toHaveLength(1);
  const tuplet = bar({
    extra: '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>',
  });
  expect(differences(musicOf(bar()), musicOf(tuplet))).toHaveLength(1);
  const longer = bar().replace('<duration>2</duration>', '<duration>3</duration>');
  expect(differences(musicOf(bar()), musicOf(longer))).toHaveLength(1);
  const empty = bar().replace(/<measure number="1">[\s\S]*<\/measure>/, '');
  expect(differences(musicOf(bar()), musicOf(empty))).toEqual(['part 1: expected 1 bars, found 0']);
});

test('ignores layout and credits', () => {
  const layout =
    '<defaults><scaling><millimeters>7</millimeters><tenths>40</tenths></scaling></defaults>' +
    '<credit page="1"><credit-words>Title</credit-words></credit>';
  const printed = bar({ layout })
    .replace('<stem>up</stem>', '<stem>down</stem>')
    .replace('<measure number="1">', '<measure number="1"><print new-system="yes"/>');
  expect(differences(musicOf(bar()), musicOf(printed))).toEqual([]);
});

test('compares the notes of a chord in any order', () => {
  const chord = (low: string, high: string) =>
    bar().replace(
      '<note><pitch><step>G</step>',
      `<note><pitch><step>${low}</step><octave>3</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>` +
        `<note><chord/><pitch><step>${high}</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>` +
        '<note><chord/><pitch><step>G</step>',
    );
  expect(
    differences(
      musicOf(chord('D', 'B')),
      musicOf(chord('D', 'B').replace(/<step>D<\/step><octave>3<\/octave>/, '<step>D</step><octave>3</octave>')),
    ),
  ).toEqual([]);
  const reordered = (xml: string) => {
    const notes = xml.match(/<note>.*?<\/note>/gs)!;
    const [first, second] = notes;
    return xml
      .replace(first, '§1')
      .replace(second, '§2')
      .replace('§1', second.replace('<chord/>', ''))
      .replace('§2', first.replace('<note>', '<note><chord/>'));
  };
  expect(differences(musicOf(chord('D', 'B')), musicOf(reordered(chord('D', 'B'))))).toEqual([]);
});

describe('does not call different music the same', () => {
  const note = (step: string, octave: number, more = '', duration = 1, type = 'quarter') =>
    `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration><voice>1</voice><type>${type}</type>${more}</note>`;
  const chord = (more = '', duration = 1) =>
    note('D', 4) + note('B', 4, more, duration).replace('<note>', '<note><chord/>');
  const music = (body: string, attributes = '<clef><sign>G</sign><line>2</line></clef>') =>
    musicOf(
      `<score-partwise><part-list><score-part id="P1"/></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions>${attributes}</attributes>${body}</measure></part></score-partwise>`,
    );

  test('a tie on the upper note of a chord', () => {
    expect(differences(music(chord()), music(chord('<tie type="start"/>')))).toHaveLength(1);
  });

  test('a chord note of another length', () => {
    expect(differences(music(chord()), music(chord('', 2)))).toHaveLength(1);
  });

  test('a note on another staff', () => {
    expect(differences(music(note('G', 4, '<staff>1</staff>')), music(note('G', 4, '<staff>2</staff>')))).toHaveLength(
      1,
    );
  });

  test('a note at another place in the bar', () => {
    const first =
      note('G', 4) + note('A', 4) + '<backup><duration>2</duration></backup>' + note('D', 4, '<voice>2</voice>');
    const later =
      note('G', 4) + note('A', 4) + '<backup><duration>1</duration></backup>' + note('D', 4, '<voice>2</voice>');
    expect(differences(music(first), music(later))).toHaveLength(1);
  });

  test('grace notes of another type', () => {
    const grace = (type: string) =>
      `<note><grace/><pitch><step>A</step><octave>4</octave></pitch><voice>1</voice><type>${type}</type></note>${note('G', 4)}`;
    expect(differences(music(grace('eighth')), music(grace('16th')))).toHaveLength(1);
  });

  test('an octave clef', () => {
    const octave = '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>';
    expect(differences(music(note('G', 4)), music(note('G', 4), octave))).toHaveLength(1);
  });
});
