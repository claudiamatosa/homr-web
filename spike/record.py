"""Runs homr once and records each model's first-call inputs and outputs, plus calls and time per model."""

import json
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from onnxruntime.capi.onnxruntime_inference_collection import IOBinding

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
stats = {}

make_binding = ort.InferenceSession.io_binding
def io_binding(self):
    b = make_binding(self)
    b._model = Path(self._model_path).stem.split("-")[0]
    b._feeds = {}
    return b
ort.InferenceSession.io_binding = io_binding

cpu = IOBinding.bind_cpu_input
def bind_cpu_input(self, name, value):
    self._feeds[name] = np.array(value)
    return cpu(self, name, value)
IOBinding.bind_cpu_input = bind_cpu_input

ortv = IOBinding.bind_ortvalue_input
def bind_ortvalue_input(self, name, value):
    self._feeds[name] = value.numpy()
    return ortv(self, name, value)
IOBinding.bind_ortvalue_input = bind_ortvalue_input

run = ort.InferenceSession.run_with_iobinding
def run_with_iobinding(self, iobinding, run_options=None):
    start = time.perf_counter()
    result = run(self, iobinding, run_options)
    s = stats.setdefault(iobinding._model, {"path": self._model_path, "calls": 0, "seconds": 0.0})
    s["calls"] += 1
    s["seconds"] += time.perf_counter() - start
    if s["calls"] in (1, 2):  # the decoder's second step uses the cache, so keep both
        name = f"{iobinding._model}.{s['calls']}"
        outputs = [o.numpy() for o in iobinding.get_outputs()]
        names = [o.name for o in self.get_outputs()]
        record = {"inputs": {}, "outputs": {}}
        for kind, items in (("inputs", iobinding._feeds.items()), ("outputs", zip(names, outputs))):
            for key, value in items:
                value = np.ascontiguousarray(value)
                file = f"{name}.{kind}.{key}.bin"
                value.tofile(OUT / file)
                record[kind][key] = {"file": file, "dtype": str(value.dtype), "shape": list(value.shape)}
        (OUT / f"{name}.json").write_text(json.dumps(record, indent=1))
    return result
ort.InferenceSession.run_with_iobinding = run_with_iobinding

sys.argv = ["homr", "--no-title", sys.argv[2]]
from homr.main import main  # noqa: E402

start = time.perf_counter()
main()
stats["total"] = time.perf_counter() - start
(OUT / "stats.json").write_text(json.dumps(stats, indent=1))
print(json.dumps(stats, indent=1))
