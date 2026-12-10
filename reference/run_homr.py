"""homr's own answer for one test piece: its pages, read in order as one piece, as homr-web reads them.

Segmentation runs the fp16 model and the transformer the fp32 models, all on the CPU, as homr-web does in the
browser, so that the comparison leaves out differences from model precision. No title detection, debug or cache.
The models are the ones prepared for Hugging Face (scripts/prepareModels.ts), copied in place, so homr downloads
nothing.

Usage: python reference/run_homr.py <models folder> <pages folder> <out.musicxml>
"""

import shutil
import sys
import tempfile
from pathlib import Path

import homr.main as main
import homr.segmentation.inference_segnet as inference_segnet
from homr import number_recognition, staff_relations
from homr.music_xml_generator import XmlGeneratorArguments
from homr.segmentation.config import segnet_path_onnx_fp16
from homr.transformer.configs import default_config


def place_models(models: Path) -> None:
    paths = [
        segnet_path_onnx_fp16,
        default_config.filepaths.encoder_path,
        default_config.filepaths.decoder_path,
        staff_relations.model_path,
        staff_relations.horizontal_model_path,
        number_recognition.model_path,
    ]
    # Always replaced, so that an older model left in homr's folder is never used.
    for path in map(Path, paths):
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(models / path.name, path)


def read(pages: Path, out: Path) -> None:
    # No GPU, so segmentation takes homr's CPU path for its fp16 model.
    for module in (main, inference_segnet):
        for name in ("cuda_available", "rocm_available", "coreml_available"):
            if hasattr(module, name):
                setattr(module, name, lambda: False)
    config = main.ProcessingConfig(
        enable_debug=False,
        enable_cache=False,
        write_staff_positions=False,
        read_staff_positions=False,
        selected_staff=-1,
        transformer_use_gpu=False,
        segnet_use_gpu=True,
        coreml_encoder=False,
        title_detection=False,
    )
    files = sorted(p for p in pages.iterdir() if p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp"))
    # homr writes next to its input, so it reads copies.
    with tempfile.TemporaryDirectory() as work:
        copies = []
        for page in files:
            copy = Path(work) / page.name
            shutil.copy(page, copy)
            copies.append(str(copy))
        main.run_homr(copies, config, XmlGeneratorArguments())
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(Path(copies[0]).with_suffix(".musicxml"), out)


if __name__ == "__main__":
    place_models(Path(sys.argv[1]))
    read(Path(sys.argv[2]), Path(sys.argv[3]))
