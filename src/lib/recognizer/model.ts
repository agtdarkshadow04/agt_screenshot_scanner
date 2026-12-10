// The character classifier (docs/PLAN.md §5, step 5): a small fully connected network in plain TypeScript. Inputs
// are a character's features (`segment.ts`), two hidden layers with ReLU, a softmax over the character set. The
// weights are trained on the corpus by `tools/train/` and served as their own files (`public/recognizer/`), like the
// glyph templates: they are fetched at run time and never bundled.
import { FEATURES, GLYPH_SIZE } from './segment';

/**
 * The class of a segmented character that is two touching ones: trained on the pairs split for labelling, so such
 * a character scores low as any one character and the decoder reads its halves. It is never read as text.
 */
export const PAIR = '¦';

/** `public/recognizer/model.json`: what the weights in `model.bin` are. */
export interface ModelManifest {
  version: 1;
  /** The side of the character picture and the number of inputs, which must match `segment.ts`. */
  glyphSize: number;
  inputs: number;
  /** Units per layer after the inputs; the last is the character set's length. */
  layers: number[];
  /** The classes, one character each, in output order. */
  charset: string;
  /** SHA-256 of `model.bin` (hex), checked by the tests. */
  sha256: string;
  licence: string;
}

interface Layer {
  inputs: number;
  outputs: number;
  /** `outputs × inputs`, row by row. */
  weights: Float32Array;
  biases: Float32Array;
}

export interface Recognizer {
  charset: string;
  layers: Layer[];
}

/** Float32 values (little-endian) the manifest's layers need, weights then biases per layer. */
export function modelSize(inputs: number, layers: number[]): number {
  let n = 0;
  let from = inputs;
  for (const units of layers) {
    n += units * from + units;
    from = units;
  }
  return n;
}

/** The recognizer from its manifest and weights; throws when they do not fit each other or this code. */
export function parseRecognizer(manifest: unknown, weights: ArrayBuffer | Uint8Array): Recognizer {
  const m = manifest as Partial<ModelManifest> | null;
  if (!m || m.version !== 1) throw new Error('Not a version 1 recognizer manifest.');
  if (m.glyphSize !== GLYPH_SIZE || m.inputs !== FEATURES) throw new Error('The model was not trained for these features.');
  if (!Array.isArray(m.layers) || !m.layers.length || m.layers.some((n) => !Number.isInteger(n) || n <= 0)) {
    throw new Error('The model has no valid layers.');
  }
  const charset = m.charset;
  const chars = typeof charset === 'string' ? [...charset] : [];
  if (typeof charset !== 'string' || chars.length !== m.layers[m.layers.length - 1] || new Set(chars).size !== chars.length) {
    throw new Error('The character set does not match the output layer.');
  }
  const bytes = weights instanceof Uint8Array ? weights : new Uint8Array(weights);
  const count = modelSize(m.inputs, m.layers);
  if (bytes.byteLength !== count * 4) throw new Error('The weights have the wrong size.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values = new Float32Array(count);
  for (let i = 0; i < count; i += 1) values[i] = view.getFloat32(i * 4, true);
  const layers: Layer[] = [];
  let from = m.inputs;
  let at = 0;
  for (const units of m.layers) {
    const weightsOf = values.subarray(at, at + units * from);
    at += units * from;
    const biases = values.subarray(at, at + units);
    at += units;
    layers.push({ inputs: from, outputs: units, weights: weightsOf, biases });
    from = units;
  }
  return { charset, layers };
}

/** The network's outputs before the softmax. */
export function logits(recognizer: Recognizer, input: Float32Array): Float32Array {
  let x = input;
  recognizer.layers.forEach((layer, l) => {
    const y = new Float32Array(layer.outputs);
    for (let o = 0; o < layer.outputs; o += 1) {
      let sum = layer.biases[o];
      const row = o * layer.inputs;
      for (let i = 0; i < layer.inputs; i += 1) sum += layer.weights[row + i] * x[i];
      y[o] = l < recognizer.layers.length - 1 && sum < 0 ? 0 : sum;
    }
    x = y;
  });
  return x;
}

/** Softmax in place. */
export function softmax(values: Float32Array): Float32Array {
  let max = -Infinity;
  for (const v of values) if (v > max) max = v;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    values[i] = Math.exp(values[i] - max);
    sum += values[i];
  }
  for (let i = 0; i < values.length; i += 1) values[i] /= sum;
  return values;
}

/** The probability of each character of the set for one character picture. */
export function classify(recognizer: Recognizer, features: Float32Array): Float32Array {
  return softmax(logits(recognizer, features));
}
