"""Makes the generated test pieces: for each, the answer as MusicXML, its pages as SVG, and a degraded "scan" PDF.

The clean PDF is printed from the SVG pages by corpus/printPdfs.ts, in Chrome, so that it is a vector PDF like a
notation program's export. The melodies are traditional or written for these tests.

Usage: python corpus/make_pieces.py   (writes corpus/pieces/<piece>/)
"""

import io
import random
from fractions import Fraction
from pathlib import Path

import resvg_py
import verovio
from PIL import Image, ImageFilter

ROOT = Path(__file__).parent / "pieces"
DIV = 12  # divisions per quarter: holds eighths, sixteenths and triplets
STEPS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
SHARPS_ORDER = "FCGDAEB"
TYPES = {
    Fraction(4): ("whole", 0), Fraction(3): ("half", 1), Fraction(2): ("half", 0), Fraction(3, 2): ("quarter", 1),
    Fraction(1): ("quarter", 0), Fraction(3, 4): ("eighth", 1), Fraction(1, 2): ("eighth", 0),
    Fraction(1, 4): ("16th", 0),
}


def key_alters(fifths: int) -> dict[str, int]:
    if fifths >= 0:
        return {s: 1 for s in SHARPS_ORDER[:fifths]}
    return {s: -1 for s in SHARPS_ORDER[::-1][:-fifths]}


def parse(p: str) -> tuple[str, int | None, int]:
    """'F#5' -> ('F', 1, 5); 'Bn4' -> ('B', 0, 4); 'G4' -> ('G', None, 4): None means as the key says."""
    step, octave = p[0], int(p[-1])
    mark = p[1:-1]
    alter = {"#": 1, "b": -1, "n": 0, "": None}[mark]
    return step, alter, octave


class Measure:
    """Writes one measure, keeping track of accidentals so that each is printed where it is needed."""

    def __init__(self, fifths: int):
        self.key = key_alters(fifths)
        self.seen: dict[tuple[str, int], int] = {}
        self.xml: list[str] = []
        # For beams: where each note starts, whether it has a flag, and its tuplet.
        self.at = Fraction(0)
        self.flags: list[tuple[int, Fraction, bool, object]] = []

    def pitch(self, p: str) -> str:
        step, alter, octave = parse(p)
        current = self.seen.get((step, octave), self.key.get(step, 0))
        actual = current if alter is None else alter
        accidental = ""
        if actual != current:
            accidental = {1: "sharp", -1: "flat", 0: "natural"}[actual]
            self.seen[(step, octave)] = actual
        a = f"<alter>{actual}</alter>" if actual else ""
        return f"<pitch><step>{step}</step>{a}<octave>{octave}</octave></pitch>", accidental

    def note(self, p, quarters, *, voice=1, staff=None, tie=None, tuplet=None, chord=False):
        """p: a pitch, a list of pitches (a chord) or None (a rest). tuplet: (position, actual, normal)."""
        if isinstance(p, list):
            for i, q in enumerate(p):
                self.note(q, quarters, voice=voice, staff=staff, tie=tie, tuplet=tuplet, chord=i > 0)
            return
        quarters = Fraction(quarters)
        shown = quarters * tuplet[1] / tuplet[2] if tuplet else quarters
        kind, dots = TYPES[shown]
        body, accidental = ("<rest/>", "") if p is None else self.pitch(p)
        ties = "".join(f'<tie type="{t}"/>' for t in (tie or "").split() if t)
        tied = "".join(f'<tied type="{t}"/>' for t in (tie or "").split() if t)
        notations = tied
        modification = ""
        if tuplet:
            position, actual, normal = tuplet
            modification = (f"<time-modification><actual-notes>{actual}</actual-notes>"
                            f"<normal-notes>{normal}</normal-notes></time-modification>")
            if position in ("start", "stop"):
                notations += f'<tuplet type="{position}" bracket="yes"/>' if position == "start" else '<tuplet type="stop"/>'
        if not chord:
            self.flags.append((len(self.xml), self.at, p is not None and kind in ("eighth", "16th"), tuplet and tuplet[1:]))
            self.at += quarters
        self.xml.append(
            f"<note>{'<chord/>' if chord else ''}{body}<duration>{int(quarters * DIV)}</duration>{ties}"
            f"<voice>{voice}</voice><type>{kind}</type>{'<dot/>' * dots}"
            f"{f'<accidental>{accidental}</accidental>' if accidental else ''}{modification}"
            f"{f'<staff>{staff}</staff>' if staff else ''}"
            f"{f'<notations>{notations}</notations>' if notations else ''}</note>"
        )

    def beam(self, beat: Fraction) -> None:
        """Joins flagged notes in the same beat, or the same tuplet, with a beam."""
        groups: list[list[int]] = []
        last = None
        for index, at, flagged, tuplet in self.flags:
            group = ("tuplet", tuplet, int(at // beat)) if tuplet else ("beat", int(at // beat))
            if flagged and group == last and groups:
                groups[-1].append(index)
            elif flagged:
                groups.append([index])
            last = group if flagged else None
        for group in groups:
            if len(group) < 2:
                continue
            for i, index in enumerate(group):
                kind = "begin" if i == 0 else "end" if i == len(group) - 1 else "continue"
                note = self.xml[index]
                at = note.find("<notations>") if "<notations>" in note else note.rfind("</note>")
                self.xml[index] = f'{note[:at]}<beam number="1">{kind}</beam>{note[at:]}'

    def backup(self, quarters):
        self.xml.append(f"<backup><duration>{int(Fraction(quarters) * DIV)}</duration></backup>")


def attributes(fifths, beats, beat_type, staves=1, clefs=(("G", 2),)):
    clef = "".join(f'<clef number="{i + 1}"><sign>{s}</sign><line>{n}</line></clef>' for i, (s, n) in enumerate(clefs))
    return (f"<attributes><divisions>{DIV}</divisions><key><fifths>{fifths}</fifths></key>"
            f"<time><beats>{beats}</beats><beat-type>{beat_type}</beat-type></time>"
            f"{f'<staves>{staves}</staves>' if staves > 1 else ''}{clef}</attributes>")


def time_change(beats, beat_type):
    return f"<attributes><time><beats>{beats}</beats><beat-type>{beat_type}</beat-type></time></attributes>"


def score(title: str, parts: list[tuple[str, list[str]]]) -> str:
    """parts: (name, measures' inner XML)."""
    part_list = "".join(f'<score-part id="P{i + 1}"><part-name>{n}</part-name></score-part>' for i, (n, _) in enumerate(parts))
    body = "".join(
        f'<part id="P{i + 1}">' + "".join(f'<measure number="{m + 1}">{x}</measure>' for m, x in enumerate(ms)) + "</part>"
        for i, (_, ms) in enumerate(parts)
    )
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">'
            f"<work><work-title>{title}</work-title></work><part-list>{part_list}</part-list>{body}</score-partwise>\n")


def melody(fifths, bars, first="", changes=None, compound_from=None):
    """bars: lists of (pitch, quarters[, options]). changes: {bar index: attributes XML to put first}.
    From bar `compound_from` on, beams join dotted quarters (6/8)."""
    out = []
    for i, bar in enumerate(bars):
        m = Measure(fifths)
        for item in bar:
            p, q, *rest = item
            m.note(p, q, **(rest[0] if rest else {}))
        compound = compound_from is not None and i >= compound_from
        m.beam(Fraction(3, 2) if compound else Fraction(1))
        lead = first if i == 0 else (changes or {}).get(i, "")
        out.append(lead + "".join(m.xml))
    return out


# The tempo is only played, not printed: the drawing tools lack the metronome mark's note symbol.
TEMPO = '<sound tempo="{}"/>'



def ode_violin_piano():
    tune = [
        [("F#5", 1), ("F#5", 1), ("G5", 1), ("A5", 1)], [("A5", 1), ("G5", 1), ("F#5", 1), ("E5", 1)],
        [("D5", 1), ("D5", 1), ("E5", 1), ("F#5", 1)], [("F#5", 1.5), ("E5", 0.5), ("E5", 2)],
        [("F#5", 1), ("F#5", 1), ("G5", 1), ("A5", 1)], [("A5", 1), ("G5", 1), ("F#5", 1), ("E5", 1)],
        [("D5", 1), ("D5", 1), ("E5", 1), ("F#5", 1)], [("E5", 1.5), ("D5", 0.5), ("D5", 2)],
        [("E5", 1), ("E5", 1), ("F#5", 1), ("D5", 1)], [("E5", 1), ("F#5", 0.5), ("G5", 0.5), ("F#5", 1), ("D5", 1)],
        [("E5", 1), ("F#5", 0.5), ("G5", 0.5), ("F#5", 1), ("E5", 1)], [("D5", 1), ("E5", 1), ("A4", 1), (None, 1)],
        [("F#5", 1), ("F#5", 1), ("G5", 1), ("A5", 1)], [("A5", 1), ("G5", 1), ("F#5", 1), ("E5", 1)],
        [("D5", 1), ("D5", 1), ("E5", 1), ("F#5", 1)], [("E5", 1.5), ("D5", 0.5), ("D5", 2)],
    ]
    harmony = "DADADADAADAADADA"
    right = {"D": ["D4", "F#4", "A4"], "A": ["C#4", "E4", "A4"]}
    left = {"D": "D3", "A": "A2"}
    violin = melody(2, tune, attributes(2, 4, 4) + TEMPO.format(96))
    piano = []
    for i, h in enumerate(harmony):
        m = Measure(2)
        for _ in range(4):
            m.note(right[h], 1, staff=1)
        m.backup(4)
        m.note(left[h], 2, staff=2, voice=5)
        m.note(left[h], 2, staff=2, voice=5)
        piano.append((attributes(2, 4, 4, 2, (("G", 2), ("F", 4))) if i == 0 else "") + "".join(m.xml))
    return score("Ode to Joy", [("Violin", violin), ("Piano", piano)])


def ties_accidentals():
    s, e = "start", "stop"
    bars = [
        [("F5", 2), ("G5", 1), ("A5", 1, {"tie": s})],
        [("A5", 1, {"tie": e}), ("Bn5", 1), ("C6", 2)],
        [("C#6", 1), ("D6", 1), ("Eb6", 1), ("D6", 1)],
        [("C6", 2, {"tie": s}), ("C6", 1, {"tie": e}), ("Bb5", 1)],
        [("A5", 0.5), ("Ab5", 0.5), ("G5", 0.5), ("F#5", 0.5), ("G5", 2)],
        [("E7", 1), ("D7", 1), ("C7", 1), ("A6", 1)],
        [("F6", 2), ("F6", 2, {"tie": s})],
        [("F6", 4, {"tie": e})],
        [("G3", 1), ("A3", 1), ("Bb3", 1), ("Bn3", 1)],
        [("C4", 0.5), ("C#4", 0.5), ("D4", 1), ("Eb4", 1), ("En4", 1)],
        [("F4", 1.5), ("G4", 0.5), ("A4", 1), ("Bb4", 1, {"tie": s})],
        [("Bb4", 2, {"tie": e}), ("A4", 2)],
        [("G4", 1), ("G#4", 1), ("A4", 1), ("A#4", 1)],
        [("B4", 1), ("C5", 1), ("C#5", 1), ("D5", 1)],
        [("E5", 2), ("C5", 2, {"tie": s})],
        [("C5", 2, {"tie": e}), ("F5", 2)],
    ]
    return score("Ties and Accidentals", [("Violin", melody(-1, bars, attributes(-1, 4, 4) + TEMPO.format(84)))])


def triplet(pitches, each, actual=3, normal=2):
    out = []
    for i, p in enumerate(pitches):
        position = "start" if i == 0 else "stop" if i == len(pitches) - 1 else "mid"
        out.append((p, Fraction(each), {"tuplet": (position, actual, normal)}))
    return out


def triplets():
    third = Fraction(1, 3)
    bars = [
        [*triplet(["G4", "A4", "B4"], third), ("C5", 1), ("D5", 1)],
        [*triplet(["E5", "D5", "C5"], third), *triplet(["B4", "A4", "G4"], third), ("A4", 1)],
        [("B4", 1), *triplet(["C5", "D5", "E5"], Fraction(2, 3))],
        [("D5", 2), *triplet(["B4", "C5", "D5"], third)],
        [*triplet(["G5", "F#5", "E5"], third), *triplet(["D5", "C5", "B4"], third), *triplet(["A4", "B4", "C5"], third)],
        [("D5", 1), *triplet(["E5", "F#5", "G5"], Fraction(2, 3))],
        [*triplet(["A5", "G5", "F#5"], third), ("E5", 0.5), ("D5", 0.5), ("C5", 1)],
        [("B4", 3)],
        [("D5", 1), ("E5", 0.5), ("F#5", 1), ("G5", 0.5)],
        [("A5", 1.5), ("G5", 1.5)],
        [("F#5", 0.5), ("E5", 0.5), ("D5", 0.5), ("E5", 1.5)],
        [("D5", 3)],
        [("B4", 1), ("C5", 0.5), ("D5", 1), ("E5", 0.5)],
        [("F#5", 1.5), ("A5", 1.5)],
        [("G5", 0.5), ("F#5", 0.5), ("E5", 0.5), ("F#5", 0.5), ("E5", 0.5), ("D5", 0.5)],
        [("G5", 3)],
    ]
    first = attributes(1, 3, 4) + TEMPO.format(80)
    return score("Triplets", [("Violin", melody(1, bars, first, {8: time_change(6, 8)}, compound_from=8))])


def two_voices():
    out = []
    stops = [
        [(["D4", "A4"], 2), (["G4", "D5"], 2)], [(["A4", "E5"], 2), (["D4", "B4"], 2)],
        [(["G3", "D4"], 1), (["G4", "B4"], 1), (["D4", "F#4"], 2)], [(["G3", "G4"], 4)],
    ]
    out += melody(1, stops, attributes(1, 4, 4) + TEMPO.format(72))
    upper = [["B4", "C5", "D5", "B4"], ["A4", "B4", "C5", "A4"], ["G4", "A4", "B4", "D5"], ["G5", "F#5", "G5", "G5"]]
    lower = [["G4", "G4"], ["F#4", "F#4"], ["E4", "D4"], ["D4", "B3"]]
    for up, low in zip(upper, lower):
        m = Measure(1)
        for p in up:
            m.note(p, 1, voice=1)
        m.backup(4)
        for p in low:
            m.note(p, 2, voice=2)
        out.append("".join(m.xml))
    return score("Two Voices", [("Violin", out)])


def two_pages():
    rnd = random.Random(7)
    scale = ["D4", "E4", "F#4", "G4", "A4", "B4", "C#5", "D5", "E5", "F#5", "G5", "A5"]
    bars, at = [], 4
    rhythms4 = [[1, 1, 1, 1], [2, 1, 1], [1, 0.5, 0.5, 2], [1.5, 0.5, 1, 1], [0.5, 0.5, 1, 0.5, 0.5, 1]]
    rhythms3 = [[1, 1, 1], [2, 1], [1, 0.5, 0.5, 1], [1.5, 0.5, 1]]
    for i in range(48):
        bar = []
        for q in rnd.choice(rhythms4 if i < 24 else rhythms3):
            at = max(0, min(len(scale) - 1, at + rnd.choice([-2, -1, -1, 1, 1, 2])))
            bar.append((scale[at], q))
        bars.append(bar)
    bars[23] = [("D5", 4)]
    bars[47] = [("D5", 3)]
    first = attributes(2, 4, 4) + TEMPO.format(100)
    return score("Two Pages", [("Violin", melody(2, bars, first, {24: time_change(3, 4)}))])


PIECES = {
    "ode-violin-piano": ode_violin_piano,
    "ties-accidentals": ties_accidentals,
    "triplets": triplets,
    "two-voices": two_voices,
    "two-pages": two_pages,
}


def pages(xml: str, size: float = 1) -> list[str]:
    """size: how large the music is drawn on the page; larger music needs more pages."""
    tk = verovio.toolkit()
    tk.setOptions({"pageWidth": round(2100 / size), "pageHeight": round(2970 / size), "scale": 40, "adjustPageHeight": False,
                   "footer": "none", "header": "auto", "breaks": "auto"})
    tk.loadData(xml)
    return [tk.renderToSVG(n) for n in range(1, tk.getPageCount() + 1)]


def degrade(img: Image.Image, seed: int) -> Image.Image:
    """Greyer, blurred, smaller, noisy and turned 1.2 degrees, as from a cheap scanner."""
    rnd = random.Random(seed)
    g = img.convert("L").rotate(1.2, expand=True, fillcolor=255, resample=Image.BICUBIC)
    g = g.filter(ImageFilter.GaussianBlur(1.1)).resize((g.width * 2 // 3, g.height * 2 // 3))
    px = g.load()
    for y in range(g.height):
        shade = 0.88 + 0.06 * (y / g.height)
        for x in range(g.width):
            px[x, y] = max(0, min(255, int(px[x, y] * shade + rnd.gauss(0, 10))))
    return g


def main() -> None:
    for name, make in PIECES.items():
        folder = ROOT / name
        folder.mkdir(parents=True, exist_ok=True)
        xml = make()
        (folder / "answer.musicxml").write_text(xml)
        # Two Pages is drawn larger, so that it needs both.
        svgs = pages(xml, 1.5 if name == "two-pages" else 1)
        for old in folder.glob("page-*.svg"):
            old.unlink()
        scans = []
        for n, svg in enumerate(svgs, 1):
            (folder / f"page-{n}.svg").write_text(svg)
            data = bytes(resvg_py.svg_to_bytes(svg_string=svg, width=2480, background="white"))
            scans.append(degrade(Image.open(io.BytesIO(data)), n))
        scans[0].save(folder / "scan.pdf", save_all=True, append_images=scans[1:], resolution=200)
        print(name, len(svgs), "pages")


if __name__ == "__main__":
    main()
