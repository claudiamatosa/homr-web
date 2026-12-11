// Ported from homr (https://github.com/liebharc/homr), homr/transformer/staff2score.py, AGPL-3.0 with homr's
// exception. Reads one staff image with the transformer.
import type { Image } from '../image.ts';
import type { Session } from '../onnx.ts';
import { BOS_TOKEN, NONOTE_TOKEN } from './configs.ts';
import { ScoreDecoder } from './decoderInference.ts';
import { Encoder } from './encoderInference.ts';
import type { EncodedSymbol } from './vocabulary.ts';

const MEAN = 0.7931;
const STD = 0.1738;

/** The image in [0, 1], normalised, as homr's ConvertToArray: in double precision, then float32. */
export function transform(image: Image): Float32Array {
  return Float32Array.from(image.data, (v) => (v / 255 - MEAN) / STD);
}

export class Staff2Score {
  private encoder: Encoder;
  private decoder: ScoreDecoder;

  constructor(encoder: Session, decoder: Session) {
    this.encoder = new Encoder(encoder);
    this.decoder = new ScoreDecoder(decoder);
  }

  async predict(image: Image): Promise<EncodedSymbol[]> {
    const context = await this.encoder.generate(transform(image), [1, 1, image.height, image.width]);
    return this.decoder.generate(BOS_TOKEN, NONOTE_TOKEN, context);
  }
}
