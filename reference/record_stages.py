"""Records what homr gives and returns at each step of reading a piece, so that each step of the port can be checked
against it on its own.

It wraps the functions homr's main module calls, by name, and runs homr as reference/run_homr.py does. For every
page it writes, into <out>/<page>/, one <stage>.json per step, with arrays in <stage>.npz:

  prepare       autocrop (image and top left), resize, CLAHE
  segmentation  the five masks from the segmentation model
  filtered      the masks after filter_predictions and make_lines_stronger
  symbols       predict_symbols, then break_wide_fragments
  staffs        noteheads with stems, bar line boxes, staffs and notes, from detect_single_staffs
  groups        the staff relation model's pairs and probabilities, and the grouped systems
  repaired      repair_systems
  staffImages   for each staff: the image for the transformer, the staff in its coordinates, the tokens before and
                after read_numbers, and the symbols parse_staffs returned
  pageXml       the arguments of generate_xml, and the page's MusicXML

and into <out>/pieceXml.json the MusicXML of the whole piece.

Usage: python reference/record_stages.py <models folder> <pages folder> <out folder>
"""

import enum
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np

import homr.main as main
import homr.staff_parsing as staff_parsing
import homr.staff_relations as staff_relations
from homr.transformer.staff2score import Staff2Score

sys.path.insert(0, str(Path(__file__).parent))
import run_homr  # noqa: E402

OUT = Path(sys.argv[3])
state = {"page": 0, "stages": {}, "recorders": {}}


class Recorder:
    """Turns homr's values into JSON, with NumPy arrays set aside for an .npz file."""

    def __init__(self) -> None:
        self.arrays: dict[str, np.ndarray] = {}

    def plain(self, value, seen=None):  # noqa: ANN001, ANN201, PLR0911
        seen = seen if seen is not None else set()
        if isinstance(value, np.ndarray):
            name = f"a{len(self.arrays)}"
            self.arrays[name] = value.copy()
            return {"array": name}
        if isinstance(value, np.generic):
            return self.plain(value.item(), seen)
        if isinstance(value, float):
            return value if math.isfinite(value) else str(value)
        if value is None or isinstance(value, (bool, int, str)):
            return value
        if isinstance(value, enum.Enum):
            return {"enum": f"{type(value).__name__}.{value.name}"}
        if isinstance(value, (list, tuple)):
            return [self.plain(v, seen) for v in value]
        if isinstance(value, dict):
            return {str(k): self.plain(v, seen) for k, v in value.items()}
        if isinstance(value, ET.Element):
            return {"xml": ET.tostring(value, encoding="unicode")}
        if callable(value):
            return {"function": getattr(value, "__name__", "function")}
        if id(value) in seen:
            return {"seen": type(value).__name__}
        fields = getattr(value, "__dict__", None)
        if fields is None and hasattr(value, "__slots__"):
            fields = {name: getattr(value, name) for name in value.__slots__ if hasattr(value, name)}
        if fields is None:
            return {"repr": repr(value)}
        inner = seen | {id(value)}
        return {"class": type(value).__name__, **{k: self.plain(v, inner) for k, v in fields.items()}}


def record(stage: str, **values) -> None:  # noqa: ANN003
    """
    Adds values to the current page's stage, copied as they are now: homr changes some objects after a step
    returns. A value recorded twice becomes a list, in call order.
    """
    stages = state["stages"].setdefault(stage, {})
    recorder = state["recorders"].setdefault(stage, Recorder())
    for name, value in values.items():
        value = recorder.plain(value)
        if name in stages:
            if not isinstance(stages[name], list) or not stages.get(f"_{name}_list"):
                stages[name] = [stages[name]]
                stages[f"_{name}_list"] = True
            stages[name].append(value)
        else:
            stages[name] = value


def flush_page() -> None:
    folder = OUT / str(state["page"])
    folder.mkdir(parents=True, exist_ok=True)
    for stage, values in state["stages"].items():
        recorder = state["recorders"][stage]
        data = {k: v for k, v in values.items() if not k.startswith("_")}
        (folder / f"{stage}.json").write_text(json.dumps(data))
        if recorder.arrays:
            np.savez_compressed(folder / f"{stage}.npz", **recorder.arrays)
    state["stages"] = {}
    state["recorders"] = {}


def wrap(module, name: str, after) -> None:  # noqa: ANN001
    original = getattr(module, name)

    def wrapped(*args, **kwargs):  # noqa: ANN002, ANN003, ANN202
        result = original(*args, **kwargs)
        after(result, *args, **kwargs)
        return result

    setattr(module, name, wrapped)


def install() -> None:
    process_image = main.process_image

    def per_page(*args, **kwargs):  # noqa: ANN002, ANN003, ANN202
        state["page"] += 1
        try:
            return process_image(*args, **kwargs)
        finally:
            flush_page()

    main.process_image = per_page

    wrap(main, "autocrop_with_offset", lambda r, image: record("prepare", input=image, autocrop=r[0], topLeft=r[1]))
    wrap(main, "resize_image", lambda r, image: record("prepare", resized=r))
    wrap(main.color_adjust, "apply_clahe", lambda r, image: record("prepare", clahe=r))
    wrap(main, "extract", lambda r, *a, **k: record("segmentation", result=r))
    wrap(main, "load_and_preprocess_predictions", lambda r, *a, **k: record("filtered", predictions=r[0]))
    wrap(main, "predict_symbols", lambda r, *a, **k: record("symbols", predicted=r))
    wrap(main, "break_wide_fragments", lambda r, *a, **k: record("symbols", staffFragments=r))
    wrap(main, "combine_noteheads_with_stems", lambda r, *a, **k: record("staffs", noteheadsWithStems=r))
    wrap(main, "detect_bar_lines", lambda r, *a, **k: record("staffs", barLineBoxes=r))
    wrap(main, "detect_single_staffs", lambda r, *a, **k: record("staffs", staffs=r.staffs, notes=r.notes))
    wrap(staff_relations, "join_pieces_with_model", lambda r, *a, **k: record("groups", joined=r))
    wrap(staff_relations, "page_inputs", lambda r, *a, **k: record("groups", pairs=r[0], crops=r[1]))
    wrap(main, "group_staffs", lambda r, *a, **k: record("groups", multiStaffs=r))
    wrap(main, "repair_systems", lambda r, *a, **k: record("repaired", multiStaffs=r))
    wrap(staff_parsing, "prepare_staff_image",
         lambda r, *a, **k: record("staffImages", image=r[0], staff=r[1]))
    wrap(staff_parsing, "parse_staff_tromr", lambda r, *a, **k: record("staffImages", tokens=r))
    wrap(staff_parsing, "read_numbers", lambda r, *a, **k: record("staffImages", withNumbers=r))
    wrap(main, "parse_staffs", lambda r, *a, **k: record("staffImages", parsed=r))

    predict = staff_relations.StaffRelationModel.predict

    def predict_recorded(self, crops, feats=None):  # noqa: ANN001, ANN202
        result = predict(self, crops, feats)
        record("groups", probabilities=result)
        return result

    staff_relations.StaffRelationModel.predict = predict_recorded

    staff_predict = Staff2Score.predict

    def staff_predict_recorded(self, image):  # noqa: ANN001, ANN202
        result = staff_predict(self, image)
        record("staffImages", encoderInput=image, decoded=result)
        return result

    Staff2Score.predict = staff_predict_recorded

    def after_xml(r, args, staffs, title, inherited=None):  # noqa: ANN001, ANN202
        record("pageXml", staffs=staffs, title=title, inheritedTimes=inherited, xml=r)

    wrap(main, "generate_xml", after_xml)

    def after_concat(r, paths, *a, **k):  # noqa: ANN001, ANN202
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / "pieceXml.json").write_text(json.dumps({"xml": ET.tostring(r[0], encoding="unicode")}))

    wrap(main, "process_concat", after_concat)


if __name__ == "__main__":
    run_homr.place_models(Path(sys.argv[1]))
    install()
    run_homr.read(Path(sys.argv[2]), OUT / "piece.musicxml")
