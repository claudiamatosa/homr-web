"""Writes homr's vocabularies, which homr builds in code, as JSON for homr-web: src/homr/transformer/vocabulary.json.

Usage: python reference/export_vocabulary.py
"""

import json
from pathlib import Path

from homr.transformer.vocabulary import Vocabulary

vocabulary = Vocabulary()
names = ["rhythm", "pitch", "lift", "articulation", "slur", "position"]
out = Path(__file__).parent.parent / "src" / "homr" / "transformer" / "vocabulary.json"
out.write_text(json.dumps({name: getattr(vocabulary, name) for name in names}, indent=0) + "\n")
print({name: len(getattr(vocabulary, name)) for name in names})
