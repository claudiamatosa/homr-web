"""Makes test sheet music with a known answer: MusicXML, a clean PDF and a degraded 'scan'."""

import random
import sys
from pathlib import Path

import io

import resvg_py
import verovio
from PIL import Image, ImageFilter

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)

STEPS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
KEY_SHARPS = {"F", "C"}  # D major
DIV = 4  # divisions per quarter

# Ode to Joy, D major, 4/4. (pitch, quarters); pitch like "F#5" or None for a rest.
MELODY = [
    [("F#5", 1), ("F#5", 1), ("G5", 1), ("A5", 1)],
    [("A5", 1), ("G5", 1), ("F#5", 1), ("E5", 1)],
    [("D5", 1), ("D5", 1), ("E5", 1), ("F#5", 1)],
    [("F#5", 1.5), ("E5", 0.5), ("E5", 2)],
    [("F#5", 1), ("F#5", 1), ("G5", 1), ("A5", 1)],
    [("A5", 1), ("G5", 1), ("F#5", 1), ("E5", 1)],
    [("D5", 1), ("D5", 1), ("E5", 1), ("F#5", 1)],
    [("E5", 1.5), ("D5", 0.5), ("D5", 2)],
    [("E5", 1), ("E5", 1), ("F#5", 1), ("D5", 1)],
    [("E5", 1), ("F#5", 0.5), ("G5", 0.5), ("F#5", 1), ("D5", 1)],
    [("E5", 1), ("F#5", 0.5), ("G5", 0.5), ("F#5", 1), ("E5", 1)],
    [("D5", 1), ("E5", 1), ("A4", 1), (None, 1)],
    [("F#5", 1), ("F#5", 1), ("G5", 1), ("A5", 1)],
    [("A5", 1), ("G5", 1), ("F#5", 1), ("E5", 1)],
    [("D5", 1), ("D5", 1), ("E5", 1), ("F#5", 1)],
    [("E5", 1.5), ("D5", 0.5), ("D5", 2)],
]
# Piano: right hand chords (quarters), left hand bass (halves). One chord per half bar.
HARMONY = ["D", "A", "D", "A", "D", "A", "D", "A", "A", "D", "A", "A", "D", "A", "D", "A"]
RH = {"D": ["D4", "F#4", "A4"], "A": ["C#4", "E4", "A4"]}
LH = {"D": "D3", "A": "A2"}

TYPES = {4: "whole", 2: "half", 1: "quarter", 0.5: "eighth", 1.5: "quarter", 3: "half"}


def pitch_xml(p: str) -> str:
    step, octave = p[0], p[-1]
    alter = 1 if "#" in p else 0
    a = f"<alter>{alter}</alter>" if alter else ""
    return f"<pitch><step>{step}</step>{a}<octave>{octave}</octave></pitch>"


def note_xml(p, q, staff=None, chord=False, voice=1, beam=None):
    dots = "<dot/>" if q in (1.5, 3) else ""
    body = "<rest/>" if p is None else pitch_xml(p)
    c = "<chord/>" if chord else ""
    s = f"<staff>{staff}</staff>" if staff else ""
    b = f'<beam number="1">{beam}</beam>' if beam else ""
    return (f"<note>{c}{body}<duration>{int(q * DIV)}</duration><voice>{voice}</voice>"
            f"<type>{TYPES[q]}</type>{dots}{s}{b}</note>")


def attrs(staves=1, clefs=(("G", 2),)):
    cl = "".join(f'<clef number="{i + 1}"><sign>{s}</sign><line>{l}</line></clef>' for i, (s, l) in enumerate(clefs))
    st = f"<staves>{staves}</staves>" if staves > 1 else ""
    return (f"<attributes><divisions>{DIV}</divisions><key><fifths>2</fifths></key>"
            f"<time><beats>4</beats><beat-type>4</beat-type></time>{st}{cl}</attributes>")


def violin_measure(i, notes):
    out = []
    eighths = [k for k, (_, q) in enumerate(notes) if q == 0.5]
    for k, (p, q) in enumerate(notes):
        beam = None
        if q == 0.5 and k + 1 < len(notes) and notes[k + 1][1] == 0.5:
            beam = "begin"
        elif q == 0.5 and k > 0 and notes[k - 1][1] == 0.5:
            beam = "end"
        out.append(note_xml(p, q, beam=beam))
    first = attrs() + '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>96</per-minute></metronome></direction-type><sound tempo="96"/></direction>' if i == 0 else ""
    return f'<measure number="{i + 1}">{first}{"".join(out)}</measure>'


def piano_measure(i):
    h1, h2 = HARMONY[i], HARMONY[i]
    rh = []
    for _ in range(4):
        for j, p in enumerate(RH[h1]):
            rh.append(note_xml(p, 1, staff=1, chord=j > 0, voice=1))
    lh = [note_xml(LH[h2], 2, staff=2, voice=5), note_xml(LH[h2], 2, staff=2, voice=5)]
    first = attrs(2, (("G", 2), ("F", 4))) if i == 0 else ""
    return (f'<measure number="{i + 1}">{first}{"".join(rh)}'
            f"<backup><duration>{4 * DIV}</duration></backup>{''.join(lh)}</measure>")


def score(with_piano: bool) -> str:
    parts = '<score-part id="P1"><part-name>Violin</part-name></score-part>'
    if with_piano:
        parts += '<score-part id="P2"><part-name>Piano</part-name></score-part>'
    body = '<part id="P1">' + "".join(violin_measure(i, m) for i, m in enumerate(MELODY)) + "</part>"
    if with_piano:
        body += '<part id="P2">' + "".join(piano_measure(i) for i in range(len(MELODY))) + "</part>"
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">'
            f"<work><work-title>Ode to Joy</work-title></work><part-list>{parts}</part-list>{body}</score-partwise>")


def render(xml: str, name: str):
    (OUT / f"{name}.musicxml").write_text(xml)
    tk = verovio.toolkit()
    tk.setOptions({"pageWidth": 2100, "pageHeight": 2970, "scale": 40, "adjustPageHeight": False, "footer": "none", "header": "auto"})
    tk.loadData(xml)
    pages = []
    for n in range(1, tk.getPageCount() + 1):
        png = OUT / f"{name}-p{n}.png"
        data = bytes(resvg_py.svg_to_bytes(svg_string=tk.renderToSVG(n), width=1654, background="white"))
        img = Image.open(io.BytesIO(data)).convert("RGB")
        img.save(png)
        pages.append(img)
    pages[0].save(OUT / f"{name}.pdf", save_all=True, append_images=pages[1:], resolution=200)
    return pages


def degrade(img: Image.Image) -> Image.Image:
    rnd = random.Random(1)
    g = img.convert("L").rotate(1.2, expand=True, fillcolor=255, resample=Image.BICUBIC)
    g = g.filter(ImageFilter.GaussianBlur(1.1)).resize((g.width * 2 // 3, g.height * 2 // 3))
    px = g.load()
    for y in range(g.height):
        shade = 0.88 + 0.06 * (y / g.height)
        for x in range(g.width):
            v = px[x, y] * shade + rnd.gauss(0, 10)
            px[x, y] = max(0, min(255, int(v)))
    return g


for name, piano in (("violin", False), ("violin-piano", True)):
    pages = render(score(piano), name)
    scans = [degrade(p) for p in pages]
    scans[0].save(OUT / f"{name}-scan.pdf", save_all=True, append_images=scans[1:], resolution=133)
    print(name, len(pages), "pages")
