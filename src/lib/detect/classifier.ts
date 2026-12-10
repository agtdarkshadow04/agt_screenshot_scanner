// The screen type classifier (docs/PLAN.md §5, step 2): a linear softmax model over the thumbnail features, trained
// on the corpus by tools/detect/train.ts. It only orders the candidates; the landmarks decide (detect.ts).
import { SCREEN_TYPES, type ScreenType } from '../screenTypes';
import model from './classifierModel.json';
import { FEATURES } from './thumbnail';

export interface ClassifierModel {
  version: 1;
  /** The corpus commit it was trained on. */
  corpusCommit: string;
  features: number;
  types: ScreenType[];
  /** Float32 little-endian, `types.length` rows of `features` weights, base64. */
  weights: string;
  bias: number[];
}

function decodeFloats(base64: string, length: number): Float32Array {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  if (bytes.length !== length * 4) throw new Error('The classifier weights do not match their size.');
  return Float32Array.from({ length }, (_, i) => view.getFloat32(i * 4, true));
}

/** Checks a model and unpacks its weights. */
export function loadClassifier(m: ClassifierModel): { types: ScreenType[]; weights: Float32Array; bias: Float64Array } {
  if (m.version !== 1 || m.features !== FEATURES.length || m.bias.length !== m.types.length) {
    throw new Error('Unsupported classifier model.');
  }
  for (const t of m.types) if (!SCREEN_TYPES.includes(t)) throw new Error(`Unknown screen type ${t} in the classifier.`);
  return { types: m.types, weights: decodeFloats(m.weights, m.types.length * m.features), bias: Float64Array.from(m.bias) };
}

let loaded: ReturnType<typeof loadClassifier> | null = null;

/** The probability of each screen type, most likely first. */
export function classify(features: Float32Array): { screenType: ScreenType; probability: number }[] {
  loaded ??= loadClassifier(model as ClassifierModel);
  const { types, weights, bias } = loaded;
  const d = features.length;
  const scores = types.map((_, k) => {
    let s = bias[k];
    for (let i = 0; i < d; i += 1) s += weights[k * d + i] * features[i];
    return s;
  });
  const max = Math.max(...scores);
  const exp = scores.map((s) => Math.exp(s - max));
  const total = exp.reduce((a, b) => a + b, 0);
  return types
    .map((screenType, k) => ({ screenType, probability: exp[k] / total }))
    .sort((a, b) => b.probability - a.probability);
}
