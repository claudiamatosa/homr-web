"""Scores homr's MusicXML against the known answer, per staff: notes, pitches and rhythms."""

import re
import sys
import xml.etree.ElementTree as ET

STEP = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def read(path):
    text = re.sub(r"<!--.*?-->", "", open(path).read())
    root = ET.fromstring(text.split("?>", 1)[-1] if text.startswith("<?") else text)
    staves = {}
    for part in root.iter("part"):
        div = 1
        for m in part.iter("measure"):
            for d in m.iter("divisions"):
                div = int(d.text)
            for n in m.iter("note"):
                staff = f"{part.get('id')}/{n.findtext('staff') or '1'}"
                dur = round(int(n.findtext("duration") or 0) / div, 3)
                if n.find("rest") is not None:
                    pitch = "rest"
                else:
                    p = n.find("pitch")
                    pitch = 12 * (int(p.findtext("octave")) + 1) + STEP[p.findtext("step")] + int(float(p.findtext("alter") or 0))
                seq = staves.setdefault(staff, [])
                if n.find("chord") is not None and seq:
                    seq[-1] = (tuple(sorted(seq[-1][0] + (pitch,))), seq[-1][1])
                else:
                    seq.append(((pitch,), dur))
    return staves


def distance(a, b):
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


truth, found = read(sys.argv[1]), read(sys.argv[2])
for staff, want in truth.items():
    got = found.get(staff, [])
    def score(key):
        a, b = [key(e) for e in want], [key(e) for e in got]
        return max(0.0, 1 - distance(a, b) / len(a))
    print(f"  {staff}: {len(got)}/{len(want)} events · notes {score(lambda e: e):.0%} · pitch {score(lambda e: e[0]):.0%} · rhythm {score(lambda e: e[1]):.0%}")
