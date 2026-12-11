"""Makes the files that test how homr-web reads pages: a sideways photo, a locked PDF and a broken PDF.

Usage: .tmp/corpus-venv/bin/python corpus/fixtures/make.py
"""
from pathlib import Path

from PIL import Image
from pypdf import PdfReader, PdfWriter

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / "corpus" / "fixtures"
page = Image.open(ROOT / "corpus" / "pages" / "two-pages" / "score" / "001.png").convert("RGB")

# Stored turned a quarter turn to the left, with EXIF orientation 6 ("turn right to view"), as phones do.
exif = Image.Exif()
exif[0x0112] = 6
page.rotate(90, expand=True).save(HERE / "sideways.jpg", quality=90, exif=exif.tobytes())

# Needs a password to open.
writer = PdfWriter()
for p in PdfReader(ROOT / "corpus" / "pieces" / "two-pages" / "score.pdf").pages:
    writer.add_page(p)
writer.encrypt(user_password="secret", owner_password="owner", algorithm="RC4-128")
with open(HERE / "locked.pdf", "wb") as f:
    writer.write(f)

# The first 2 kB of a real PDF: the header is right, the rest is missing.
(HERE / "broken.pdf").write_bytes((ROOT / "corpus" / "pieces" / "two-pages" / "score.pdf").read_bytes()[:2048])
