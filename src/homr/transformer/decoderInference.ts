// Ported from homr (https://github.com/liebharc/homr), homr/transformer/decoder_inference.py, AGPL-3.0 with homr's
// exception. Greedy decoding: at each step the highest score of each branch, until the end token.
import { free, type Session, type Tensor } from '../onnx.ts';
import { DECODER_DEPTH, DECODER_DIM, DECODER_HEADS, EOS_TOKEN, MAX_SEQ_LEN } from './configs.ts';
import { type Branch, EncodedSymbol, INVERSE } from './vocabulary.ts';

const OUTPUTS: [string, Branch][] = [
  ['out_rhythms', 'rhythm'],
  ['out_pitchs', 'pitch'],
  ['out_lifts', 'lift'],
  ['out_positions', 'position'],
  ['out_articulations', 'articulation'],
  ['out_slurs', 'slur'],
];
/** homr's detokenize leaves these out, but its vocabularies name them BOS, EOS and PAD, so it leaves out nothing. */
const SPECIAL = new Set(['[BOS]', '[EOS]', '[PAD]']);

/** np.argmax of the last position: the first highest. */
function argmaxLast(tensor: Tensor): number {
  const size = tensor.dims[tensor.dims.length - 1];
  const data = tensor.data as Float32Array;
  const from = data.length - size;
  let best = 0;
  for (let i = 1; i < size; i++) if (data[from + i] > data[from + best]) best = i;
  return best;
}

/** homr's detokenize of one token: the special tokens give nothing. */
function detokenize(index: number, branch: Branch): string | undefined {
  const token = INVERSE[branch].get(index);
  if (token === undefined) throw new Error(`Unknown ${branch} token ${index}`);
  return SPECIAL.has(token) ? undefined : token;
}

const token = (value: number): Tensor => ({ data: BigInt64Array.from([BigInt(value)]), dims: [1, 1], type: 'int64' });

export class ScoreDecoder {
  constructor(private session: Session) {}

  async generate(startToken: number, nonoteToken: number, context: Tensor): Promise<EncodedSymbol[]> {
    const headDim = DECODER_DIM / DECODER_HEADS;
    let cache: Tensor[] = Array.from({ length: DECODER_DEPTH * 4 }, () => ({
      data: new Float32Array(0),
      dims: [1, DECODER_HEADS, 0, headDim],
      type: 'float32' as const,
    }));
    // After the first step only the first context column goes in, as homr's [:, :1].
    const reduced: Tensor = {
      data: (context.data as Float32Array).slice(0, context.dims[2]),
      dims: [context.dims[0], 1, context.dims[2]],
      type: 'float32',
    };
    const last = {
      rhythm: startToken,
      pitch: nonoteToken,
      lift: nonoteToken,
      articulation: nonoteToken,
      slur: nonoteToken,
    };
    const symbols: EncodedSymbol[] = [];
    for (let step = 0; step < MAX_SEQ_LEN; step++) {
      const feeds: Record<string, Tensor> = {
        rhythms: token(last.rhythm),
        pitchs: token(last.pitch),
        lifts: token(last.lift),
        articulations: token(last.articulation),
        slurs: token(last.slur),
        context: step === 0 ? context : reduced,
        cache_len: { data: BigInt64Array.from([BigInt(step)]), dims: [1], type: 'int64' },
      };
      cache.forEach((value, i) => {
        feeds[`cache_in${i}`] = value;
      });
      let outputs: Record<string, Tensor>;
      try {
        outputs = await this.session.run(feeds);
      } finally {
        // About 42 MB a step, for each symbol.
        cache.forEach(free);
      }
      cache = cache.map((_, i) => outputs[`cache_out${i}`]);
      const samples = Object.fromEntries(
        OUTPUTS.map(([name, branch]) => [branch, argmaxLast(outputs[name])]),
      ) as Record<Branch, number>;
      if (samples.rhythm === EOS_TOKEN) break;
      const word = (branch: Branch) => {
        const value = detokenize(samples[branch], branch);
        // homr takes the first detokenized token, which fails if it was a special one.
        if (value === undefined) throw new Error(`The model gave a special token for ${branch}`);
        return value;
      };
      const attention = outputs.attention;
      symbols.push(
        new EncodedSymbol(
          word('rhythm'),
          word('pitch'),
          word('lift'),
          word('articulation'),
          word('slur'),
          word('position'),
          {
            shape: [...attention.dims],
            dtype: 'float32',
            data: (attention.data as Float32Array).slice(),
          },
        ),
      );
      last.rhythm = samples.rhythm;
      last.pitch = samples.pitch;
      last.lift = samples.lift;
      last.articulation = samples.articulation;
      last.slur = samples.slur;
    }
    cache.forEach(free);
    return symbols;
  }
}
