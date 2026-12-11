"""Records homr joining two pieces of one staff, which no test page needs: the first staff of a page is cut in two
with a gap, and homr's join_pieces_with_model joins them again with the staff pieces model.

Writes .tmp/recordings/_pieces/<piece>/<variant>/<page>/pieces.json and .npz: the pieces, the crops and features of
the horizontal pairs, the model's probabilities and the joined staffs.

Usage: python reference/record_pieces.py <models folder> <piece> <variant> <page>
"""

import json
import sys
from pathlib import Path

import numpy as np

import homr.main as main
import homr.staff_relations as staff_relations
from homr.model import Staff

sys.path.insert(0, str(Path(__file__).parent))
import run_homr  # noqa: E402
from record_stages import Recorder  # noqa: E402

ROOT = Path(__file__).parent.parent


def main_() -> None:
    models, piece, variant, page = Path(sys.argv[1]), sys.argv[2], sys.argv[3], int(sys.argv[4])
    run_homr.place_models(models)
    for module in (main, main.inference_segnet if hasattr(main, "inference_segnet") else main):
        for name in ("cuda_available", "rocm_available", "coreml_available"):
            if hasattr(module, name):
                setattr(module, name, lambda: False)
    image = sorted((ROOT / "corpus" / "pages" / piece / variant).iterdir())[page - 1]
    config = main.ProcessingConfig(False, False, False, False, -1, False, False, False, False)
    single = main.detect_single_staffs(str(image), config)
    staffs = single.staffs
    first = staffs[0]
    cut = len(first.grid) // 2
    left = Staff(first.grid[: cut - 3])
    right = Staff(first.grid[cut + 3 :])
    pieces = [left, right, *staffs[1:]]
    pairs = staff_relations.horizontal_pairs(pieces)
    unit = float(np.median([s.average_unit_size for s in pieces]))
    page_channels, scale = staff_relations.page_channels(single.predictions, unit)
    crops, features = staff_relations.horizontal_inputs(page_channels, scale, pieces, pairs)
    probabilities = staff_relations.get_model(staff_relations.horizontal_model_path).predict(crops, features)
    joined = staff_relations.join_staff_pieces(pieces, pairs, probabilities)
    recorder = Recorder()
    data = recorder.plain(
        {
            "pieces": pieces,
            "pairs": pairs,
            "crops": crops,
            "features": features,
            "probabilities": probabilities,
            "joined": joined,
        }
    )
    out = ROOT / ".tmp" / "recordings" / "_pieces" / piece / variant / str(page)
    out.mkdir(parents=True, exist_ok=True)
    (out / "pieces.json").write_text(json.dumps(data))
    np.savez_compressed(out / "pieces.npz", **recorder.arrays)
    print(len(pairs), "pairs,", len(joined), "staffs joined from", len(pieces))


if __name__ == "__main__":
    main_()
