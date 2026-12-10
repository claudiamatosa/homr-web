/** Rebuilds the inputs of a step from homr's recordings of the steps before it. */
import { InputPredictions } from '../src/homr/model.ts';
import type { NdArray } from '../src/homr/ndarray.ts';
import { imageOf } from './images.ts';
import { loadRecording } from './recordings.ts';

/** The predictions homr's get_predictions made: the page, its CLAHE image and the five masks. */
export function recordedPredictions(piece: string, variant: string, page: number): InputPredictions {
  const prepare = loadRecording(piece, variant, page, 'prepare') as Record<string, NdArray>;
  const { result } = loadRecording(piece, variant, page, 'segmentation') as { result: Record<string, NdArray> };
  return new InputPredictions(
    imageOf(prepare.resized),
    imageOf(prepare.clahe),
    imageOf(result.notehead),
    imageOf(result.symbols),
    imageOf(result.staff),
    imageOf(result.clefs_keys),
    imageOf(result.stems_rests),
  );
}

/** The predictions after homr's filter_predictions and make_lines_stronger. */
export function recordedFiltered(piece: string, variant: string, page: number): InputPredictions {
  const { predictions } = loadRecording(piece, variant, page, 'filtered') as { predictions: Record<string, NdArray> };
  return new InputPredictions(
    imageOf(predictions.original),
    imageOf(predictions.preprocessed),
    imageOf(predictions.notehead),
    imageOf(predictions.symbols),
    imageOf(predictions.staff),
    imageOf(predictions.clefs_keys),
    imageOf(predictions.stems_rest),
  );
}
