// Ported from homr (https://github.com/liebharc/homr), homr/transformer/encoder_inference.py, AGPL-3.0 with homr's
// exception. The fp32 encoder: a staff image in, the context for the decoder out.
import type { Session, Tensor } from '../onnx.ts';

export class Encoder {
  constructor(private session: Session) {}

  async generate(x: Float32Array, dims: number[]): Promise<Tensor> {
    const { output } = await this.session.run({ input: { data: x, dims, type: 'float32' } });
    return output;
  }
}
