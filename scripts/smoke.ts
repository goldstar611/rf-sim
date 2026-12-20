import { evaluate } from '../src/engine/evaluate';
import { fftInPlace } from '../src/engine/fft';
import { gaussPair, mulberry32 } from '../src/engine/random';
import { defaultParams, getBlock, registerBlock } from '../src/engine/registry';
import '../src/engine/blocks';
import { isSignal, isSpectrogram, isSpectrum, signalSampleCount } from '../src/engine/types';
import { samplesPerSymbol, symbolStream } from '../src/engine/digital';
import { normalizedWindowSamples } from '../src/engine/windows';
import type { BlockDef, EngineEdge, EngineNode, EngineContext, ParamValue, Signal } from '../src/engine/types';
import './storage-mock';
import { createHistory, HISTORY_LIMIT, pushHistory, redoHistory, undoHistory } from '../src/state/history';
import { maxIdCounter, parseDoc, writeDoc } from '../src/state/persistence';
import { useRFStore } from '../src/state/store';
import type { PersistedDoc } from '../src/state/persistence';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    console.log(`  ok  ${name}`);
  } else {
    failures++;
    console.error(`FAIL  ${name} ${detail}`);
  }
}

const ctx = { sampleRate: 100000, duration: 0.02 };

const doubleRate: BlockDef = {
  type: 'doubleRate',
  label: 'Double Rate',
  category: 'utility',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process: (_inputs, _params, c: EngineContext) => {
    const n = Math.round(c.sampleRate * c.duration);
    const samples = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) samples[i * 2] = i / Math.max(1, n - 1);
    return { signal: { samples, sampleRate: c.sampleRate * 2, duration: c.duration } };
  },
};
registerBlock(doubleRate);

const halfRate: BlockDef = {
  type: 'halfRate',
  label: 'Half Rate',
  category: 'utility',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process: (_inputs, _params, c: EngineContext) => {
    const rate = c.sampleRate / 2;
    const n = Math.round(rate * c.duration);
    const samples = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) samples[i * 2] = i / Math.max(1, n - 1);
    return { signal: { samples, sampleRate: rate, duration: n / rate } };
  },
};
registerBlock(halfRate);

const markA: BlockDef = {
  type: 'markA',
  label: 'Mark A',
  category: 'utility',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process: (_inputs, _params, c: EngineContext) => ({
    signal: { samples: new Float32Array([11, 0]), sampleRate: c.sampleRate, duration: 1 / c.sampleRate },
  }),
};
registerBlock(markA);

const markB: BlockDef = {
  type: 'markB',
  label: 'Mark B',
  category: 'utility',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process: (_inputs, _params, c: EngineContext) => ({
    signal: { samples: new Float32Array([22, 0]), sampleRate: c.sampleRate, duration: 1 / c.sampleRate },
  }),
};
registerBlock(markB);

const srcAt: BlockDef = {
  type: 'srcAt',
  label: 'Fixed Rate Source',
  category: 'utility',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process: (_inputs, params, _c: EngineContext) => {
    const rate = Number(params.rate);
    const samples = new Float32Array(8);
    for (let i = 0; i < 4; i++) samples[i * 2] = 1;
    return {
      signal: {
        samples,
        sampleRate: rate,
        duration: 4 / rate,
      },
    };
  },
};
registerBlock(srcAt);

const bin: BlockDef = {
  type: 'bin',
  label: 'Test Bin',
  category: 'utility',
  inputs: [
    { key: 'a', label: 'a', domain: 'time' },
    { key: 'b', label: 'b', domain: 'time' },
  ],
  outputs: [{ key: 'out', label: 'out', domain: 'time' }],
  params: [],
  process: (blockInputs) => {
    const a = blockInputs.a;
    const b = blockInputs.b;
    if (!a || !b || isSpectrum(a) || isSpectrum(b)) return {};
    const n = Math.min(a.samples.length, b.samples.length);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = a.samples[i] + b.samples[i];
    return { out: { samples: out, sampleRate: a.sampleRate, duration: (n >> 1) / a.sampleRate } };
  },
};
registerBlock(bin);

const tri: BlockDef = {
  type: 'tri',
  label: 'Test Tri',
  category: 'utility',
  inputs: [
    { key: 'x', label: 'x', domain: 'time' },
    { key: 'y', label: 'y', domain: 'time' },
    { key: 'z', label: 'z', domain: 'time' },
  ],
  outputs: [{ key: 'out', label: 'out', domain: 'time' }],
  params: [],
  process: () => ({}),
};
registerBlock(tri);

const thrower: BlockDef = {
  type: 'thrower',
  label: 'Thrower',
  category: 'utility',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process: () => {
    throw new Error('boom-42');
  },
};
registerBlock(thrower);

const throwerNonError: BlockDef = {
  type: 'throwerNonError',
  label: 'Thrower Non Error',
  category: 'utility',
  inputs: [],
  outputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  params: [],
  process: () => {
    throw 'not-an-error';
  },
};
registerBlock(throwerNonError);

const nodes: EngineNode[] = [
  { id: 'carrier', type: 'sineSource', params: defaultParams('sineSource') },
  {
    id: 'message',
    type: 'sineSource',
    params: { ...defaultParams('sineSource'), frequency: 100 },
  },
  { id: 'am', type: 'amModulator', params: defaultParams('amModulator') },
  { id: 'graph', type: 'timeGraph', params: {} },
];

const edges: EngineEdge[] = [
  { id: 'e1', source: 'carrier', sourceHandle: 'signal', target: 'am', targetHandle: 'carrier' },
  { id: 'e2', source: 'message', sourceHandle: 'signal', target: 'am', targetHandle: 'message' },
  { id: 'e3', source: 'am', sourceHandle: 'signal', target: 'graph', targetHandle: 'signal' },
];

console.log('evaluate():');
const { results, inputs, errors } = evaluate(nodes, edges, ctx);

check('no errors', Object.keys(errors).length === 0, JSON.stringify(errors));
check('graph input receives AM signal', inputs.graph?.signal?.samples.length === 4000);
check('carrier length = 2000 samples', results.carrier?.signal?.samples.length === 4000);
check('message length = 2000 samples', results.message?.signal?.samples.length === 4000);
check('am output present', results.am?.signal?.samples.length === 4000);
check('graph has no outputs', results.graph !== undefined && Object.keys(results.graph).length === 0);

const am = results.am.signal.samples;
let peak = 0;
for (let i = 0; i < am.length; i += 2) peak = Math.max(peak, Math.abs(am[i]));
// mu=0.8, carrier amp=1 -> expected peak ~1.8
check('AM peak ~1.8', Math.abs(peak - 1.8) < 0.02, `got ${peak.toFixed(4)}`);

let maxDev = 0;
for (let i = 0; i < am.length; i += 2) {
  const t = i / 2 / ctx.sampleRate;
  const c = Math.sin(2 * Math.PI * 1000 * t);
  const m = Math.sin(2 * Math.PI * 100 * t);
  const expected = c * (1 + 0.8 * m);
  maxDev = Math.max(maxDev, Math.abs(am[i] - expected));
}
check('AM samples match (1+mu*m)*c', maxDev < 1e-5, `maxDev=${maxDev}`);
let amImagZero = true;
for (let i = 1; i < am.length; i += 2) if (am[i] !== 0) amImagZero = false;
check('AM real-input output has zero imaginary part', amImagZero);

console.log('AM normalization checkbox:');
const normNodes: EngineNode[] = [
  { id: 'carrier', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'message', type: 'sineSource', params: { ...defaultParams('sineSource'), frequency: 100, amplitude: 0.5 } },
  { id: 'am-raw', type: 'amModulator', params: defaultParams('amModulator') },
  { id: 'am-norm', type: 'amModulator', params: { ...defaultParams('amModulator'), peakNormalize: true } },
];
const normEdges: EngineEdge[] = [
  { id: 'n1', source: 'carrier', sourceHandle: 'signal', target: 'am-raw', targetHandle: 'carrier' },
  { id: 'n2', source: 'message', sourceHandle: 'signal', target: 'am-raw', targetHandle: 'message' },
  { id: 'n3', source: 'carrier', sourceHandle: 'signal', target: 'am-norm', targetHandle: 'carrier' },
  { id: 'n4', source: 'message', sourceHandle: 'signal', target: 'am-norm', targetHandle: 'message' },
];
const normEval = evaluate(normNodes, normEdges, ctx);
check('normalization graphs no errors', Object.keys(normEval.errors).length === 0, JSON.stringify(normEval.errors));
const amRaw = normEval.results['am-raw']?.signal?.samples;
const amNorm = normEval.results['am-norm']?.signal?.samples;
let normDev = 0;
if (amRaw) {
  for (let i = 0; i < amRaw.length; i += 2) {
    const t = i / 2 / ctx.sampleRate;
    const c = Math.sin(2 * Math.PI * 1000 * t);
    const m = Math.sin(2 * Math.PI * 100 * t);
    normDev = Math.max(normDev, Math.abs(amRaw[i] - c * (1 + 0.8 * 0.5 * m)));
  }
}
check('checkbox off: message amp scales depth', normDev < 1e-5, `maxDev=${normDev}`);
let rawPeak = 0;
let normPeak = 0;
for (let i = 0; i < (amRaw?.length ?? 0); i += 2) {
  rawPeak = Math.max(rawPeak, Math.abs(amRaw![i]));
  normPeak = Math.max(normPeak, Math.abs(amNorm![i]));
}
check('checkbox off: peak ~1.4 (half-depth)', Math.abs(rawPeak - 1.4) < 0.02, `got ${rawPeak.toFixed(4)}`);
check('checkbox on: peak ~1.8 (amplitude is no-op)', Math.abs(normPeak - 1.8) < 0.02, `got ${normPeak.toFixed(4)}`);

console.log('AM suppressed carrier (DSB-SC):');
const dsbNodes: EngineNode[] = [
  { id: 'carrier', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'message', type: 'sineSource', params: { ...defaultParams('sineSource'), frequency: 100, amplitude: 0.5 } },
  { id: 'am-dsb', type: 'amModulator', params: { ...defaultParams('amModulator'), suppressedCarrier: true } },
  { id: 'am-dsb-norm', type: 'amModulator', params: { ...defaultParams('amModulator'), suppressedCarrier: true, peakNormalize: true } },
];
const dsbEdges: EngineEdge[] = [
  { id: 'd1', source: 'carrier', sourceHandle: 'signal', target: 'am-dsb', targetHandle: 'carrier' },
  { id: 'd2', source: 'message', sourceHandle: 'signal', target: 'am-dsb', targetHandle: 'message' },
  { id: 'd3', source: 'carrier', sourceHandle: 'signal', target: 'am-dsb-norm', targetHandle: 'carrier' },
  { id: 'd4', source: 'message', sourceHandle: 'signal', target: 'am-dsb-norm', targetHandle: 'message' },
];
const dsbEval = evaluate(dsbNodes, dsbEdges, ctx);
check('DSB-SC graphs no errors', Object.keys(dsbEval.errors).length === 0, JSON.stringify(dsbEval.errors));
const dsb = dsbEval.results['am-dsb']?.signal?.samples;
let dsbDev = 0;
if (dsb) {
  for (let i = 0; i < dsb.length; i += 2) {
    const t = i / 2 / ctx.sampleRate;
    dsbDev = Math.max(dsbDev, Math.abs(dsb[i] - Math.sin(2 * Math.PI * 1000 * t) * (0.8 * 0.5 * Math.sin(2 * Math.PI * 100 * t))));
  }
}
check('DSB-SC samples match mu*m*c (no 1+ term)', dsbDev < 1e-5, `maxDev=${dsbDev}`);
const dsbNorm = dsbEval.results['am-dsb-norm']?.signal?.samples;
let dsbNormDev = 0;
if (dsbNorm) {
  for (let i = 0; i < dsbNorm.length; i += 2) {
    const t = i / 2 / ctx.sampleRate;
    dsbNormDev = Math.max(dsbNormDev, Math.abs(dsbNorm[i] - Math.sin(2 * Math.PI * 1000 * t) * (0.8 * Math.sin(2 * Math.PI * 100 * t))));
  }
}
check('DSB-SC normalized scales by mu*m/peak(m)', dsbNormDev < 1e-5, `maxDev=${dsbNormDev}`);
let dsbMean = 0;
if (dsb) {
  for (let i = 0; i < dsb.length; i += 2) dsbMean += dsb[i];
  dsbMean /= dsb.length / 2;
}
check('DSB-SC mean ~0 (carrier suppressed)', Math.abs(dsbMean) < 0.01, `mean=${dsbMean.toFixed(4)}`);

console.log('cycle detection:');
const cyclicEdges: EngineEdge[] = [
  ...edges,
  { id: 'e4', source: 'graph', sourceHandle: 'signal', target: 'carrier', targetHandle: 'signal' },
];
const cyc = evaluate(nodes, cyclicEdges, ctx);
check('cycle flagged', cyc.errors.carrier === 'cycle detected', JSON.stringify(cyc.errors));

console.log('missing input:');
const partial = evaluate(nodes.slice(0, 3), edges.slice(0, 1), ctx);
check('unconnected am produces no output', partial.results.am !== undefined && Object.keys(partial.results.am).length === 0);
check('partial eval has no errors', Object.keys(partial.errors).length === 0, JSON.stringify(partial.errors));

console.log('settings change (duration 0.01):');
const short = evaluate(nodes, edges, { sampleRate: 50000, duration: 0.01 });
check('resampled length = 500 samples', short.results.carrier?.signal?.samples.length === 1000);

console.log('resampler:');
const resNodes: EngineNode[] = [
  { id: 'dr', type: 'doubleRate', params: {} },
  { id: 'rs', type: 'resampler', params: {} },
];
const resEdges: EngineEdge[] = [
  { id: 'r1', source: 'dr', sourceHandle: 'signal', target: 'rs', targetHandle: 'signal' },
];
const res = evaluate(resNodes, resEdges, ctx);
check('resampler no errors', Object.keys(res.errors).length === 0, JSON.stringify(res.errors));
check('resampler output rate = ctx rate', res.results.rs?.signal?.sampleRate === ctx.sampleRate);
check('resampler length = 2000 samples', res.results.rs?.signal?.samples.length === 4000);
check('resampler preserves duration', res.results.rs?.signal?.duration === 0.02);
const drSig = res.results.dr?.signal;
const rsSig = res.results.rs?.signal;
const drSamples = drSig && !isSpectrum(drSig) ? drSig.samples : undefined;
const rsSamples = rsSig && !isSpectrum(rsSig) ? rsSig.samples : undefined;
let rsIdErr = 0;
const rsIdOk = drSamples !== undefined && rsSamples !== undefined && drSamples.length === rsSamples.length;
if (drSamples && rsSamples) {
  for (let j = 0; j < rsSamples.length; j++) rsIdErr = Math.max(rsIdErr, Math.abs(rsSamples[j] - drSamples[j]));
}
check('resampler 1:1 conversion preserves samples exactly', rsIdOk && rsIdErr === 0, `maxErr=${rsIdErr}`);

const upNodes: EngineNode[] = [
  { id: 'hr', type: 'halfRate', params: {} },
  { id: 'rs3', type: 'resampler', params: {} },
];
const upEdges: EngineEdge[] = [
  { id: 'r2', source: 'hr', sourceHandle: 'signal', target: 'rs3', targetHandle: 'signal' },
];
const up = evaluate(upNodes, upEdges, ctx);
check('upsample graph no errors', Object.keys(up.errors).length === 0, JSON.stringify(up.errors));
const hrSig = up.results.hr?.signal;
const upSig = up.results.rs3?.signal;
const hrSamples = hrSig && !isSpectrum(hrSig) ? hrSig.samples : undefined;
const upSamples = upSig && !isSpectrum(upSig) ? upSig.samples : undefined;
check('upsample output length = 2000 samples at ctx rate', upSamples?.length === 4000 && upSig?.sampleRate === ctx.sampleRate);
let upLerpErr = 0;
let upEndsOk = false;
if (hrSamples && upSamples) {
  const inN = hrSamples.length >> 1;
  const outN = upSamples.length >> 1;
  const scale = (inN - 1) / Math.max(1, outN - 1);
  for (let j = 0; j < outN; j++) {
    const pos = j * scale;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const ai = Math.min(i0, inN - 1) * 2;
    const bi = Math.min(i0 + 1, inN - 1) * 2;
    upLerpErr = Math.max(
      upLerpErr,
      Math.abs(upSamples[j * 2] - (hrSamples[ai] + (hrSamples[bi] - hrSamples[ai]) * frac)),
      Math.abs(upSamples[j * 2 + 1] - (hrSamples[ai + 1] + (hrSamples[bi + 1] - hrSamples[ai + 1]) * frac)),
    );
  }
  upEndsOk =
    inN === 1000 &&
    outN === 2000 &&
    upSamples[0] === hrSamples[0] &&
    upSamples[outN * 2 - 2] === hrSamples[inN * 2 - 2] &&
    upSamples[outN * 2 - 1] === hrSamples[inN * 2 - 1];
}
check('upsample anchors endpoints exactly', upEndsOk);
check('upsample matches linear interpolation', upLerpErr < 1e-6, `maxErr=${upLerpErr}`);

const rsBlock = getBlock('resampler')!;
const divSamples = new Float32Array(1202);
for (let i = 0; i < 601; i++) divSamples[i * 2] = i / 600;
const divSig: Signal = { samples: divSamples, sampleRate: 30000, duration: 601 / 30000 };
const divOut = rsBlock.process({ signal: divSig }, {}, ctx).signal;
const divOutSig = divOut && !isSpectrum(divOut) ? divOut : undefined;
check(
  'resampler duration = sample count / sampleRate on divergent ratio',
  divOutSig !== undefined &&
    divOutSig.duration === divOutSig.samples.length / 2 / divOutSig.sampleRate &&
    divOutSig.duration !== divSig.duration,
);

const passNodes: EngineNode[] = [
  { id: 's', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'rs2', type: 'resampler', params: {} },
];
const passEdges: EngineEdge[] = [
  { id: 'p1', source: 's', sourceHandle: 'signal', target: 'rs2', targetHandle: 'signal' },
];
const pass = evaluate(passNodes, passEdges, ctx);
check('resampler pass-through no errors', Object.keys(pass.errors).length === 0);
check(
  'pass-through identity',
  pass.results.rs2?.signal?.samples === pass.results.s?.signal?.samples,
);

console.log('add block:');
const addNodes: EngineNode[] = [
  { id: 'add-a', type: 'sineSource', params: defaultParams('sineSource') },
  {
    id: 'add-b',
    type: 'sineSource',
    params: { ...defaultParams('sineSource'), frequency: 100 },
  },
  { id: 'sum', type: 'add', params: {} },
];
const addEdges: EngineEdge[] = [
  { id: 'a1', source: 'add-a', sourceHandle: 'signal', target: 'sum', targetHandle: 'a' },
  { id: 'a2', source: 'add-b', sourceHandle: 'signal', target: 'sum', targetHandle: 'b' },
];
const addRes = evaluate(addNodes, addEdges, ctx);
check('add no errors', Object.keys(addRes.errors).length === 0, JSON.stringify(addRes.errors));
const addOut = addRes.results.sum?.signal;
check('add output length = 2000 samples', addOut?.samples.length === 4000);
check('add output rate = ctx rate', addOut?.sampleRate === ctx.sampleRate);
let addDev = 0;
if (addOut && !isSpectrum(addOut)) {
  for (let i = 0; i < addOut.samples.length; i += 2) {
    const t = i / 2 / ctx.sampleRate;
    const expected =
      Math.sin(2 * Math.PI * 1000 * t) + Math.sin(2 * Math.PI * 100 * t);
    addDev = Math.max(addDev, Math.abs(addOut.samples[i] - expected));
  }
}
check('add output = a + b', addDev < 1e-5, `maxDev=${addDev}`);
check('add output duration = sample span', addOut?.duration === 2000 / ctx.sampleRate);

const addPartial = evaluate(addNodes, addEdges.slice(0, 1), ctx);
check(
  'add with one input produces no output',
  addPartial.results.sum !== undefined && Object.keys(addPartial.results.sum).length === 0,
);
check('add partial eval has no errors', Object.keys(addPartial.errors).length === 0, JSON.stringify(addPartial.errors));

console.log('sample rate mismatch:');
const misNodes: EngineNode[] = [
  { id: 'carrier', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'bad', type: 'doubleRate', params: {} },
  { id: 'am', type: 'amModulator', params: defaultParams('amModulator') },
];
const misEdges: EngineEdge[] = [
  { id: 'm1', source: 'carrier', sourceHandle: 'signal', target: 'am', targetHandle: 'carrier' },
  { id: 'm2', source: 'bad', sourceHandle: 'signal', target: 'am', targetHandle: 'message' },
];
const mis = evaluate(misNodes, misEdges, ctx);
check(
  'mismatch error raised on am',
  (mis.errors.am ?? '').includes('sample rate mismatch'),
  JSON.stringify(mis.errors),
);
check(
  'mismatch error mentions resampler',
  (mis.errors.am ?? '').includes('resampler'),
);
check('mismatched node produces no output', Object.keys(mis.results.am ?? {}).length === 0);
check('no false errors on other nodes', Object.keys(mis.errors).length === 1, JSON.stringify(mis.errors));

console.log('evaluate robustness:');
{
  const edge = (source: string, target: string, targetHandle: string, id: string): EngineEdge => ({
    id,
    source,
    sourceHandle: 'signal',
    target,
    targetHandle,
  });
  const ghostRes = evaluate(
    [
      { id: 'g-a', type: 'markA', params: {} },
      { id: 'g-b', type: 'bin', params: {} },
    ],
    [edge('ghost', 'g-b', 'a', 'gx'), edge('g-a', 'g-b', 'a', 'g1'), edge('g-a', 'g-b', 'b', 'g2')],
    ctx,
  );
  check('missing-source edge skipped without errors', Object.keys(ghostRes.errors).length === 0, JSON.stringify(ghostRes.errors));
  const ghostInputs = ghostRes.inputs['g-b'] ?? {};
  check('missing-source edge injects no empty-string key and no undefined values', !('' in ghostInputs) && Object.values(ghostInputs).every((v) => v !== undefined), JSON.stringify(Object.keys(ghostInputs)));
  check('downstream of missing-source edge still evaluates', (ghostRes.results['g-b']?.out as Signal | undefined)?.samples?.[0] === 22);

  const lw1 = evaluate(
    [
      { id: 'ma', type: 'markA', params: {} },
      { id: 'mb', type: 'markB', params: {} },
      { id: 'c1', type: 'bin', params: {} },
    ],
    [edge('ma', 'c1', 'b', 'l0'), edge('ma', 'c1', 'a', 'l1'), edge('mb', 'c1', 'a', 'l2')],
    ctx,
  );
  check('duplicate handle edges: last edge wins (22+11=33)', (lw1.results.c1?.out as Signal | undefined)?.samples?.[0] === 33);
  const lw2 = evaluate(
    [
      { id: 'ma', type: 'markA', params: {} },
      { id: 'mb', type: 'markB', params: {} },
      { id: 'c1', type: 'bin', params: {} },
    ],
    [edge('ma', 'c1', 'b', 'l0'), edge('mb', 'c1', 'a', 'l2'), edge('ma', 'c1', 'a', 'l1')],
    ctx,
  );
  check('duplicate handle edges: reversed order (11+11=22)', (lw2.results.c1?.out as Signal | undefined)?.samples?.[0] === 22);

  const triRes = evaluate(
    [
      { id: 'r1', type: 'srcAt', params: { rate: 1000 } },
      { id: 'r2', type: 'srcAt', params: { rate: 2000 } },
      { id: 'r3', type: 'srcAt', params: { rate: 3000 } },
      { id: 't1', type: 'tri', params: {} },
    ],
    [edge('r1', 't1', 'x', 't0'), edge('r2', 't1', 'y', 't1'), edge('r3', 't1', 'z', 't2')],
    ctx,
  );
  check(
    '3+ rates: message reports the first two',
    triRes.errors.t1 === 'sample rate mismatch (1000 Hz vs 2000 Hz) — connect a resampler block',
    triRes.errors.t1,
  );

  const domRateRes = evaluate(
    [
      { id: 'd1', type: 'srcAt', params: { rate: 1000 } },
      { id: 'd2', type: 'fft', params: { size: '256' } },
      { id: 'd3', type: 'bin', params: {} },
    ],
    [
      { id: 'dr0', source: 'd1', sourceHandle: 'signal', target: 'd3', targetHandle: 'a' },
      { id: 'dr1', source: 'd1', sourceHandle: 'signal', target: 'd2', targetHandle: 'signal' },
      { id: 'dr2', source: 'd2', sourceHandle: 'spectrum', target: 'd3', targetHandle: 'b' },
    ],
    ctx,
  );
  check('domain error takes precedence over rate error', (domRateRes.errors.d3 ?? '').startsWith('domain mismatch'), domRateRes.errors.d3);

  const throwRes = evaluate(
    [
      { id: 'th', type: 'thrower', params: {} },
      { id: 'tb', type: 'bin', params: {} },
    ],
    [edge('th', 'tb', 'a', 'th0'), edge('th', 'tb', 'b', 'th1')],
    ctx,
  );
  check('process exception message captured', throwRes.errors.th === 'boom-42', throwRes.errors.th);
  check('process exception leaves results undefined', throwRes.results.th === undefined);
  check('downstream of thrower returns {} without crash', throwRes.results.tb !== undefined && Object.keys(throwRes.results.tb).length === 0);

  const nonErrorRes = evaluate([{ id: 'tn', type: 'throwerNonError', params: {} }], [], ctx);
  check('non-Error throw falls back to generic message', nonErrorRes.errors.tn === 'process failed', nonErrorRes.errors.tn);

  const unknownRes = evaluate(
    [
      { id: 'u1', type: 'no-such-block', params: {} },
      { id: 'u2', type: 'bin', params: {} },
    ],
    [edge('u1', 'u2', 'a', 'u0'), edge('u1', 'u2', 'b', 'u1e')],
    ctx,
  );
  check('unknown block type errors the node', (unknownRes.errors.u1 ?? '').includes('unknown block type'), unknownRes.errors.u1);
  check('downstream of unknown block type unaffected', unknownRes.results.u1 === undefined && unknownRes.results.u2 !== undefined && Object.keys(unknownRes.results.u2).length === 0);

  const purityNodes: EngineNode[] = [
    { id: 'p1', type: 'markA', params: {} },
    { id: 'p2', type: 'fft', params: { size: '256' } },
  ];
  const purityEdges: EngineEdge[] = [{ id: 'pe0', source: 'p1', sourceHandle: 'signal', target: 'p2', targetHandle: 'signal' }];
  const snapN = JSON.stringify(purityNodes);
  const snapE = JSON.stringify(purityEdges);
  const ev1 = evaluate(purityNodes, purityEdges, ctx);
  const ev2 = evaluate(purityNodes, purityEdges, ctx);
  check(
    'evaluate does not mutate nodes/edges/ctx inputs',
    JSON.stringify(purityNodes) === snapN && JSON.stringify(purityEdges) === snapE,
  );
  const bins1 = (ev1.results.p2?.spectrum as { bins: Float32Array } | undefined)?.bins;
  const bins2 = (ev2.results.p2?.spectrum as { bins: Float32Array } | undefined)?.bins;
  check(
    'repeated evaluation is deterministic',
    bins1 !== undefined && bins2 !== undefined && bins1.length === bins2.length && Array.from(bins1).every((v, i) => v === bins2[i]),
  );

  const p1 = defaultParams('sineSource');
  const p2 = defaultParams('sineSource');
  check('defaultParams returns a fresh object each call', p1 !== p2 && JSON.stringify(p1) === JSON.stringify(p2));
  p1.frequency = 999;
  check('defaultParams mutation does not leak', defaultParams('sineSource').frequency === 1000);
}

console.log('fft core:');
const impulse = new Float32Array(16);
impulse[0] = 1;
fftInPlace(impulse, -1);
let impulseFlat = true;
for (let k = 0; k < 8; k++) {
  if (Math.abs(impulse[k * 2] - 1) > 1e-5 || Math.abs(impulse[k * 2 + 1]) > 1e-5) impulseFlat = false;
}
check('impulse -> flat unit spectrum', impulseFlat);

console.log('fft core vs float64 reference:');
function naiveDft(x: Float64Array, sign: number): { re: Float64Array; im: Float64Array } {
  const n = x.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let t = 0; t < n; t++) {
      const ang = (sign * 2 * Math.PI * k * t) / n;
      sr += x[t] * Math.cos(ang);
      si += x[t] * Math.sin(ang);
    }
    re[k] = sr;
    im[k] = si;
  }
  return { re, im };
}
function packReal(x: Float32Array): Float32Array {
  const reim = new Float32Array(x.length * 2);
  for (let i = 0; i < x.length; i++) reim[i * 2] = x[i];
  return reim;
}
{
  const n = 256;
  let seed = 256;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const x32 = new Float32Array(n);
  for (let i = 0; i < n; i++) x32[i] = rnd() * 2 - 1;
  const ref = naiveDft(Float64Array.from(x32), -1);
  const got = packReal(x32);
  fftInPlace(got, -1);
  let maxRef = 0;
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    maxErr = Math.max(maxErr, Math.abs(got[i * 2] - ref.re[i]), Math.abs(got[i * 2 + 1] - ref.im[i]));
    maxRef = Math.max(maxRef, Math.abs(ref.re[i]), Math.abs(ref.im[i]));
  }
  check('fftInPlace matches naive float64 DFT (n=256)', maxErr / maxRef < 1e-5, `relPeak=${(maxErr / maxRef).toExponential(2)}`);

  const rt = packReal(x32);
  fftInPlace(rt, 1);
  fftInPlace(rt, -1);
  let rtErr = 0;
  for (let i = 0; i < n; i++) rtErr = Math.max(rtErr, Math.abs(rt[i * 2] - n * x32[i]));
  check('fft(+1) then fft(-1) round-trips to n*x', rtErr / n < 1e-5, `perSample=${(rtErr / n).toExponential(2)}`);

  const one = new Float32Array([3, 4]);
  fftInPlace(one, -1);
  check('n=1 transform is an identity', one[0] === 3 && one[1] === 4);
  const two = new Float32Array([5, 0, 1, 0]);
  fftInPlace(two, -1);
  check('n=2 butterfly is [a+b, a-b]', two[0] === 6 && two[1] === 0 && two[2] === 4 && two[3] === 0);
  let threw = false;
  try {
    fftInPlace(new Float32Array(0), -1);
  } catch {
    threw = true;
  }
  check('n=0 throws', threw);
  threw = false;
  try {
    fftInPlace(new Float32Array(6), -1);
  } catch {
    threw = true;
  }
  check('non-power-of-two throws', threw);
}

console.log('fft block (coherent tone):');
const toneFreq = (10 * ctx.sampleRate) / 1024;
const specNodes: EngineNode[] = [
  { id: 'tone', type: 'sineSource', params: { ...defaultParams('sineSource'), frequency: toneFreq } },
  { id: 'ff', type: 'fft', params: { size: '1024' } },
  { id: 'fg', type: 'freqGraph', params: {} },
];
const specEdges: EngineEdge[] = [
  { id: 's1', source: 'tone', sourceHandle: 'signal', target: 'ff', targetHandle: 'signal' },
  { id: 's2', source: 'ff', sourceHandle: 'spectrum', target: 'fg', targetHandle: 'spectrum' },
];
const specRes = evaluate(specNodes, specEdges, ctx);
check('fft graph no errors', Object.keys(specRes.errors).length === 0, JSON.stringify(specRes.errors));
const spec = specRes.results.ff?.spectrum;
check('fft output is spectrum', isSpectrum(spec));
check('spectrum fftSize = 1024', isSpectrum(spec) && spec.fftSize === 1024);
check('spectrum rate = ctx rate', isSpectrum(spec) && spec.sampleRate === ctx.sampleRate);

let peakBin = -1;
let peakMag = 0;
let otherMag = 0;
if (isSpectrum(spec)) {
  const n = spec.fftSize;
  for (let k = 0; k <= n / 2; k++) {
    const re = spec.bins[k * 2];
    const im = spec.bins[k * 2 + 1];
    const mag = Math.sqrt(re * re + im * im) / n;
    if (mag > peakMag) {
      peakMag = mag;
      peakBin = k;
    }
    if (k !== 10 && mag > otherMag) otherMag = mag;
  }
}
check('peak bin = 10', peakBin === 10, `got ${peakBin}`);
check('peak magnitude ~0.5', Math.abs(peakMag - 0.5) < 1e-3, `got ${peakMag}`);
check('off-peak bins quiet', otherMag < 0.01, `got ${otherMag}`);

check('freqGraph input receives spectrum', isSpectrum(specRes.inputs.fg?.spectrum));
check('freqGraph has no outputs', specRes.results.fg !== undefined && Object.keys(specRes.results.fg).length === 0);

console.log('fft -> ifft round-trip:');
const rtNodes: EngineNode[] = [
  { id: 'rt-s', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'rt-ff', type: 'fft', params: { size: '1024' } },
  { id: 'rt-if', type: 'ifft', params: {} },
];
const rtEdges: EngineEdge[] = [
  { id: 'rt1', source: 'rt-s', sourceHandle: 'signal', target: 'rt-ff', targetHandle: 'signal' },
  { id: 'rt2', source: 'rt-ff', sourceHandle: 'spectrum', target: 'rt-if', targetHandle: 'spectrum' },
];
const rt = evaluate(rtNodes, rtEdges, ctx);
check('round-trip no errors', Object.keys(rt.errors).length === 0, JSON.stringify(rt.errors));
const rtSrc = rt.results['rt-s']?.signal;
const rtOut = rt.results['rt-if']?.signal;
let rtDev = 0;
let rtImagDev = 0;
let rtRan = false;
if (!isSpectrum(rtSrc) && !isSpectrum(rtOut) && rtSrc !== undefined && rtOut !== undefined) {
  rtRan = true;
  const n = Math.min(1024, rtSrc.samples.length >> 1, rtOut.samples.length >> 1);
  for (let i = 0; i < n; i++) {
    rtDev = Math.max(rtDev, Math.abs(rtSrc.samples[i * 2] - rtOut.samples[i * 2]));
    rtImagDev = Math.max(rtImagDev, Math.abs(rtOut.samples[i * 2 + 1]));
  }
}
check('round-trip reconstructs first 1024 samples', rtRan && rtDev < 1e-4, `maxDev=${rtDev}`);
check('round-trip of real signal has ~zero imaginary part', rtRan && rtImagDev < 1e-6, `maxImag=${rtImagDev}`);

console.log('fft zero-padding:');
const padNodes: EngineNode[] = [
  { id: 'p-s', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'p-ff', type: 'fft', params: { size: '256' } },
];
const padEdges: EngineEdge[] = [
  { id: 'p1', source: 'p-s', sourceHandle: 'signal', target: 'p-ff', targetHandle: 'signal' },
];
const padRes = evaluate(padNodes, padEdges, { sampleRate: 100000, duration: 0.001 });
const padSpec = padRes.results['p-ff']?.spectrum;
check('zero-pad no errors', Object.keys(padRes.errors).length === 0, JSON.stringify(padRes.errors));
check('zero-pad fftSize = 256', isSpectrum(padSpec) && padSpec.fftSize === 256);
check('zero-pad bins length = 512', isSpectrum(padSpec) && padSpec.bins.length === 512);

console.log('fft size validation:');
const badNodes: EngineNode[] = [
  { id: 'b-s', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'b-ff', type: 'fft', params: { size: '777' } },
];
const badEdges: EngineEdge[] = [
  { id: 'b1', source: 'b-s', sourceHandle: 'signal', target: 'b-ff', targetHandle: 'signal' },
];
const badRes = evaluate(badNodes, badEdges, ctx);
const badSpec = badRes.results['b-ff']?.spectrum;
check('non-power-of-two size falls back to 1024', isSpectrum(badSpec) && badSpec.fftSize === 1024);

console.log('fft hann window:');
const hwToneFreq = (10 * ctx.sampleRate) / 1024;
const hwTone: EngineNode = {
  id: 'hw-tone',
  type: 'sineSource',
  params: { ...defaultParams('sineSource'), frequency: hwToneFreq },
};
const hwEdges: EngineEdge[] = [
  { id: 'hw1', source: 'hw-tone', sourceHandle: 'signal', target: 'hw-ff', targetHandle: 'signal' },
];
const hwNodes: EngineNode[] = [
  hwTone,
  { id: 'hw-ff', type: 'fft', params: { size: '1024', window: 'hann' } },
];
const hwRes = evaluate(hwNodes, hwEdges, ctx);
const hwSpec = hwRes.results['hw-ff']?.spectrum;
check('hann window no errors', Object.keys(hwRes.errors).length === 0, JSON.stringify(hwRes.errors));

let hwPeakBin = -1;
let hwPeakMag = 0;
if (isSpectrum(hwSpec)) {
  const n = hwSpec.fftSize;
  for (let k = 0; k <= n / 2; k++) {
    const re = hwSpec.bins[k * 2];
    const im = hwSpec.bins[k * 2 + 1];
    const mag = Math.sqrt(re * re + im * im) / n;
    if (mag > hwPeakMag) {
      hwPeakMag = mag;
      hwPeakBin = k;
    }
  }
}
check('hann peak bin = 10', hwPeakBin === 10, `got ${hwPeakBin}`);
check('hann peak magnitude calibrated ~0.5', Math.abs(hwPeakMag - 0.5) < 1e-3, `got ${hwPeakMag}`);

console.log('fft blackman-harris window:');
const bhNodes: EngineNode[] = [
  hwTone,
  { id: 'bh-ff', type: 'fft', params: { size: '1024', window: 'blackmanHarris' } },
];
const bhEdges: EngineEdge[] = [
  { id: 'bh1', source: 'hw-tone', sourceHandle: 'signal', target: 'bh-ff', targetHandle: 'signal' },
];
const bhRes = evaluate(bhNodes, bhEdges, ctx);
const bhSpec = bhRes.results['bh-ff']?.spectrum;
check('blackman-harris window no errors', Object.keys(bhRes.errors).length === 0, JSON.stringify(bhRes.errors));

let bhPeakBin = -1;
let bhPeakMag = 0;
if (isSpectrum(bhSpec)) {
  const n = bhSpec.fftSize;
  for (let k = 0; k <= n / 2; k++) {
    const re = bhSpec.bins[k * 2];
    const im = bhSpec.bins[k * 2 + 1];
    const mag = Math.sqrt(re * re + im * im) / n;
    if (mag > bhPeakMag) {
      bhPeakMag = mag;
      bhPeakBin = k;
    }
  }
}
check('bh peak bin = 10', bhPeakBin === 10, `got ${bhPeakBin}`);
check('bh peak magnitude calibrated ~0.5', Math.abs(bhPeakMag - 0.5) < 1e-3, `got ${bhPeakMag}`);

console.log('fft hann leakage:');
const leakToneFreq = (10.5 * ctx.sampleRate) / 1024;
const leakNodes: EngineNode[] = [
  { id: 'lk-tone', type: 'sineSource', params: { ...defaultParams('sineSource'), frequency: leakToneFreq } },
  { id: 'lk-rect', type: 'fft', params: { size: '1024', window: 'rectangular' } },
  { id: 'lk-hann', type: 'fft', params: { size: '1024', window: 'hann' } },
  { id: 'lk-bh', type: 'fft', params: { size: '1024', window: 'blackmanHarris' } },
];
const leakEdges: EngineEdge[] = [
  { id: 'lk1', source: 'lk-tone', sourceHandle: 'signal', target: 'lk-rect', targetHandle: 'signal' },
  { id: 'lk2', source: 'lk-tone', sourceHandle: 'signal', target: 'lk-hann', targetHandle: 'signal' },
  { id: 'lk3', source: 'lk-tone', sourceHandle: 'signal', target: 'lk-bh', targetHandle: 'signal' },
];
const leakRes = evaluate(leakNodes, leakEdges, ctx);
check('leakage graph no errors', Object.keys(leakRes.errors).length === 0, JSON.stringify(leakRes.errors));
const sideEnergy = (spec: unknown): number => {
  if (!isSpectrum(spec)) return Infinity;
  const n = spec.fftSize;
  let sum = 0;
  for (let k = 0; k <= n / 2; k++) {
    if (k >= 7 && k <= 14) continue;
    const re = spec.bins[k * 2];
    const im = spec.bins[k * 2 + 1];
    sum += (re * re + im * im) / (n * n);
  }
  return Math.sqrt(sum);
};
const rectSide = sideEnergy(leakRes.results['lk-rect']?.spectrum);
const hannSide = sideEnergy(leakRes.results['lk-hann']?.spectrum);
const bhSide = sideEnergy(leakRes.results['lk-bh']?.spectrum);
check('hann sidelobes far below rectangular', hannSide < rectSide / 10, `rect=${rectSide} hann=${hannSide}`);
check('hann far sidelobe energy tiny', hannSide < 0.01, `got ${hannSide}`);
check('bh sidelobes far below rectangular', bhSide < rectSide / 100, `rect=${rectSide} bh=${bhSide}`);
check('bh sidelobes below hann', bhSide < hannSide, `hann=${hannSide} bh=${bhSide}`);
check('bh far sidelobe energy tiny', bhSide < 0.001, `got ${bhSide}`);

console.log('fft invalid window fallback:');
const invWinNodes: EngineNode[] = [
  hwTone,
  { id: 'iw-ff', type: 'fft', params: { size: '1024', window: 'bogus' } },
];
const invWinEdges: EngineEdge[] = [
  { id: 'iw1', source: 'hw-tone', sourceHandle: 'signal', target: 'iw-ff', targetHandle: 'signal' },
];
const invWinRes = evaluate(invWinNodes, invWinEdges, ctx);
const invWinSpec = invWinRes.results['iw-ff']?.spectrum;
let invOtherMag = 0;
if (isSpectrum(invWinSpec)) {
  const n = invWinSpec.fftSize;
  for (let k = 0; k <= n / 2; k++) {
    if (k === 10) continue;
    const re = invWinSpec.bins[k * 2];
    const im = invWinSpec.bins[k * 2 + 1];
    invOtherMag = Math.max(invOtherMag, Math.sqrt(re * re + im * im) / n);
  }
}
check('invalid window treated as rectangular', invOtherMag < 0.01, `got ${invOtherMag}`);

console.log('zero-sum window guard (n=2):');
const tinyCtx: EngineContext = { sampleRate: 2000, duration: 0.001 };
const hannW2 = normalizedWindowSamples('hann', 2);
check(
  'normalizedWindowSamples hann n=2 has no NaN',
  hannW2 === undefined || Array.from(hannW2).every((v) => Number.isFinite(v)),
);
const bhW2 = normalizedWindowSamples('blackmanHarris', 2);
check(
  'normalizedWindowSamples blackmanHarris n=2 has no NaN',
  bhW2 === undefined || Array.from(bhW2).every((v) => Number.isFinite(v)),
);
check('normalizedWindowSamples hann n=2 falls back to rectangular (undefined)', hannW2 === undefined);
check('normalizedWindowSamples blackmanHarris n=2 falls back to rectangular (undefined)', bhW2 === undefined);
const hannW3 = normalizedWindowSamples('hann', 3);
check(
  'hann n=3 normalizes to [0, 3, 0] (mean 1)',
  hannW3 !== undefined && hannW3[0] === 0 && hannW3[1] === 3 && hannW3[2] === 0,
  `got [${hannW3?.[0]}, ${hannW3?.[1]}, ${hannW3?.[2]}]`,
);
for (const kind of ['hann', 'blackmanHarris'] as const) {
  for (const wn of [256, 1024]) {
    const w = normalizedWindowSamples(kind, wn);
    let wSum = 0;
    if (w) for (let i = 0; i < wn; i++) wSum += w[i];
    check(`${kind} n=${wn} normalized mean = 1 (coherent gain)`, w !== undefined && Math.abs(wSum / wn - 1) < 1e-6, `mean=${(wSum / wn).toFixed(6)}`);
  }
}

const tinySrc: EngineNode = {
  id: 'tw-src',
  type: 'sineSource',
  params: { ...defaultParams('sineSource'), frequency: 500 },
};
const tinyNodes: EngineNode[] = [
  tinySrc,
  { id: 'tw-rect', type: 'fft', params: { size: '256', window: 'rectangular' } },
  { id: 'tw-hann', type: 'fft', params: { size: '256', window: 'hann' } },
  { id: 'tw-bh', type: 'fft', params: { size: '256', window: 'blackmanHarris' } },
];
const tinyEdges: EngineEdge[] = [
  { id: 'tw1', source: 'tw-src', sourceHandle: 'signal', target: 'tw-rect', targetHandle: 'signal' },
  { id: 'tw2', source: 'tw-src', sourceHandle: 'signal', target: 'tw-hann', targetHandle: 'signal' },
  { id: 'tw3', source: 'tw-src', sourceHandle: 'signal', target: 'tw-bh', targetHandle: 'signal' },
];
const tinyRes = evaluate(tinyNodes, tinyEdges, tinyCtx);
const allBinsFinite = (spec: unknown): boolean => {
  if (!isSpectrum(spec)) return false;
  return Array.from(spec.bins).every((v) => Number.isFinite(v));
};
const binsIdentical = (a: unknown, b: unknown): boolean => {
  if (!isSpectrum(a) || !isSpectrum(b) || a.bins.length !== b.bins.length) return false;
  for (let i = 0; i < a.bins.length; i++) if (a.bins[i] !== b.bins[i]) return false;
  return true;
};
check('2-sample fft hann bins all finite', allBinsFinite(tinyRes.results['tw-hann']?.spectrum));
check('2-sample fft blackmanHarris bins all finite', allBinsFinite(tinyRes.results['tw-bh']?.spectrum));
check(
  '2-sample fft hann falls back to rectangular',
  binsIdentical(tinyRes.results['tw-hann']?.spectrum, tinyRes.results['tw-rect']?.spectrum),
);
check(
  '2-sample fft blackmanHarris falls back to rectangular',
  binsIdentical(tinyRes.results['tw-bh']?.spectrum, tinyRes.results['tw-rect']?.spectrum),
);

const tinyStftRes = evaluate(
  [tinySrc, { id: 'tw-stft', type: 'stft', params: defaultParams('stft') }],
  [{ id: 'tw4', source: 'tw-src', sourceHandle: 'signal', target: 'tw-stft', targetHandle: 'signal' }],
  tinyCtx,
);
const tinySg = tinyStftRes.results['tw-stft']?.spectrogram;
check(
  '2-sample stft frames all finite',
  isSpectrogram(tinySg) && tinySg.frames.every((f) => Array.from(f).every((v) => Number.isFinite(v))),
);
check(
  '2-sample stft frame carries signal',
  isSpectrogram(tinySg) && tinySg.frames.some((f) => Array.from(f).some((v) => v !== 0)),
);

console.log('domain mismatch:');
const domNodes: EngineNode[] = [
  { id: 'dm-s', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'dm-ff', type: 'fft', params: { size: '1024' } },
  { id: 'dm-am', type: 'amModulator', params: defaultParams('amModulator') },
];
const domEdges: EngineEdge[] = [
  { id: 'dm1', source: 'dm-s', sourceHandle: 'signal', target: 'dm-ff', targetHandle: 'signal' },
  { id: 'dm2', source: 'dm-ff', sourceHandle: 'spectrum', target: 'dm-am', targetHandle: 'carrier' },
];
const domRes = evaluate(domNodes, domEdges, ctx);
check(
  'domain mismatch flagged on am',
  (domRes.errors['dm-am'] ?? '').includes('domain mismatch'),
  JSON.stringify(domRes.errors),
);
check('domain-mismatched node produces no output', Object.keys(domRes.results['dm-am'] ?? {}).length === 0);

console.log('persistence:');
const goodRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [
    { id: 'sineSource-1', position: { x: 0, y: 0 }, data: { blockType: 'sineSource', params: {} } },
    { id: 'fft-7', position: { x: 10, y: 20 }, data: { blockType: 'fft', params: { size: '1024' } } },
  ],
  edges: [{ id: 'e-3', source: 'sineSource-1', sourceHandle: 'signal', target: 'fft-7', targetHandle: 'signal' }],
});
const good = parseDoc(goodRaw);
check('parseDoc accepts a valid doc', good !== null);
check('parseDoc keeps both nodes', good?.nodes.length === 2);
check('parseDoc keeps the edge', good?.edges.length === 1);
check('parseDoc keeps settings', good?.settings.sampleRate === 100000 && good?.settings.duration === 0.02);
check('maxIdCounter picks the highest suffix', good !== null && maxIdCounter(good) === 7);

check('parseDoc rejects malformed JSON', parseDoc('{not json') === null);
check('parseDoc rejects null input', parseDoc(null) === null);
check(
  'parseDoc rejects a foreign version',
  parseDoc(JSON.stringify({ version: 2, settings: { sampleRate: 1, duration: 1 }, nodes: [], edges: [] })) === null,
);

const mixedRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 50000, duration: 0.01 },
  nodes: [
    { id: 'good-1', position: { x: 0, y: 0 }, data: { blockType: 'sineSource', params: {} } },
    { id: 'bad', position: 'nope', data: {} },
  ],
  edges: [
    { id: 'e-1', source: 'good-1', sourceHandle: 'signal', target: 'x', targetHandle: 'signal' },
    { source: 'missing-id' },
  ],
});
const mixed = parseDoc(mixedRaw);
check('parseDoc drops malformed nodes', mixed?.nodes.length === 1 && mixed?.nodes[0].id === 'good-1');
check('parseDoc drops dangling edges', mixed !== null && mixed.edges.length === 0, JSON.stringify(mixed?.edges));

const plotRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [
    {
      id: 'timeGraph-1',
      position: { x: 0, y: 0 },
      data: { blockType: 'timeGraph', params: {}, plot: { auto: false, view: { start: 0.002, end: 0.008 } } },
    },
    {
      id: 'freqGraph-2',
      position: { x: 10, y: 20 },
      data: { blockType: 'freqGraph', params: {}, plot: { auto: true, view: null } },
    },
    {
      id: 'timeGraph-3',
      position: { x: 20, y: 40 },
      data: { blockType: 'timeGraph', params: {}, plot: { auto: false, view: { start: 'x', end: 1 } } },
    },
    {
      id: 'timeGraph-4',
      position: { x: 30, y: 60 },
      data: { blockType: 'timeGraph', params: {}, plot: 'not-a-record' },
    },
  ],
  edges: [],
});
const plotted = parseDoc(plotRaw);
const plotNode = (id: string) => plotted?.nodes.find((n) => n.id === id)?.data.plot;
check('parseDoc keeps a valid plot state', (() => {
  const p = plotNode('timeGraph-1');
  return p?.auto === false && p.view?.start === 0.002 && p.view?.end === 0.008;
})());
check('parseDoc keeps plot without view', plotNode('freqGraph-2')?.auto === true);
check('parseDoc drops a malformed plot view', (() => {
  const p = plotNode('timeGraph-3');
  return p?.auto === false && p.view === undefined;
})());
check('parseDoc drops a malformed plot object', plotNode('timeGraph-4') === undefined);

const yFreezeRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [
    {
      id: 'timeGraph-1',
      position: { x: 0, y: 0 },
      data: {
        blockType: 'timeGraph',
        params: {},
        plot: { auto: false, panY: true, view: { start: 0, end: 0.02, yMin: -0.5, yMax: 0.75 } },
      },
    },
    {
      id: 'timeGraph-2',
      position: { x: 10, y: 20 },
      data: {
        blockType: 'timeGraph',
        params: {},
        plot: { auto: false, view: { start: 0, end: 0.02, yMin: 0.75, yMax: -0.5 } },
      },
    },
    {
      id: 'timeGraph-3',
      position: { x: 20, y: 40 },
      data: {
        blockType: 'timeGraph',
        params: {},
        plot: { auto: false, view: { start: 0, end: 0.02, yMin: 'x', yMax: 1 } },
      },
    },
  ],
  edges: [],
});
const yFrozen = parseDoc(yFreezeRaw);
const yPlotNode = (id: string) => yFrozen?.nodes.find((n) => n.id === id)?.data.plot;
check('parseDoc keeps frozen Y range', (() => {
  const p = yPlotNode('timeGraph-1');
  return p?.view?.yMin === -0.5 && p?.view?.yMax === 0.75 && p?.panY === true;
})());
check('parseDoc drops inverted Y range', yPlotNode('timeGraph-2')?.view?.yMin === undefined);
check('parseDoc drops non-finite Y range', yPlotNode('timeGraph-3')?.view?.yMin === undefined);

const clampRaw = (sampleRate: number, duration: number) =>
  JSON.stringify({ version: 1, settings: { sampleRate, duration }, nodes: [], edges: [] });
const clamped = parseDoc(clampRaw(1e9, 0.02));
check('parseDoc clamps a huge sampleRate to 1 MHz', clamped?.settings.sampleRate === 1_000_000);
check('parseDoc clamps a tiny sampleRate to 2 kHz', parseDoc(clampRaw(1, 0.02))?.settings.sampleRate === 2000);
check('parseDoc clamps a huge duration to 10 s', parseDoc(clampRaw(100000, 1000))?.settings.duration === 10);
check('parseDoc clamps a tiny duration to 1 ms', parseDoc(clampRaw(100000, 0.0001))?.settings.duration === 0.001);
check('parseDoc passes in-range settings through', (() => {
  const d = parseDoc(clampRaw(48000, 0.05));
  return d?.settings.sampleRate === 48000 && d?.settings.duration === 0.05;
})());

const spanRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [
    {
      id: 'timeGraph-1',
      position: { x: 0, y: 0 },
      data: { blockType: 'timeGraph', params: {}, plot: { auto: false, view: { start: 0.008, end: 0.002 } } },
    },
    {
      id: 'timeGraph-2',
      position: { x: 10, y: 20 },
      data: { blockType: 'timeGraph', params: {}, plot: { auto: false, view: { start: 0.005, end: 0.005 } } },
    },
    {
      id: 'timeGraph-3',
      position: { x: 20, y: 40 },
      data: { blockType: 'timeGraph', params: {}, plot: { auto: false, view: { start: 0.002, end: 0.008 } } },
    },
  ],
  edges: [],
});
const spanned = parseDoc(spanRaw);
const spanNode = (id: string) => spanned?.nodes.find((n) => n.id === id)?.data.plot;
check('parseDoc drops an inverted view span', spanNode('timeGraph-1')?.view === undefined);
check('parseDoc drops a zero-width view span', spanNode('timeGraph-2')?.view === undefined);
check('parseDoc keeps an ordered view span', (() => {
  const p = spanNode('timeGraph-3');
  return p?.auto === false && p.view?.start === 0.002 && p.view?.end === 0.008;
})());

console.log('settings clamp (store):');
const storeState = () => useRFStore.getState();
storeState().resetGraph();
storeState().setSettings({ sampleRate: 1e9, duration: 1000 });
check('setSettings clamps sampleRate to 1 MHz', storeState().settings.sampleRate === 1_000_000);
check('setSettings clamps duration to 10 s', storeState().settings.duration === 10);
storeState().setSettings({ sampleRate: 1, duration: 0.0001 });
check('setSettings clamps from below', storeState().settings.sampleRate === 2000 && storeState().settings.duration === 0.001);
storeState().setSettings({ sampleRate: 48000, duration: 0.05 });
check('setSettings passes in-range values through', storeState().settings.sampleRate === 48000 && storeState().settings.duration === 0.05);

const vpRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [],
  edges: [],
  viewport: { x: 12.5, y: -340, zoom: 0.8 },
});
const withVp = parseDoc(vpRaw);
check('parseDoc keeps a valid viewport', withVp?.viewport?.x === 12.5 && withVp?.viewport?.zoom === 0.8);

const badVpRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [],
  edges: [],
  viewport: { x: 'left', y: 0, zoom: 1 },
});
const badVp = parseDoc(badVpRaw);
check('parseDoc drops a malformed viewport', badVp !== null && badVp.viewport === undefined);

const badZoomRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 0 },
});
const badZoom = parseDoc(badZoomRaw);
check('parseDoc drops a non-positive zoom', badZoom !== null && badZoom.viewport === undefined);

const hugeZoomRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 25 },
});
const hugeZoom = parseDoc(hugeZoomRaw);
check('parseDoc drops a zoom above 10', hugeZoom !== null && hugeZoom.viewport === undefined);

const infXRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [],
  edges: [],
  viewport: { x: Number.POSITIVE_INFINITY, y: 0, zoom: 1 },
});
const infX = parseDoc(infXRaw);
check('parseDoc drops a non-finite viewport x', infX !== null && infX.viewport === undefined);

console.log('parseDoc graph hardening:');
const craftedRaw = JSON.stringify({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [
    { id: 'sineSource-1', position: { x: 0, y: 0 }, data: { blockType: 'sineSource', params: { frequency: 1000 } } },
    { id: 'sineSource-1', position: { x: 5, y: 5 }, data: { blockType: 'gain', params: { gainDb: 3 } } },
    { id: 'ghost-9', position: { x: 9, y: 9 }, data: { blockType: 'notABlock', params: {} } },
    { id: 'gain-2', position: { x: 20, y: 20 }, data: { blockType: 'gain', params: { gainDb: 6 } } },
  ],
  edges: [
    { id: 'e-1', source: 'sineSource-1', sourceHandle: 'signal', target: 'gain-2', targetHandle: 'in' },
    { id: 'e-2', source: 'ghost-9', sourceHandle: 'signal', target: 'gain-2', targetHandle: 'in' },
    { id: 'e-3', source: 'sineSource-1', sourceHandle: 'signal', target: 'missing-4', targetHandle: 'in' },
    { id: 'e-4', source: 'sineSource-1', sourceHandle: 'signal', target: 'gain-2', targetHandle: '' },
    { id: 'e-5', source: 'sineSource-1', sourceHandle: 'signal', target: 'gain-2', targetHandle: 7 },
  ],
});
const crafted = parseDoc(craftedRaw);
check('parseDoc keeps first of duplicate node ids', crafted?.nodes.length === 2);
check('parseDoc keeps first duplicate with original type', crafted?.nodes[0].data.blockType === 'sineSource');
check('parseDoc drops unknown block types', crafted?.nodes.every((n) => n.data.blockType !== 'notABlock') === true);
check(
  'parseDoc drops dangling and unhandle-typed edges',
  crafted !== null && crafted.edges.length === 1 && crafted.edges[0].id === 'e-1',
  JSON.stringify(crafted?.edges.map((e) => e.id)),
);
check('parseDoc maxIdCounter scans kept ids only', crafted !== null && maxIdCounter(crafted) === 2);

console.log('export/import round-trip:');
const exportDoc = {
  version: 1,
  settings: { sampleRate: 50000, duration: 0.05 },
  nodes: [
    {
      id: 'sineSource-1',
      position: { x: 5, y: 10 },
      data: { blockType: 'sineSource', name: 'Carrier', params: { frequency: 1000, amplitude: 1.5, phase: 0 } },
    },
    {
      id: 'amModulator-2',
      position: { x: 200, y: 50 },
      data: { blockType: 'amModulator', params: { modulationIndex: 0.8, peakNormalize: false } },
    },
    { id: 'fft-3', position: { x: 400, y: 50 }, data: { blockType: 'fft', params: { size: '2048' } } },
  ],
  edges: [
    { id: 'e-1', source: 'sineSource-1', sourceHandle: 'signal', target: 'amModulator-2', targetHandle: 'carrier' },
    { id: 'e-2', source: 'amModulator-2', sourceHandle: 'signal', target: 'fft-3', targetHandle: 'signal' },
  ],
};
const reparsed = parseDoc(JSON.stringify(exportDoc, null, 2));
check('round-trip: stringify/parse succeeds', reparsed !== null);
check('round-trip: keeps all nodes', reparsed?.nodes.length === 3);
check('round-trip: keeps all edges', reparsed?.edges.length === 2);
check(
  'round-trip: keeps settings',
  reparsed?.settings.sampleRate === 50000 && reparsed?.settings.duration === 0.05,
);
check('round-trip: keeps node name', reparsed?.nodes[0].data.name === 'Carrier');
check('round-trip: keeps boolean param', reparsed?.nodes[1].data.params.peakNormalize === false);
check('round-trip: keeps string param', reparsed?.nodes[2].data.params.size === '2048');
check('round-trip: maxIdCounter = 3', reparsed !== null && maxIdCounter(reparsed) === 3);

console.log('writeDoc error handling:');
{
  const prevStorage = (globalThis as unknown as { localStorage?: unknown }).localStorage;
  (globalThis as unknown as { localStorage?: unknown }).localStorage = {
    setItem: () => {
      throw new Error('QuotaExceeded');
    },
  };
  const quotaOk = writeDoc(exportDoc as unknown as PersistedDoc);
  (globalThis as unknown as { localStorage?: unknown }).localStorage = prevStorage;
  check('writeDoc catches quota errors and returns false', quotaOk === false);
}

console.log('FM modulator:');
check('fmModulator registered', getBlock('fmModulator') !== undefined);
function runFm(deviation: number, carrierPhase = 0, carrierAmp = 1): Float32Array {
  const nodes: EngineNode[] = [
    { id: 'c', type: 'sineSource', params: { ...defaultParams('sineSource'), phase: carrierPhase, amplitude: carrierAmp } },
    { id: 'msg', type: 'sineSource', params: { ...defaultParams('sineSource'), frequency: 100 } },
    { id: 'fm', type: 'fmModulator', params: { ...defaultParams('fmModulator'), deviation } },
  ];
  const edges: EngineEdge[] = [
    { id: 'e1', source: 'c', sourceHandle: 'signal', target: 'fm', targetHandle: 'carrier' },
    { id: 'e2', source: 'msg', sourceHandle: 'signal', target: 'fm', targetHandle: 'message' },
  ];
  return evaluate(nodes, edges, ctx).results.fm.signal.samples;
}

const carrierOnly = evaluate(
  [{ id: 'c', type: 'sineSource', params: defaultParams('sineSource') }],
  [],
  ctx,
).results.c.signal.samples;
const fmZero = runFm(0);
let fmZeroErr = 0;
for (let i = 0; i < carrierOnly.length; i++) {
  fmZeroErr = Math.max(fmZeroErr, Math.abs(fmZero[i] - carrierOnly[i]));
}
check('FM deviation 0 reproduces carrier', fmZeroErr < 1e-6, `maxErr=${fmZeroErr}`);
let fmZeroImag = 0;
for (let i = 1; i < fmZero.length; i += 2) fmZeroImag = Math.max(fmZeroImag, Math.abs(fmZero[i]));
check('FM real-input output has zero imaginary part', fmZeroImag === 0, `maxImag=${fmZeroImag}`);

const fmSig = runFm(1000);
let fmErr = 0;
for (let i = 0; i < fmSig.length; i += 2) {
  const t = i / 2 / ctx.sampleRate;
  const integral = (1 - Math.cos(2 * Math.PI * 100 * t)) / (2 * Math.PI * 100);
  const expected = Math.sin(2 * Math.PI * 1000 * t + 2 * Math.PI * 1000 * integral);
  fmErr = Math.max(fmErr, Math.abs(fmSig[i] - expected));
}
check('FM samples match closed form (beta=10)', fmErr < 1e-3, `maxErr=${fmErr}`);

const fm90 = runFm(1000, 90);
let fm90Err = 0;
for (let i = 0; i < fm90.length; i += 2) {
  const t = i / 2 / ctx.sampleRate;
  const integral = (1 - Math.cos(2 * Math.PI * 100 * t)) / (2 * Math.PI * 100);
  const expected = Math.sin(2 * Math.PI * 1000 * t + Math.PI / 2 + 2 * Math.PI * 1000 * integral);
  fm90Err = Math.max(fm90Err, Math.abs(fm90[i] - expected));
}
check('FM honors carrier phase 90°', fm90Err < 1e-3, `maxErr=${fm90Err}`);

const carrierOnlyHalf = evaluate(
  [{ id: 'c', type: 'sineSource', params: { ...defaultParams('sineSource'), amplitude: 0.5 } }],
  [],
  ctx,
).results.c.signal.samples;
const fmZeroHalf = runFm(0, 0, 0.5);
let fmHalfErr = 0;
for (let i = 0; i < carrierOnlyHalf.length; i++) {
  fmHalfErr = Math.max(fmHalfErr, Math.abs(fmZeroHalf[i] - carrierOnlyHalf[i]));
}
check('FM estimates non-unit carrier amplitude (dev 0 reproduces 0.5 V carrier)', fmHalfErr < 1e-6, `maxErr=${fmHalfErr}`);

const fmPartial = evaluate(
  [{ id: 'fm', type: 'fmModulator', params: defaultParams('fmModulator') }],
  [],
  ctx,
).results.fm;
check('FM missing inputs returns {}', fmPartial !== undefined && Object.keys(fmPartial).length === 0);

const fmBlock = getBlock('fmModulator')!;
function runFmComplex(carrierRe: Float32Array, carrierIm: Float32Array, message: Float32Array, deviation: number): Signal {
  const n = carrierRe.length;
  const c = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    c[i * 2] = carrierRe[i];
    c[i * 2 + 1] = carrierIm[i];
  }
  return fmBlock.process(
    { carrier: { samples: c, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate, complex: true }, message: fmSignal(message) },
    { ...defaultParams('fmModulator'), deviation },
    ctx,
  ).signal as Signal;
}

{
  const fmN2 = 2000;
  const w = (2 * Math.PI * 1000) / ctx.sampleRate;
  const carRe = new Float32Array(fmN2);
  const carIm = new Float32Array(fmN2);
  for (let i = 0; i < fmN2; i++) {
    carRe[i] = Math.sin(w * i);
    carIm[i] = -Math.cos(w * i);
  }
  const msg = new Float32Array(fmN2 * 2);
  const fmMsg = new Float32Array(fmN2 * 2);
  for (let i = 0; i < fmN2; i++) fmMsg[i * 2] = Math.sin(2 * Math.PI * 100 * (i / ctx.sampleRate));
  const fmC0 = runFmComplex(carRe, carIm, msg, 0);
  let dev0Err = 0;
  let dev0Flag = 0;
  for (let i = 0; i < fmN2; i++) {
    dev0Err = Math.max(dev0Err, Math.abs(fmC0.samples[i * 2] - carRe[i]), Math.abs(fmC0.samples[i * 2 + 1] - carIm[i]));
    if (fmC0.samples[i * 2 + 1] !== 0) dev0Flag++;
  }
  check('FM complex carrier: deviation 0 reproduces analytic carrier', dev0Err < 1e-5, `maxErr=${dev0Err}`);
  check('FM complex carrier: deviation 0 keeps quadrature (imag nonzero)', dev0Flag > 0);
  check('FM complex carrier: output flagged complex', fmC0.complex === true);

  const fmReal = runFmBlock(sineBuf(1000, 1, 0, fmN2), fmMsg, 1000);
  const fmComp = runFmComplex(carRe, carIm, fmMsg, 1000);
  let realPathErr = 0;
  for (let i = 0; i < fmN2; i++) realPathErr = Math.max(realPathErr, Math.abs(fmComp.samples[i * 2] - fmReal[i * 2]));
  check('FM complex path: real part matches real-input path', realPathErr < 1e-6, `maxErr=${realPathErr}`);

  let qErr = 0;
  for (let i = 0; i < fmN2; i++) {
    const t = i / ctx.sampleRate;
    const integral = (1 - Math.cos(2 * Math.PI * 100 * t)) / (2 * Math.PI * 100);
    const expectedRe = Math.sin(2 * Math.PI * 1000 * t + 2 * Math.PI * 1000 * integral);
    const expectedIm = -Math.cos(2 * Math.PI * 1000 * t + 2 * Math.PI * 1000 * integral);
    qErr = Math.max(qErr, Math.abs(fmComp.samples[i * 2] - expectedRe), Math.abs(fmComp.samples[i * 2 + 1] - expectedIm));
  }
  check('FM complex carrier: both components match closed form (beta=10)', qErr < 1e-3, `maxErr=${qErr}`);
}

const fmN = Math.round(ctx.sampleRate * ctx.duration);
function fmSignal(samples: Float32Array): Signal {
  return { samples, sampleRate: ctx.sampleRate, duration: (samples.length >> 1) / ctx.sampleRate };
}
function runFmBlock(carrier: Float32Array, message: Float32Array, deviation: number): Float32Array {
  const out = fmBlock.process(
    { carrier: fmSignal(carrier), message: fmSignal(message) },
    { ...defaultParams('fmModulator'), deviation },
    ctx,
  );
  return (out.signal as Signal).samples;
}
function sineBuf(freq: number, amp: number, phaseDeg: number, len: number): Float32Array {
  const buf = new Float32Array(len * 2);
  const w = (2 * Math.PI * freq) / ctx.sampleRate;
  const phase = (phaseDeg * Math.PI) / 180;
  for (let i = 0; i < len; i++) buf[i * 2] = amp * Math.sin(w * i + phase);
  return buf;
}

const fmSilentMsg = new Float32Array(fmN * 2);
let fmSweepFails = 0;
let fmSweepWorst = 0;
for (let deg = 0; deg < 360; deg++) {
  const carrier = sineBuf(1000, 1, deg, fmN);
  const out = runFmBlock(carrier, fmSilentMsg, 0);
  let err = 0;
  for (let i = 0; i < out.length; i++) err = Math.max(err, Math.abs(out[i] - carrier[i]));
  fmSweepWorst = Math.max(fmSweepWorst, err);
  if (err >= 1e-5) fmSweepFails++;
}
check(
  'FM phase sweep: deviation-0 identity at all 360 phases (1 kHz)',
  fmSweepFails === 0,
  `fails=${fmSweepFails} worst=${fmSweepWorst}`,
);

const fm1005Out = runFmBlock(sineBuf(1005, 1, 0, fmN), fmSilentMsg, 0);
let fm1005BestK = -1;
let fm1005BestC = -1;
for (let k = 35; k <= 45; k++) {
  const fk = (k * ctx.sampleRate) / (2 * fmN);
  let re = 0;
  let im = 0;
  for (let s = 0; s < fmN; s++) {
    const ph = (2 * Math.PI * fk * s) / ctx.sampleRate;
    re += fm1005Out[s * 2] * Math.cos(ph);
    im -= fm1005Out[s * 2] * Math.sin(ph);
  }
  const c = re * re + im * im;
  if (c > fm1005BestC) {
    fm1005BestC = c;
    fm1005BestK = k;
  }
}
const fm1005Est = (fm1005BestK * ctx.sampleRate) / (2 * fmN);
check(
  'FM non-bin-centered 1005 Hz: estimated frequency within Fs/n',
  Math.abs(fm1005Est - 1005) <= ctx.sampleRate / fmN,
  `est=${fm1005Est}`,
);

let fmDegOk = true;
for (const len of [1, 2]) {
  const msg = sineBuf(100, 0.5, 0, len);
  const carriers = [sineBuf(1000, 1, 0, len), sineBuf(1000, 1, 90, len), sineBuf(1000, 1, 180, len), new Float32Array(len * 2)];
  for (const carrier of carriers) {
    for (const dev of [0, 5000]) {
      const out = runFmBlock(carrier, msg, dev);
      if (out.length !== len * 2) fmDegOk = false;
      for (let i = 0; i < out.length; i++) if (!Number.isFinite(out[i])) fmDegOk = false;
    }
  }
}
check('FM n=1/n=2 carriers produce finite output', fmDegOk);

console.log('multiply + gain blocks:');
check('multiply registered', getBlock('multiply') !== undefined);
check('gain registered', getBlock('gain') !== undefined);
const mgNodes: EngineNode[] = [
  { id: 'c', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'msg', type: 'sineSource', params: { ...defaultParams('sineSource'), frequency: 100, amplitude: 0.5 } },
  { id: 'mul', type: 'multiply', params: {} },
  { id: 'g6', type: 'gain', params: { ...defaultParams('gain'), gainDb: 6 } },
];
const mgEdges: EngineEdge[] = [
  { id: 'g1', source: 'c', sourceHandle: 'signal', target: 'mul', targetHandle: 'a' },
  { id: 'g2', source: 'msg', sourceHandle: 'signal', target: 'mul', targetHandle: 'b' },
  { id: 'g3', source: 'mul', sourceHandle: 'signal', target: 'g6', targetHandle: 'in' },
];
const mgEval = evaluate(mgNodes, mgEdges, ctx);
check('multiply/gain graph no errors', Object.keys(mgEval.errors).length === 0, JSON.stringify(mgEval.errors));
const mulOut = mgEval.results.mul?.signal?.samples;
let mulDev = 0;
if (mulOut) {
  for (let i = 0; i < mulOut.length; i += 2) {
    const t = i / 2 / ctx.sampleRate;
    mulDev = Math.max(mulDev, Math.abs(mulOut[i] - Math.sin(2 * Math.PI * 1000 * t) * 0.5 * Math.sin(2 * Math.PI * 100 * t)));
  }
}
check('multiply is sample-wise product', mulDev < 1e-5, `maxDev=${mulDev}`);
const g6Out = mgEval.results.g6?.signal?.samples;
const lin6 = Math.pow(10, 6 / 20);
let g6Dev = 0;
if (g6Out && mulOut) {
  for (let i = 0; i < g6Out.length; i++) {
    g6Dev = Math.max(g6Dev, Math.abs(g6Out[i] - mulOut[i] * lin6));
  }
}
check('gain 6 dB scales by 10^(6/20)', g6Dev < 1e-5, `maxDev=${g6Dev}`);
const gPartial = evaluate([{ id: 'g0', type: 'gain', params: defaultParams('gain') }], [], ctx).results.g0;
check('gain missing input returns {}', gPartial !== undefined && Object.keys(gPartial).length === 0);

console.log('lowpass filter:');
check('lowpassFilter registered', getBlock('lowpassFilter') !== undefined);
const lpFilterParams = { ...defaultParams('lowpassFilter'), cutoff: 4000, taps: 63, window: 'hann' };
const lpNodes: EngineNode[] = [
  { id: 'c', type: 'sineSource', params: { ...defaultParams('sineSource'), frequency: 500 } },
  { id: 'h', type: 'sineSource', params: { ...defaultParams('sineSource'), frequency: 20000 } },
  { id: 'add', type: 'add', params: {} },
  { id: 'lp', type: 'lowpassFilter', params: lpFilterParams },
];
const lpEdges: EngineEdge[] = [
  { id: 'l1', source: 'c', sourceHandle: 'signal', target: 'add', targetHandle: 'a' },
  { id: 'l2', source: 'h', sourceHandle: 'signal', target: 'add', targetHandle: 'b' },
  { id: 'l3', source: 'add', sourceHandle: 'signal', target: 'lp', targetHandle: 'in' },
];
const lpEval = evaluate(lpNodes, lpEdges, ctx);
check('lowpass graph no errors', Object.keys(lpEval.errors).length === 0, JSON.stringify(lpEval.errors));
function lpTone(freq: number): Signal {
  const samples = new Float32Array(4000);
  for (let i = 0; i < 2000; i++) samples[i * 2] = Math.sin(2 * Math.PI * freq * (i / ctx.sampleRate));
  return { samples, sampleRate: ctx.sampleRate, duration: 2000 / ctx.sampleRate };
}
function runLp(tone: Signal): Signal {
  return getBlock('lowpassFilter')!.process({ in: tone }, lpFilterParams, ctx).signal as Signal;
}
const edgeN = 200;
const lpPassIn = lpTone(500);
const lpPassOut = runLp(lpPassIn);
let lpPassDev = 0;
for (let i = edgeN * 2; i < lpPassOut.samples.length - edgeN * 2; i += 2) {
  lpPassDev = Math.max(lpPassDev, Math.abs(lpPassOut.samples[i] - lpPassIn.samples[i]));
}
check('lowpass: 500 Hz tone in passband preserved (tol 0.05)', lpPassDev < 0.05, `maxDev=${lpPassDev}`);
const lpStopOut = runLp(lpTone(20000));
let lpStopPeak = 0;
for (let i = edgeN * 2; i < lpStopOut.samples.length - edgeN * 2; i += 2) {
  lpStopPeak = Math.max(lpStopPeak, Math.abs(lpStopOut.samples[i]));
}
check('lowpass: 20 kHz tone (5x cutoff) attenuated < 5%', lpStopPeak < 0.05, `peak=${lpStopPeak}`);
const lpDirectSamples = new Float32Array(4000);
for (let i = 0; i < 2000; i++) lpDirectSamples[i * 2] = 1;
const lpDirect = getBlock('lowpassFilter')!.process(
  { in: { samples: lpDirectSamples, sampleRate: 100000, duration: 0.02 } },
  { ...defaultParams('lowpassFilter'), cutoff: 4000 },
  ctx,
);
const dcSig = lpDirect.signal && !isSpectrum(lpDirect.signal) ? lpDirect.signal.samples : undefined;
let dcDev = 0;
if (dcSig) {
  for (let i = 600; i < dcSig.length - 600; i += 2) dcDev = Math.max(dcDev, Math.abs(dcSig[i] - 1));
}
check('lowpass: DC gain ~1 in steady state', dcDev < 0.01, `maxDev=${dcDev}`);
check('lowpass: cutoff >= Nyquist is passthrough', (() => {
  const out = getBlock('lowpassFilter')!.process(
    { in: { samples: new Float32Array([1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0]), sampleRate: 100000, duration: 7e-5 } },
    { ...defaultParams('lowpassFilter'), cutoff: 60000 },
    ctx,
  );
  const s = out.signal && !isSpectrum(out.signal) ? out.signal.samples : undefined;
  return !!s && s.length === 14 && s[0] === 1 && s[12] === 7;
})());
const lpPartial = evaluate([{ id: 'lp0', type: 'lowpassFilter', params: defaultParams('lowpassFilter') }], [], ctx).results.lp0;
check('lowpass missing input returns {}', lpPartial !== undefined && Object.keys(lpPartial).length === 0);

console.log('lowpass impulse centering + fc gain:');
{
  const lpN = 4000;
  const impulseIn = new Float32Array(lpN * 2);
  impulseIn[lpN] = 1;
  const impulseOut = getBlock('lowpassFilter')!.process(
    { in: { samples: impulseIn, sampleRate: ctx.sampleRate, duration: lpN / ctx.sampleRate } },
    { ...defaultParams('lowpassFilter'), cutoff: 10000, taps: 31, window: 'rectangular' },
    ctx,
  ).signal as Signal;
  let lpPeakIdx = -1;
  let lpPeakVal = 0;
  for (let i = 0; i < lpN; i++) {
    if (Math.abs(impulseOut.samples[i * 2]) > lpPeakVal) {
      lpPeakVal = Math.abs(impulseOut.samples[i * 2]);
      lpPeakIdx = i;
    }
  }
  check('lowpass impulse peak lands on input sample (zero group delay)', lpPeakIdx === lpN / 2, `peak at ${lpPeakIdx}, expect ${lpN / 2}`);

  function goertzelAmp(x: Float32Array, freq: number): number {
    const k = (2 * Math.PI * freq) / ctx.sampleRate;
    const c = 2 * Math.cos(k);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < x.length; i++) {
      const s0 = x[i] + c * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const re = s1 - s2 * Math.cos(k);
    const im = s2 * Math.sin(k);
    return (2 / x.length) * Math.hypot(re, im);
  }
  function realSegment(sig: Signal, from: number, to: number): Float32Array {
    const out = new Float32Array(to - from);
    for (let i = from; i < to; i++) out[i - from] = sig.samples[i * 2];
    return out;
  }
  const fcTone = lpTone(4000);
  const fcOut = runLp(fcTone);
  const edgeN2 = 300;
  const inSeg = realSegment(fcTone, edgeN2, 2000 - edgeN2);
  const outSeg = realSegment(fcOut, edgeN2, 2000 - edgeN2);
  const fcGain = goertzelAmp(outSeg, 4000) / goertzelAmp(inSeg, 4000);
  check('lowpass gain at cutoff is 0.5 (-6 dB)', Math.abs(fcGain - 0.5) < 0.05, `gain=${fcGain.toFixed(4)}`);
}

console.log('square source:');
check('squareSource registered', getBlock('squareSource') !== undefined);
const squareNodes: EngineNode[] = [
  { id: 'sq', type: 'squareSource', params: defaultParams('squareSource') },
];
const sqSig = evaluate(squareNodes, [], ctx).results.sq.signal.samples;
let sqErr = 0;
for (let s = 0; s < 200; s++) {
  const expected = s % 100 < 50 ? 1 : -1;
  sqErr = Math.max(sqErr, Math.abs(sqSig[s * 2] - expected));
}
check('square 50% duty is ±1 V at 1 kHz', sqErr < 1e-6, `maxErr=${sqErr}`);
let sqImagZero = true;
for (let i = 1; i < sqSig.length; i += 2) if (sqSig[i] !== 0) sqImagZero = false;
check('square source imaginary part is all zero', sqImagZero);

const sq25 = evaluate(
  [{ id: 'sq', type: 'squareSource', params: { ...defaultParams('squareSource'), duty: 25, amplitude: 0.5 } }],
  [],
  ctx,
).results.sq.signal.samples;
let sq25Err = 0;
for (let s = 0; s < 200; s++) {
  const expected = s % 100 < 25 ? 0.5 : -0.5;
  sq25Err = Math.max(sq25Err, Math.abs(sq25[s * 2] - expected));
}
check('square 25% duty honors amp=0.5', sq25Err < 1e-6, `maxErr=${sq25Err}`);

const sqPhase = evaluate(
  [{ id: 'sq', type: 'squareSource', params: { ...defaultParams('squareSource'), phase: 180 } }],
  [],
  ctx,
).results.sq.signal.samples;
let sqPhErr = 0;
for (let s = 0; s < 200; s++) {
  const expected = s % 100 < 50 ? -1 : 1;
  sqPhErr = Math.max(sqPhErr, Math.abs(sqPhase[s * 2] - expected));
}
check('square phase 180° inverts polarity', sqPhErr < 1e-6, `maxErr=${sqPhErr}`);

const sqClamp = evaluate(
  [{ id: 'sq', type: 'squareSource', params: { ...defaultParams('squareSource'), duty: 0 } }],
  [],
  ctx,
).results.sq.signal.samples;
let sqClampOk = true;
for (let i = 0; i < sqClamp.length; i += 2) {
  if (sqClamp[i] !== -1) sqClampOk = false;
}
check('square duty 0% sits at -amp', sqClampOk);

const sq100 = evaluate(
  [{ id: 'sq', type: 'squareSource', params: { ...defaultParams('squareSource'), duty: 100 } }],
  [],
  ctx,
).results.sq.signal.samples;
let sq100Ok = true;
for (let i = 0; i < sq100.length; i += 2) {
  if (sq100[i] !== 1) sq100Ok = false;
}
check('square duty 100% sits at +amp', sq100Ok);

console.log('AWGN noise source:');
check('noiseSource registered', getBlock('noiseSource') !== undefined);
const noiseDef = getBlock('noiseSource')!;
const noiseParams = (sigma: number, seed: number) => ({ ...defaultParams('noiseSource'), sigma, seed });
const noiseA = noiseDef.process({}, noiseParams(0.3, 1), ctx).signal;
const noiseB = noiseDef.process({}, noiseParams(0.3, 1), ctx).signal;
const noiseC = noiseDef.process({}, noiseParams(0.3, 2), ctx).signal;
const sigA = noiseA && !isSpectrum(noiseA) ? noiseA.samples : undefined;
const sigB = noiseB && !isSpectrum(noiseB) ? noiseB.samples : undefined;
const sigC = noiseC && !isSpectrum(noiseC) ? noiseC.samples : undefined;
check('AWGN output length = 2000 samples', sigA?.length === 4000);
check('AWGN deterministic for identical params', (() => {
  if (!sigA || !sigB) return false;
  for (let i = 0; i < sigA.length; i++) if (sigA[i] !== sigB[i]) return false;
  return true;
})());
check('AWGN different seeds produce different buffers', (() => {
  if (!sigA || !sigC) return false;
  for (let i = 0; i < sigA.length; i++) if (sigA[i] !== sigC[i]) return true;
  return false;
})());
const noiseZero = noiseDef.process({}, noiseParams(0, 1), ctx).signal;
const sigZero = noiseZero && !isSpectrum(noiseZero) ? noiseZero.samples : undefined;
let zeroOk = sigZero?.length === 4000;
if (sigZero) {
  for (let i = 0; i < sigZero.length; i++) if (sigZero[i] !== 0) zeroOk = false;
}
check('AWGN sigma 0 produces all-zero samples', zeroOk === true);
let noiseMean = 0;
let noiseStd = 0;
if (sigA) {
  for (let i = 0; i < sigA.length; i += 2) noiseMean += sigA[i];
  noiseMean /= sigA.length / 2;
  for (let i = 0; i < sigA.length; i += 2) noiseStd += (sigA[i] - noiseMean) ** 2;
  noiseStd = Math.sqrt(noiseStd / (sigA.length / 2));
}
check('AWGN sample mean ~0 (sigma 0.3)', Math.abs(noiseMean) < 0.05, `mean=${noiseMean.toFixed(4)}`);
check('AWGN sample stddev ~0.3 (sigma 0.3)', Math.abs(noiseStd - 0.3) < 0.05, `std=${noiseStd.toFixed(4)}`);

console.log('AWGN channel block:');
check('awgn registered', getBlock('awgn') !== undefined);
const awgnDef = getBlock('awgn')!;
const awgnParams = (sigma: number, seed: number) => ({ ...defaultParams('awgn'), sigma, seed });
const awgnIn: Signal = { samples: new Float32Array(4000), sampleRate: ctx.sampleRate, duration: 0.02 };
for (let i = 0; i < 2000; i++) {
  awgnIn.samples[i * 2] = Math.sin(2 * Math.PI * 1000 * (i / ctx.sampleRate));
}
const awgnOut = awgnDef.process({ in: awgnIn }, awgnParams(0.3, 1), ctx).signal;
const awgnSig = awgnOut && !isSpectrum(awgnOut) ? awgnOut.samples : undefined;
check('AWGN channel output length/rate follow input', awgnSig?.length === 4000 && awgnOut?.sampleRate === ctx.sampleRate && awgnOut?.duration === 0.02);
check('AWGN channel missing input returns {}', Object.keys(awgnDef.process({}, awgnParams(0.3, 1), ctx)).length === 0);
check('AWGN channel deterministic for identical params', (() => {
  const b = awgnDef.process({ in: awgnIn }, awgnParams(0.3, 1), ctx).signal;
  if (!awgnSig || !b) return false;
  for (let i = 0; i < awgnSig.length; i++) if (awgnSig[i] !== b.samples[i]) return false;
  return true;
})());
check('AWGN channel different seeds differ', (() => {
  const c = awgnDef.process({ in: awgnIn }, awgnParams(0.3, 2), ctx).signal;
  if (!awgnSig || !c) return false;
  for (let i = 0; i < awgnSig.length; i++) if (awgnSig[i] !== c.samples[i]) return true;
  return false;
})());
const awgnZero = awgnDef.process({ in: awgnIn }, awgnParams(0, 1), ctx).signal;
let awgnZeroOk = awgnZero?.samples.length === 4000;
if (awgnZero) {
  for (let i = 0; i < awgnZero.samples.length; i++) if (awgnZero.samples[i] !== awgnIn.samples[i]) awgnZeroOk = false;
}
check('AWGN channel sigma 0 is exact passthrough', awgnZeroOk === true);
let awgnErrMean = 0;
let awgnErrStd = 0;
if (awgnSig) {
  for (let i = 0; i < awgnSig.length; i += 2) awgnErrMean += awgnSig[i] - awgnIn.samples[i];
  awgnErrMean /= awgnSig.length / 2;
  for (let i = 0; i < awgnSig.length; i += 2) awgnErrStd += (awgnSig[i] - awgnIn.samples[i] - awgnErrMean) ** 2;
  awgnErrStd = Math.sqrt(awgnErrStd / (awgnSig.length / 2));
}
check('AWGN channel noise mean ~0 (sigma 0.3)', Math.abs(awgnErrMean) < 0.05, `mean=${awgnErrMean.toFixed(4)}`);
check('AWGN channel noise stddev ~sigma (0.3)', Math.abs(awgnErrStd - 0.3) < 0.05, `std=${awgnErrStd.toFixed(4)}`);

console.log('phase noise block:');
check('phaseNoise registered', getBlock('phaseNoise') !== undefined);
const pnDef = getBlock('phaseNoise')!;
const pnParams = (sigma: number, seed: number) => ({ ...defaultParams('phaseNoise'), sigma, seed });
const pnOut = pnDef.process({ in: awgnIn }, pnParams(0, 1), ctx).signal;
let pnZeroOk = pnOut?.samples.length === 4000;
if (pnOut) {
  for (let i = 0; i < pnOut.samples.length; i++) if (pnOut.samples[i] !== awgnIn.samples[i]) pnZeroOk = false;
}
check('phase noise sigma 0 is exact passthrough', pnZeroOk === true);
check('phase noise missing input returns {}', Object.keys(pnDef.process({}, pnParams(1, 1), ctx)).length === 0);
const pnSmall = pnDef.process({ in: awgnIn }, pnParams(1, 1), ctx).signal;
const pnSmall2 = pnDef.process({ in: awgnIn }, pnParams(1, 1), ctx).signal;
check('phase noise deterministic for identical params', (() => {
  if (!pnSmall || !pnSmall2) return false;
  for (let i = 0; i < pnSmall.samples.length; i++) if (pnSmall.samples[i] !== pnSmall2.samples[i]) return false;
  return true;
})());
check('phase noise different seeds differ', (() => {
  const c = pnDef.process({ in: awgnIn }, pnParams(1, 2), ctx).signal;
  if (!pnSmall || !c) return false;
  for (let i = 0; i < pnSmall.samples.length; i++) if (pnSmall.samples[i] !== c.samples[i]) return true;
  return false;
})());
check('phase noise first sample untouched (phi 0)', pnSmall?.samples[0] === awgnIn.samples[0]);
let pnPeak = 0;
let pnRms = 0;
if (pnSmall) {
  for (let i = 0; i < pnSmall.samples.length; i += 2) {
    pnPeak = Math.max(pnPeak, Math.abs(pnSmall.samples[i]));
    pnRms += pnSmall.samples[i] ** 2;
  }
  pnRms = Math.sqrt(pnRms / (pnSmall.samples.length / 2));
}
check('phase noise 1deg keeps tone peak ~1', Math.abs(pnPeak - 1) < 0.05, `peak=${pnPeak.toFixed(4)}`);
check('phase noise 1deg keeps tone rms ~0.707', Math.abs(pnRms - Math.SQRT1_2) < 0.05, `rms=${pnRms.toFixed(4)}`);
const dcSamples = new Float32Array(4000);
for (let i = 0; i < 2000; i++) dcSamples[i * 2] = 0.5;
const dcIn: Signal = { samples: dcSamples, sampleRate: ctx.sampleRate, duration: 0.02 };
const dcOut = pnDef.process({ in: dcIn }, pnParams(10, 1), ctx).signal;
let dcOk = dcOut?.samples.length === 4000;
if (dcOut) {
  for (let i = 0; i < dcOut.samples.length; i += 2) if (Math.abs(dcOut.samples[i] - 0.5) > 1e-6) dcOk = false;
}
check('phase noise preserves pure DC exactly', dcOk === true);
const pnBig = pnDef.process({ in: awgnIn }, pnParams(20, 1), ctx).signal;
let pnBigDiff = 0;
if (pnBig) {
  for (let i = 0; i < pnBig.samples.length; i += 2) pnBigDiff = Math.max(pnBigDiff, Math.abs(pnBig.samples[i] - awgnIn.samples[i]));
}
check('phase noise 20deg visibly perturbs the tone', pnBigDiff > 0.3, `maxDiff=${pnBigDiff.toFixed(4)}`);
check('phase noise output stays real/bounded (peak <= ~1.05)', pnBig ? Math.max(...pnBig.samples) < 1.06 : false);

const noiseNodes: EngineNode[] = [
  { id: 'tone', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'noise', type: 'noiseSource', params: defaultParams('noiseSource') },
  { id: 'sum', type: 'add', params: {} },
  { id: 'graph', type: 'timeGraph', params: {} },
];
const noiseEdges: EngineEdge[] = [
  { id: 'nw1', source: 'tone', sourceHandle: 'signal', target: 'sum', targetHandle: 'a' },
  { id: 'nw2', source: 'noise', sourceHandle: 'signal', target: 'sum', targetHandle: 'b' },
  { id: 'nw3', source: 'sum', sourceHandle: 'signal', target: 'graph', targetHandle: 'signal' },
];
const noiseEval = evaluate(noiseNodes, noiseEdges, ctx);
check('noise graph no errors', Object.keys(noiseEval.errors).length === 0, JSON.stringify(noiseEval.errors));
check('noise graph output length = 2000 samples', noiseEval.results.sum?.signal?.samples.length === 4000);

console.log('ASK source:');
check('askSource registered', getBlock('askSource') !== undefined);
const askDef = getBlock('askSource')!;
check('askSource category is modulation', askDef.category === 'modulation');
check("askSource chord key is 'k'", askDef.key === 'k');
check('askSource is a pure source (no inputs)', askDef.inputs.length === 0);
check(
  'askSource single signal output on time domain',
  askDef.outputs.length === 1 &&
    askDef.outputs[0].key === 'signal' &&
    askDef.outputs[0].label === 'signal' &&
    askDef.outputs[0].domain === 'time',
);
const askDefaults = defaultParams('askSource');
check(
  'askSource default params sane',
  askDefaults.bitRate === 1000 &&
    askDefaults.amplitude === 1 &&
    askDefaults.levels === '2' &&
    askDefaults.seed === 1,
);
check('askSource has no carrierFreq param (complex baseband)', !('carrierFreq' in askDefaults));
const sameBuf = (a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined): boolean => {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
const askParams = (over: Record<string, ParamValue> = {}) => ({ ...askDefaults, ...over });
const askOut = (p: Record<string, ParamValue>, c: EngineContext = ctx): Signal | undefined => {
  const o = askDef.process({}, p, c).signal;
  return o && isSignal(o) ? o : undefined;
};
const askA = askOut(askParams());
const askB = askOut(askParams());
const askC = askOut(askParams({ seed: 2 }));
check('ASK deterministic for identical params', sameBuf(askA?.samples, askB?.samples));
check('ASK different seeds produce different buffers', !sameBuf(askA?.samples, askC?.samples));
check('ASK output length = 2N floats', askA !== undefined && askA.samples.length === 4000);
check(
  'ASK output rate/duration per engine contract',
  askA !== undefined && askA.sampleRate === ctx.sampleRate && askA.duration === 2000 / ctx.sampleRate,
);
check('ASK output is complex baseband (complex flag true)', askA !== undefined && askA.complex === true);
let askImagZero = true;
let askRealNonNeg = true;
let askAllFinite = true;
if (askA) {
  for (let i = 0; i < askA.samples.length; i++) {
    if (!Number.isFinite(askA.samples[i])) askAllFinite = false;
    if (i % 2 === 1 && askA.samples[i] !== 0) askImagZero = false;
    if (i % 2 === 0 && askA.samples[i] < 0) askRealNonNeg = false;
  }
}
check('ASK imag components exactly zero (unipolar amplitude lives on I)', askImagZero);
check('ASK real components non-negative (unipolar)', askRealNonNeg);
check('ASK all samples finite', askAllFinite);
{
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 1);
  const syms = symbolStream(1, Math.ceil(n / spb), 2);
  const expected = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    expected[i * 2] = (1 * syms[Math.floor(i / spb)]) / (2 - 1);
  }
  check('ASK levels=2 matches closed form exactly', sameBuf(askA?.samples, expected));
}
const ask4 = askOut(askParams({ levels: '4' }));
{
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 2);
  const syms = symbolStream(1, Math.ceil(n / spb), 4);
  const expected = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    expected[i * 2] = (1 * syms[Math.floor(i / spb)]) / (4 - 1);
  }
  check('ASK levels=4 matches closed form exactly', sameBuf(ask4?.samples, expected));
}
const askSymbolOk = (
  sig: Signal | undefined,
  spb: number,
  symbolCount: number,
  allowed: number[],
  amp: number,
): boolean => {
  if (!sig) return false;
  const found = new Set<number>();
  const nSamples = sig.samples.length >> 1;
  for (let k = 0; k < symbolCount; k++) {
    const end = Math.min((k + 1) * spb, nSamples);
    let match = -1;
    for (const lv of allowed) {
      let constant = true;
      for (let i = k * spb; i < end; i++) {
        if (sig.samples[i * 2 + 1] !== 0 || Math.abs(sig.samples[i * 2] - lv * amp) > 1e-6) {
          constant = false;
          break;
        }
      }
      if (constant) {
        match = lv;
        break;
      }
    }
    if (match < 0) return false;
    found.add(match);
  }
  return found.size === allowed.length;
};
check(
  'ASK levels=2 per-symbol value constant at {0, amp} and both occur (seed 1)',
  askSymbolOk(askA, 100, 20, [0, 1], 1),
);
check(
  'ASK levels=4 per-symbol value constant at {0, amp/3, 2amp/3, amp} and all occur (seed 1)',
  askSymbolOk(ask4, 200, 10, [0, 1 / 3, 2 / 3, 1], 1),
);
const ctxLowFs = { sampleRate: 2000, duration: 0.02 };
const askFast = askOut(askParams({ bitRate: 50000 }), ctxLowFs);
let askFastOk = askFast !== undefined && askFast.samples.length === 80;
if (askFast) {
  for (let i = 0; i < askFast.samples.length; i++) if (!Number.isFinite(askFast.samples[i])) askFastOk = false;
}
check('ASK spb clamps to 1 at Fs=2 kHz / bitRate=50 kHz (finite, correct length)', askFastOk);
const symsA = symbolStream(42, 64, 4);
const symsB = symbolStream(42, 64, 4);
const symsC = symbolStream(43, 64, 4);
check('symbolStream deterministic per seed', sameBuf(symsA, symsB));
check('symbolStream differs across seeds', !sameBuf(symsA, symsC));
let symsRangeOk = true;
for (let i = 0; i < symsA.length; i++) if (symsA[i] < 0 || symsA[i] >= 4) symsRangeOk = false;
check('symbolStream values within [0, levels)', symsRangeOk);
check(
  'samplesPerSymbol formula',
  samplesPerSymbol(100000, 1000, 1) === 100 &&
    samplesPerSymbol(100000, 1000, 2) === 200 &&
    samplesPerSymbol(100000, 2500, 2) === 80,
);
check('samplesPerSymbol clamps to at least 1', samplesPerSymbol(2000, 50000, 1) === 1 && samplesPerSymbol(2000, 50000, 2) === 1);
const askL3 = askOut(askParams({ levels: '3' }));
check('ASK levels 3 falls back to 2', sameBuf(askL3?.samples, askA?.samples));
const askL4num = askOut(askParams({ levels: 4 }));
check('ASK numeric levels 4 accepted like string', sameBuf(askL4num?.samples, ask4?.samples));
const askNr = askOut(askParams({ bitRate: Number.NaN }));
check('ASK NaN bitRate falls back to default', sameBuf(askNr?.samples, askA?.samples));
const askBr0 = askOut(askParams({ bitRate: 0 }));
check('ASK bitRate 0 falls back to default', sameBuf(askBr0?.samples, askA?.samples));
const askSeedNan = askOut(askParams({ seed: Number.NaN }));
check('ASK NaN seed falls back to 1', sameBuf(askSeedNan?.samples, askA?.samples));
const askSeedFrac = askOut(askParams({ seed: 1.5 }));
check('ASK non-integer seed falls back to 1', sameBuf(askSeedFrac?.samples, askA?.samples));
const askGraph = evaluate(
  [
    { id: 'ask', type: 'askSource', params: defaultParams('askSource') },
    { id: 'tg', type: 'timeGraph', params: {} },
  ],
  [{ id: 'ae1', source: 'ask', sourceHandle: 'signal', target: 'tg', targetHandle: 'signal' }],
  ctx,
);
check('ASK -> timeGraph no errors', Object.keys(askGraph.errors).length === 0, JSON.stringify(askGraph.errors));

console.log('PSK source:');
check('pskSource registered', getBlock('pskSource') !== undefined);
const pskDef = getBlock('pskSource')!;
check('pskSource category is modulation', pskDef.category === 'modulation');
check("pskSource chord key is 'p'", pskDef.key === 'p');
check('pskSource is a pure source (no inputs)', pskDef.inputs.length === 0);
check(
  'pskSource single signal output on time domain',
  pskDef.outputs.length === 1 &&
    pskDef.outputs[0].key === 'signal' &&
    pskDef.outputs[0].label === 'signal' &&
    pskDef.outputs[0].domain === 'time',
);
const pskDefaults = defaultParams('pskSource');
check(
  'pskSource default params sane',
  pskDefaults.bitRate === 1000 &&
    pskDefaults.amplitude === 1 &&
    pskDefaults.order === '2' &&
    pskDefaults.seed === 1,
);
check('pskSource has no carrierFreq param (complex baseband)', !('carrierFreq' in pskDefaults));
const pskParams = (over: Record<string, ParamValue> = {}) => ({ ...pskDefaults, ...over });
const pskOut = (p: Record<string, ParamValue>, c: EngineContext = ctx): Signal | undefined => {
  const o = pskDef.process({}, p, c).signal;
  return o && isSignal(o) ? o : undefined;
};
const pskA = pskOut(pskParams());
const pskB = pskOut(pskParams());
const pskC = pskOut(pskParams({ seed: 2 }));
check('PSK deterministic for identical params', sameBuf(pskA?.samples, pskB?.samples));
check('PSK different seeds produce different buffers', !sameBuf(pskA?.samples, pskC?.samples));
check('PSK output length = 2N floats', pskA !== undefined && pskA.samples.length === 4000);
check(
  'PSK output rate/duration per engine contract',
  pskA !== undefined && pskA.sampleRate === ctx.sampleRate && pskA.duration === 2000 / ctx.sampleRate,
);
check('PSK output is complex baseband (complex flag true)', pskA !== undefined && pskA.complex === true);
let pskAllFinite = true;
if (pskA) {
  for (let i = 0; i < pskA.samples.length; i++) {
    if (!Number.isFinite(pskA.samples[i])) pskAllFinite = false;
  }
}
check('PSK all samples finite', pskAllFinite);
{
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 1);
  const syms = symbolStream(1, Math.ceil(n / spb), 2);
  const expected = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const phi = (2 * Math.PI * syms[Math.floor(i / spb)]) / 2;
    expected[i * 2] = 1 * Math.cos(phi);
    expected[i * 2 + 1] = 1 * Math.sin(phi);
  }
  check('PSK order=2 matches closed form exactly', sameBuf(pskA?.samples, expected));
}
const psk4 = pskOut(pskParams({ order: '4' }));
{
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 2);
  const syms = symbolStream(1, Math.ceil(n / spb), 4);
  const expected = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const phi = (2 * Math.PI * syms[Math.floor(i / spb)]) / 4;
    expected[i * 2] = 1 * Math.cos(phi);
    expected[i * 2 + 1] = 1 * Math.sin(phi);
  }
  check('PSK order=4 matches closed form exactly', sameBuf(psk4?.samples, expected));
}
{
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1500, 1);
  const psk1500 = pskOut(pskParams({ bitRate: 1500 }));
  const syms = symbolStream(1, Math.ceil(n / spb), 2);
  const expected = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const phi = (2 * Math.PI * syms[Math.floor(i / spb)]) / 2;
    expected[i * 2] = 1 * Math.cos(phi);
    expected[i * 2 + 1] = 1 * Math.sin(phi);
  }
  check('PSK bitRate=1500 (spb=67) matches per-symbol closed form exactly', sameBuf(psk1500?.samples, expected));
}
const pskEnvelopeOk = (sig: Signal | undefined, amp: number): boolean => {
  if (!sig) return false;
  for (let i = 0; i < sig.samples.length; i += 2) {
    if (Math.abs(Math.hypot(sig.samples[i], sig.samples[i + 1]) - amp) > 1e-6) return false;
  }
  return true;
};
check('PSK order=2 constant envelope: |y| = amp at every sample', pskEnvelopeOk(pskA, 1));
check('PSK order=4 constant envelope: |y| = amp at every sample', pskEnvelopeOk(psk4, 1));
{
  const syms = symbolStream(1, 20, 2);
  let k = -1;
  for (let j = 1; j < 20; j++) if (syms[j - 1] === 0 && syms[j] === 1) { k = j; break; }
  let boundaryOk = k > 0;
  if (pskA && k > 0) {
    const b = k * 100;
    boundaryOk = boundaryOk && Math.abs(pskA.samples[b * 2] - Math.cos(Math.PI)) < 1e-6;
    boundaryOk = boundaryOk && Math.abs(pskA.samples[b * 2 + 1] - Math.sin(Math.PI)) < 1e-6;
    boundaryOk = boundaryOk && Math.abs(pskA.samples[(b + 5) * 2] - Math.cos(Math.PI)) < 1e-6;
    boundaryOk = boundaryOk && Math.abs(pskA.samples[(b + 5) * 2 + 1] - Math.sin(Math.PI)) < 1e-6;
  }
  check('PSK BPSK 0->1 boundary: the new symbol holds phase pi for its whole duration (-amp on I, ~0 on Q)', boundaryOk);
}
const pskFast2 = pskOut(pskParams({ bitRate: 50000 }), ctxLowFs);
let pskFast2Ok = pskFast2 !== undefined && pskFast2.samples.length === 80;
if (pskFast2) {
  for (let i = 0; i < pskFast2.samples.length; i++) if (!Number.isFinite(pskFast2.samples[i])) pskFast2Ok = false;
}
check('PSK spb clamps to 1 at Fs=2 kHz / bitRate=50 kHz, order 2 (finite, correct length)', pskFast2Ok);
const pskFast4 = pskOut(pskParams({ bitRate: 50000, order: '4' }), ctxLowFs);
let pskFast4Ok = pskFast4 !== undefined && pskFast4.samples.length === 80;
if (pskFast4) {
  for (let i = 0; i < pskFast4.samples.length; i++) if (!Number.isFinite(pskFast4.samples[i])) pskFast4Ok = false;
}
check('PSK spb clamps to 1 at Fs=2 kHz / bitRate=50 kHz, order 4 (finite, correct length)', pskFast4Ok);
const pskO3 = pskOut(pskParams({ order: '3' }));
check('PSK order 3 falls back to 2', sameBuf(pskO3?.samples, pskA?.samples));
const psk4num = pskOut(pskParams({ order: 4 }));
check('PSK numeric order 4 accepted like string', sameBuf(psk4num?.samples, psk4?.samples));
const pskNr = pskOut(pskParams({ bitRate: Number.NaN }));
check('PSK NaN bitRate falls back to default', sameBuf(pskNr?.samples, pskA?.samples));
const pskBr0 = pskOut(pskParams({ bitRate: 0 }));
check('PSK bitRate 0 falls back to default', sameBuf(pskBr0?.samples, pskA?.samples));
const pskSeedNan = pskOut(pskParams({ seed: Number.NaN }));
check('PSK NaN seed falls back to 1', sameBuf(pskSeedNan?.samples, pskA?.samples));
const pskSeedFrac = pskOut(pskParams({ seed: 1.5 }));
check('PSK non-integer seed falls back to 1', sameBuf(pskSeedFrac?.samples, pskA?.samples));
const pskGraph = evaluate(
  [
    { id: 'psk', type: 'pskSource', params: defaultParams('pskSource') },
    { id: 'tg', type: 'timeGraph', params: {} },
  ],
  [{ id: 'pe1', source: 'psk', sourceHandle: 'signal', target: 'tg', targetHandle: 'signal' }],
  ctx,
);
check('PSK -> timeGraph no errors', Object.keys(pskGraph.errors).length === 0, JSON.stringify(pskGraph.errors));

console.log('FSK source:');
check('fskSource registered', getBlock('fskSource') !== undefined);
const fskDef = getBlock('fskSource')!;
check('fskSource category is modulation', fskDef.category === 'modulation');
check("fskSource chord key is 'f'", fskDef.key === 'f');
check('fskSource is a pure source (no inputs)', fskDef.inputs.length === 0);
check(
  'fskSource single signal output on time domain',
  fskDef.outputs.length === 1 &&
    fskDef.outputs[0].key === 'signal' &&
    fskDef.outputs[0].label === 'signal' &&
    fskDef.outputs[0].domain === 'time',
);
const fskDefaults = defaultParams('fskSource');
check(
  'fskSource default params sane',
  fskDefaults.bitRate === 1000 &&
    fskDefaults.amplitude === 1 &&
    fskDefaults.spacing === 2000 &&
    fskDefaults.seed === 1,
);
check('fskSource has no carrierFreq param (complex baseband)', !('carrierFreq' in fskDefaults));
const fskParams = (over: Record<string, ParamValue> = {}) => ({ ...fskDefaults, ...over });
const fskOut = (p: Record<string, ParamValue>, c: EngineContext = ctx): Signal | undefined => {
  const o = fskDef.process({}, p, c).signal;
  return o && isSignal(o) ? o : undefined;
};
const fskA = fskOut(fskParams());
const fskB = fskOut(fskParams());
const fskC = fskOut(fskParams({ seed: 2 }));
check('FSK deterministic for identical params', sameBuf(fskA?.samples, fskB?.samples));
check('FSK different seeds produce different buffers', !sameBuf(fskA?.samples, fskC?.samples));
check('FSK output length = 2N floats', fskA !== undefined && fskA.samples.length === 4000);
check(
  'FSK output rate/duration per engine contract',
  fskA !== undefined && fskA.sampleRate === ctx.sampleRate && fskA.duration === 2000 / ctx.sampleRate,
);
check('FSK output is complex baseband (complex flag true)', fskA !== undefined && fskA.complex === true);
let fskAllFinite = true;
if (fskA) {
  for (let i = 0; i < fskA.samples.length; i++) {
    if (!Number.isFinite(fskA.samples[i])) fskAllFinite = false;
  }
}
check('FSK all samples finite', fskAllFinite);
check('FSK starts at phase 0: y[0] = (amp, 0)', fskA !== undefined && fskA.samples[0] === 1 && fskA.samples[1] === 0);
{
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 1);
  const syms = symbolStream(1, Math.ceil(n / spb), 2);
  const wLow = (2 * Math.PI * (-2000 / 2)) / ctx.sampleRate;
  const wHigh = (2 * Math.PI * (2000 / 2)) / ctx.sampleRate;
  const expected = new Float32Array(n * 2);
  let phi = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) phi += syms[Math.floor(i / spb)] === 1 ? wHigh : wLow;
    expected[i * 2] = 1 * Math.cos(phi);
    expected[i * 2 + 1] = 1 * Math.sin(phi);
  }
  check('FSK default params match continuous-phase baseband closed form exactly', sameBuf(fskA?.samples, expected));
}
{
  const n = 2000;
  let maxJump = 0;
  if (fskA) {
    for (let i = 1; i < n; i++) {
      const dre = fskA.samples[i * 2] - fskA.samples[(i - 1) * 2];
      const dim = fskA.samples[i * 2 + 1] - fskA.samples[(i - 1) * 2 + 1];
      maxJump = Math.max(maxJump, Math.hypot(dre, dim));
    }
  }
  const bound = (1.1 * 2 * Math.PI * 1000) / ctx.sampleRate;
  check(
    'FSK default params: every sample-to-sample complex jump within the single-step phase bound',
    maxJump <= bound,
    `max=${maxJump.toFixed(4)} bound=${bound.toFixed(4)}`,
  );
}
{
  const fskDiv = fskOut(fskParams({ spacing: 2500 }));
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 1);
  const syms = symbolStream(1, Math.ceil(n / spb), 2);
  const disc = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / spb);
    const f = syms[k] === 1 ? 1250 : -1250;
    const psi = (2 * Math.PI * f * (i - k * spb)) / ctx.sampleRate;
    disc[i * 2] = Math.cos(psi);
    disc[i * 2 + 1] = Math.sin(psi);
  }
  let maxDiff = 0;
  if (fskDiv) {
    for (let i = 0; i < n; i++) {
      const dre = fskDiv.samples[i * 2] - disc[i * 2];
      const dim = fskDiv.samples[i * 2 + 1] - disc[i * 2 + 1];
      maxDiff = Math.max(maxDiff, Math.hypot(dre, dim));
    }
  }
  check(
    'FSK spacing=2500 (tones -1250/+1250) diverges from a per-symbol phase-reference reconstruction',
    maxDiff > 0.5,
    `maxDiff=${maxDiff.toFixed(4)}`,
  );
  let k = -1;
  for (let j = 1; j < syms.length; j++) if (syms[j - 1] !== syms[j]) { k = j; break; }
  const bound = (1.1 * 2 * Math.PI * 1250) / ctx.sampleRate;
  let boundaryOk = k > 0 && fskDiv !== undefined;
  if (fskDiv && k > 0) {
    const b = k * spb;
    const actJump = Math.hypot(
      fskDiv.samples[b * 2] - fskDiv.samples[(b - 1) * 2],
      fskDiv.samples[b * 2 + 1] - fskDiv.samples[(b - 1) * 2 + 1],
    );
    const discJump = Math.hypot(disc[b * 2] - disc[(b - 1) * 2], disc[b * 2 + 1] - disc[(b - 1) * 2 + 1]);
    boundaryOk = actJump <= bound && discJump > 0.5;
  }
  check(
    'FSK tone-switch boundary: continuous output stays within the phase bound while the per-symbol reference jumps',
    boundaryOk,
  );
}
{
  const fsSpec = 131072;
  const fskSpec = fskOut(fskParams({ bitRate: 1024, spacing: 2560 }), {
    sampleRate: fsSpec,
    duration: 0.02,
  });
  const M = 2048;
  let gArg = -1;
  let gMax = 0;
  let peakLow = 0;
  let peakHigh = 0;
  if (fskSpec && fskSpec.samples.length >= M * 2) {
    const reim = new Float32Array(M * 2);
    for (let i = 0; i < M * 2; i++) reim[i] = fskSpec.samples[i];
    fftInPlace(reim, -1);
    const mags = new Float64Array(M);
    for (let k = 0; k < M; k++) mags[k] = Math.hypot(reim[k * 2], reim[k * 2 + 1]);
    for (let k = 0; k < M; k++) if (mags[k] > gMax) { gMax = mags[k]; gArg = k; }
    for (let k = 17; k <= 23; k++) peakLow = Math.max(peakLow, mags[k]);
    for (let k = 2025; k <= 2031; k++) peakHigh = Math.max(peakHigh, mags[k]);
  }
  check(
    'FSK spectrum: global max within 3 bins of a tone (-1280/+1280 Hz = bins 20/2028) and both tones above 0.5x peak',
    gMax > 0 && (Math.abs(gArg - 20) <= 3 || Math.abs(gArg - 2028) <= 3) && peakLow > 0.5 * gMax && peakHigh > 0.5 * gMax,
    `gArg=${gArg} peakLow=${peakLow.toFixed(2)} peakHigh=${peakHigh.toFixed(2)}`,
  );
}
const fskFast = fskOut(fskParams({ bitRate: 50000 }), ctxLowFs);
let fskFastOk = fskFast !== undefined && fskFast.samples.length === 80;
if (fskFast) {
  for (let i = 0; i < fskFast.samples.length; i++) if (!Number.isFinite(fskFast.samples[i])) fskFastOk = false;
}
check('FSK spb clamps to 1 at Fs=2 kHz / bitRate=50 kHz (finite, correct length)', fskFastOk);
{
  const fskWide = fskOut(fskParams({ spacing: 20000 }));
  let wideOk = fskWide !== undefined && fskWide.samples.length === 4000;
  if (fskWide) {
    for (let i = 0; i < fskWide.samples.length; i++) if (!Number.isFinite(fskWide.samples[i])) wideOk = false;
  }
  check('FSK spacing=20000 (tones -10000/+10000 Hz): finite output', wideOk);
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 1);
  const syms = symbolStream(1, Math.ceil(n / spb), 2);
  const wLow = (2 * Math.PI * (-20000 / 2)) / ctx.sampleRate;
  const wHigh = (2 * Math.PI * (20000 / 2)) / ctx.sampleRate;
  const expected = new Float32Array(n * 2);
  let phi = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) phi += syms[Math.floor(i / spb)] === 1 ? wHigh : wLow;
    expected[i * 2] = Math.cos(phi);
    expected[i * 2 + 1] = Math.sin(phi);
  }
  check('FSK spacing=20000 keeps the negative space tone at -10 kHz (no clamp at baseband)', sameBuf(fskWide?.samples, expected));
}
const fskSpNan = fskOut(fskParams({ spacing: Number.NaN }));
check('FSK NaN spacing falls back to default', sameBuf(fskSpNan?.samples, fskA?.samples));
const fskSp0 = fskOut(fskParams({ spacing: 0 }));
check('FSK spacing 0 falls back to default', sameBuf(fskSp0?.samples, fskA?.samples));
const fskSpNeg = fskOut(fskParams({ spacing: -5 }));
check('FSK negative spacing falls back to default', sameBuf(fskSpNeg?.samples, fskA?.samples));
const fskNr = fskOut(fskParams({ bitRate: Number.NaN }));
check('FSK NaN bitRate falls back to default', sameBuf(fskNr?.samples, fskA?.samples));
const fskBr0 = fskOut(fskParams({ bitRate: 0 }));
check('FSK bitRate 0 falls back to default', sameBuf(fskBr0?.samples, fskA?.samples));
const fskSeedNan = fskOut(fskParams({ seed: Number.NaN }));
check('FSK NaN seed falls back to 1', sameBuf(fskSeedNan?.samples, fskA?.samples));
const fskSeedFrac = fskOut(fskParams({ seed: 1.5 }));
check('FSK non-integer seed falls back to 1', sameBuf(fskSeedFrac?.samples, fskA?.samples));
const fskAmpNan = fskOut(fskParams({ amplitude: Number.NaN }));
check('FSK NaN amplitude falls back to default', sameBuf(fskAmpNan?.samples, fskA?.samples));
const fskAmpNeg = fskOut(fskParams({ amplitude: -1 }));
let fskZeroOk = fskAmpNeg !== undefined && fskAmpNeg.samples.length === 4000;
if (fskAmpNeg) {
  for (let i = 0; i < fskAmpNeg.samples.length; i++) if (fskAmpNeg.samples[i] !== 0) fskZeroOk = false;
}
check('FSK negative amplitude clamps to 0 (all-zero output)', fskZeroOk);
const fskGraph = evaluate(
  [
    { id: 'fsk', type: 'fskSource', params: defaultParams('fskSource') },
    { id: 'tg', type: 'timeGraph', params: {} },
  ],
  [{ id: 'fe1', source: 'fsk', sourceHandle: 'signal', target: 'tg', targetHandle: 'signal' }],
  ctx,
);
check('FSK -> timeGraph no errors', Object.keys(fskGraph.errors).length === 0, JSON.stringify(fskGraph.errors));

console.log('QAM source:');
check('qamSource registered', getBlock('qamSource') !== undefined);
const qamDef = getBlock('qamSource')!;
check('qamSource category is modulation', qamDef.category === 'modulation');
check("qamSource chord key is 'q'", qamDef.key === 'q');
check('qamSource is a pure source (no inputs)', qamDef.inputs.length === 0);
check(
  'qamSource single signal output on time domain',
  qamDef.outputs.length === 1 &&
    qamDef.outputs[0].key === 'signal' &&
    qamDef.outputs[0].label === 'signal' &&
    qamDef.outputs[0].domain === 'time',
);
const qamDefaults = defaultParams('qamSource');
check(
  'qamSource default params sane',
  qamDefaults.bitRate === 1000 &&
    qamDefaults.amplitude === 1 &&
    qamDefaults.order === '4' &&
    qamDefaults.seed === 1,
);
check('qamSource has no carrierFreq param (complex baseband)', !('carrierFreq' in qamDefaults));
const qamParams = (over: Record<string, ParamValue> = {}) => ({ ...qamDefaults, ...over });
const qamOut = (p: Record<string, ParamValue>, c: EngineContext = ctx): Signal | undefined => {
  const o = qamDef.process({}, p, c).signal;
  return o && isSignal(o) ? o : undefined;
};
const qamA = qamOut(qamParams());
const qamB = qamOut(qamParams());
const qamC = qamOut(qamParams({ seed: 2 }));
check('QAM deterministic for identical params', sameBuf(qamA?.samples, qamB?.samples));
check('QAM different seeds produce different buffers', !sameBuf(qamA?.samples, qamC?.samples));
check('QAM output length = 2N floats', qamA !== undefined && qamA.samples.length === 4000);
check(
  'QAM output rate/duration per engine contract',
  qamA !== undefined && qamA.sampleRate === ctx.sampleRate && qamA.duration === 2000 / ctx.sampleRate,
);
check('QAM output is complex baseband (complex flag true)', qamA !== undefined && qamA.complex === true);
let qamAllFinite = true;
if (qamA) {
  for (let i = 0; i < qamA.samples.length; i++) {
    if (!Number.isFinite(qamA.samples[i])) qamAllFinite = false;
  }
}
check('QAM all samples finite', qamAllFinite);
{
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 2);
  const syms = symbolStream(1, Math.ceil(n / spb), 4);
  const expected = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = syms[Math.floor(i / spb)];
    const dI = (v >> 1) * 3;
    const dQ = (v & 1) * 3;
    expected[i * 2] = 1 * ((2 * dI - 3) / 3) / Math.SQRT2;
    expected[i * 2 + 1] = 1 * ((2 * dQ - 3) / 3) / Math.SQRT2;
  }
  check('QAM order=4 matches closed form exactly', sameBuf(qamA?.samples, expected));
}
const qam16 = qamOut(qamParams({ order: '16' }));
{
  const n = 2000;
  const spb = samplesPerSymbol(ctx.sampleRate, 1000, 4);
  const syms = symbolStream(1, Math.ceil(n / spb), 16);
  const expected = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = syms[Math.floor(i / spb)];
    const dI = v >> 2;
    const dQ = v & 3;
    expected[i * 2] = 1 * ((2 * dI - 3) / 3) / Math.SQRT2;
    expected[i * 2 + 1] = 1 * ((2 * dQ - 3) / 3) / Math.SQRT2;
  }
  check('QAM order=16 matches closed form exactly', sameBuf(qam16?.samples, expected));
}
const qamSpotOk = (sig: Signal | undefined, k: number, spb: number, v: number, order: number): boolean => {
  if (!sig) return false;
  const dI = order === 4 ? (v >> 1) * 3 : v >> 2;
  const dQ = order === 4 ? (v & 1) * 3 : v & 3;
  const I = Math.fround(((2 * dI - 3) / 3) / Math.SQRT2);
  const Q = Math.fround(((2 * dQ - 3) / 3) / Math.SQRT2);
  const nSamples = sig.samples.length >> 1;
  const end = Math.min((k + 1) * spb, nSamples);
  for (let i = k * spb; i < end; i++) {
    if (sig.samples[i * 2] !== I || sig.samples[i * 2 + 1] !== Q) return false;
  }
  return true;
};
check(
  'QAM QPSK k=0 spot check: every sample of the symbol is exactly the mapped constellation point',
  qamSpotOk(qamA, 0, 200, symbolStream(1, 10, 4)[0], 4),
);
check(
  'QAM 16-QAM k=0 spot check: same for an inner constellation point',
  qamSpotOk(qam16, 0, 400, symbolStream(1, 5, 16)[0], 16),
);
const qamCircleOk = (sig: Signal | undefined, amp: number): boolean => {
  if (!sig) return false;
  for (let i = 0; i < sig.samples.length; i += 2) {
    if (Math.abs(Math.hypot(sig.samples[i], sig.samples[i + 1]) - amp) > 1e-6) return false;
  }
  return true;
};
const qamEnvelopeOk = (sig: Signal | undefined, amp: number): boolean => {
  if (!sig) return false;
  let max = 0;
  const nSamples = sig.samples.length >> 1;
  for (let i = 0; i < nSamples; i++) max = Math.max(max, Math.hypot(sig.samples[i * 2], sig.samples[i * 2 + 1]));
  return max <= amp + 1e-6 && max > 0.5 * amp;
};
check('QAM order=4: every sample lies on the circle of radius amp (QPSK constant envelope)', qamCircleOk(qamA, 1));
check('QAM order=16 envelope bound: max|y| <= amp and > 0.5*amp', qamEnvelopeOk(qam16, 1));
{
  const M = 1024;
  let near = 0;
  let far = 0;
  if (qamA && qamA.samples.length >= M * 2) {
    const reim = new Float32Array(M * 2);
    for (let i = 0; i < M * 2; i++) reim[i] = qamA.samples[i];
    fftInPlace(reim, -1);
    const mags = new Float64Array(M);
    for (let k = 0; k < M; k++) mags[k] = Math.hypot(reim[k * 2], reim[k * 2 + 1]);
    for (let k = 0; k <= 10; k++) near += mags[k] * mags[k];
    for (let k = M - 10; k < M; k++) near += mags[k] * mags[k];
    for (let k = 100; k < M - 100; k++) far += mags[k] * mags[k];
  }
  check(
    'QAM spectrum: baseband-centered — energy near DC > 10x the >=9.7 kHz band',
    near > 10 * far,
    `near=${near.toFixed(1)} far=${far.toFixed(1)}`,
  );
}
const qamFast = qamOut(qamParams({ bitRate: 50000, order: '16' }), ctxLowFs);
let qamFastOk = qamFast !== undefined && qamFast.samples.length === 80;
if (qamFast) {
  for (let i = 0; i < qamFast.samples.length; i++) if (!Number.isFinite(qamFast.samples[i])) qamFastOk = false;
}
check('QAM spb clamps to 1 at Fs=2 kHz / bitRate=50 kHz, order 16 (finite, correct length)', qamFastOk);
const qamTiny1 = qamOut(qamParams(), { sampleRate: 100000, duration: 1e-5 });
const qamTiny2 = qamOut(qamParams(), { sampleRate: 100000, duration: 2e-5 });
let qamTinyOk =
  qamTiny1 !== undefined &&
  qamTiny1.samples.length === 2 &&
  qamTiny2 !== undefined &&
  qamTiny2.samples.length === 4;
if (qamTiny1) {
  for (let i = 0; i < qamTiny1.samples.length; i++) if (!Number.isFinite(qamTiny1.samples[i])) qamTinyOk = false;
}
if (qamTiny2) {
  for (let i = 0; i < qamTiny2.samples.length; i++) if (!Number.isFinite(qamTiny2.samples[i])) qamTinyOk = false;
}
check('QAM tiny buffers (n=1, n=2): finite, correct length', qamTinyOk);
const qamO8 = qamOut(qamParams({ order: '8' }));
check('QAM order 8 falls back to 4 (QPSK)', sameBuf(qamO8?.samples, qamA?.samples));
const qamO3 = qamOut(qamParams({ order: '3' }));
check('QAM order 3 falls back to 4', sameBuf(qamO3?.samples, qamA?.samples));
const qamONum = qamOut(qamParams({ order: 16 }));
check('QAM numeric order 16 accepted like string', sameBuf(qamONum?.samples, qam16?.samples));
const qamONan = qamOut(qamParams({ order: Number.NaN }));
check('QAM NaN order falls back to 4', sameBuf(qamONan?.samples, qamA?.samples));
const qamNr = qamOut(qamParams({ bitRate: Number.NaN }));
check('QAM NaN bitRate falls back to default', sameBuf(qamNr?.samples, qamA?.samples));
const qamBr0 = qamOut(qamParams({ bitRate: 0 }));
check('QAM bitRate 0 falls back to default', sameBuf(qamBr0?.samples, qamA?.samples));
const qamSeedNan = qamOut(qamParams({ seed: Number.NaN }));
check('QAM NaN seed falls back to 1', sameBuf(qamSeedNan?.samples, qamA?.samples));
const qamSeedFrac = qamOut(qamParams({ seed: 1.5 }));
check('QAM non-integer seed falls back to 1', sameBuf(qamSeedFrac?.samples, qamA?.samples));
const qamAmpNan = qamOut(qamParams({ amplitude: Number.NaN }));
check('QAM NaN amplitude falls back to default', sameBuf(qamAmpNan?.samples, qamA?.samples));
const qamAmpNeg = qamOut(qamParams({ amplitude: -1 }));
let qamZeroOk = qamAmpNeg !== undefined && qamAmpNeg.samples.length === 4000;
if (qamAmpNeg) {
  for (let i = 0; i < qamAmpNeg.samples.length; i++) if (qamAmpNeg.samples[i] !== 0) qamZeroOk = false;
}
check('QAM negative amplitude clamps to 0 (all-zero output)', qamZeroOk);
const qamGraph = evaluate(
  [
    { id: 'qam', type: 'qamSource', params: defaultParams('qamSource') },
    { id: 'tg', type: 'timeGraph', params: {} },
  ],
  [{ id: 'qe1', source: 'qam', sourceHandle: 'signal', target: 'tg', targetHandle: 'signal' }],
  ctx,
);
check('QAM -> timeGraph no errors', Object.keys(qamGraph.errors).length === 0, JSON.stringify(qamGraph.errors));

console.log('digital modulation baseband convention:');
{
  const sigs: [string, Signal | undefined][] = [
    ['ASK', askA],
    ['PSK', pskA],
    ['FSK', fskA],
    ['QAM', qamA],
  ];
  let ok = true;
  for (const [, sig] of sigs) {
    if (!sig || sig.complex !== true || sig.samples.length !== 4000) ok = false;
  }
  check('all four digital sources emit complex-flagged 2N-float signals', ok);
}
{
  let fskFreqErr = 0;
  let outliers = 0;
  for (let i = 1; i < 2000; i++) {
    const p1 = Math.atan2(fskA!.samples[i * 2 + 1], fskA!.samples[i * 2]);
    const p2 = Math.atan2(fskA!.samples[(i + 1) * 2 + 1], fskA!.samples[(i + 1) * 2]);
    let d = p2 - p1;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    const f = (d / (2 * Math.PI)) * ctx.sampleRate;
    const err = Math.min(Math.abs(f - 1000), Math.abs(f + 1000));
    fskFreqErr = Math.max(fskFreqErr, err);
    if (err > 1) outliers++;
  }
  check(
    'FSK baseband: instantaneous frequency is exactly +/-1 kHz at every step (tones centered on DC, no carrier)',
    outliers === 0,
    `outliers=${outliers} maxErr=${fskFreqErr.toExponential(2)} Hz`,
  );
}
{
  const syms = symbolStream(1, 20, 2);
  let pskPhaseErr = 0;
  for (let k = 0; k < 20; k++) {
    const i = k * 100 + 37;
    const phi = Math.atan2(pskA!.samples[i * 2 + 1], pskA!.samples[i * 2]);
    let d = phi - (2 * Math.PI * syms[k]) / 2;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    pskPhaseErr = Math.max(pskPhaseErr, Math.abs(d));
  }
  check('PSK baseband: per-symbol phase equals the mapped offset 2*pi*v/order', pskPhaseErr < 1e-5, `err=${pskPhaseErr.toExponential(2)}`);
}
const askAmpNan = askOut(askParams({ amplitude: Number.NaN }));
check('ASK NaN amplitude falls back to default', sameBuf(askAmpNan?.samples, askA?.samples));
const askAmpNeg = askOut(askParams({ amplitude: -1 }));
let askZeroOk = askAmpNeg !== undefined && askAmpNeg.samples.length === 4000;
if (askAmpNeg) {
  for (let i = 0; i < askAmpNeg.samples.length; i++) if (askAmpNeg.samples[i] !== 0) askZeroOk = false;
}
check('ASK negative amplitude clamps to 0 (all-zero output)', askZeroOk);
const pskAmpNan = pskOut(pskParams({ amplitude: Number.NaN }));
check('PSK NaN amplitude falls back to default', sameBuf(pskAmpNan?.samples, pskA?.samples));
const pskAmpNeg = pskOut(pskParams({ amplitude: -1 }));
let pskZeroOk = pskAmpNeg !== undefined && pskAmpNeg.samples.length === 4000;
if (pskAmpNeg) {
  for (let i = 0; i < pskAmpNeg.samples.length; i++) if (pskAmpNeg.samples[i] !== 0) pskZeroOk = false;
}
check('PSK negative amplitude clamps to 0 (all-zero output)', pskZeroOk);
{
  const tinyCtx = { sampleRate: 100000, duration: 1e-5 };
  const tinyOk = (sig: Signal | undefined): boolean => {
    if (!sig || sig.samples.length !== 2) return false;
    for (let i = 0; i < sig.samples.length; i++) if (!Number.isFinite(sig.samples[i])) return false;
    return true;
  };
  check('ASK tiny buffer n=1: finite, length 2', tinyOk(askOut(askParams(), tinyCtx)));
  check('PSK tiny buffer n=1: finite, length 2', tinyOk(pskOut(pskParams(), tinyCtx)));
  check('FSK tiny buffer n=1: finite, length 2', tinyOk(fskOut(fskParams(), tinyCtx)));
}

console.log('delay block:');
check('delay registered', getBlock('delay') !== undefined);
const delaySig = new Float32Array(4000);
for (let i = 0; i < 2000; i++) {
  const t = i / ctx.sampleRate;
  delaySig[i * 2] = Math.sin(2 * Math.PI * 1000 * t) + 0.5 * Math.cos(2 * Math.PI * 250 * t);
}
const delayOut = getBlock('delay')!.process(
  { in: { samples: delaySig, sampleRate: ctx.sampleRate, duration: 0.02 } },
  { ...defaultParams('delay'), delay: 0.1 },
  ctx,
).signal;
const dSamples = delayOut && !isSpectrum(delayOut) ? delayOut.samples : undefined;
const D = 10;
let shiftErr = 0;
let headOk = true;
if (dSamples) {
  for (let i = D * 2; i < dSamples.length; i++) {
    shiftErr = Math.max(shiftErr, Math.abs(dSamples[i] - delaySig[i - D * 2]));
  }
  for (let i = 0; i < D * 2; i++) {
    if (dSamples[i] !== 0) headOk = false;
  }
}
check('delay 0.1 ms shifts by 10 samples', shiftErr === 0, `maxErr=${shiftErr}`);
check('delay zero-pads the head', headOk);

const delayZero = getBlock('delay')!.process(
  { in: { samples: delaySig, sampleRate: ctx.sampleRate, duration: 0.02 } },
  { ...defaultParams('delay'), delay: 0 },
  ctx,
).signal;
const zSamples = delayZero && !isSpectrum(delayZero) ? delayZero.samples : undefined;
let passthroughOk = zSamples?.length === 4000;
if (zSamples) {
  for (let i = 0; i < zSamples.length; i++) {
    if (zSamples[i] !== delaySig[i]) passthroughOk = false;
  }
}
check('delay 0 is exact passthrough', passthroughOk === true);

const delayFrac = getBlock('delay')!.process(
  { in: { samples: delaySig, sampleRate: ctx.sampleRate, duration: 0.02 } },
  { ...defaultParams('delay'), delay: 0.104 },
  ctx,
).signal;
const fSamples = delayFrac && !isSpectrum(delayFrac) ? delayFrac.samples : undefined;
let fracOk = fSamples?.length === 4000;
if (fSamples && dSamples) {
  for (let i = 0; i < fSamples.length; i++) {
    if (fSamples[i] !== dSamples[i]) fracOk = false;
  }
}
check('fractional 0.104 ms rounds to same 10 samples as 0.1 ms', fracOk === true);

const delayHalf = getBlock('delay')!.process(
  { in: { samples: delaySig, sampleRate: ctx.sampleRate, duration: 0.02 } },
  { ...defaultParams('delay'), delay: 0.025 },
  ctx,
).signal;
const halfSamples = delayHalf && !isSpectrum(delayHalf) ? delayHalf.samples : undefined;
let halfRoundOk = halfSamples?.length === 4000;
if (halfSamples) {
  for (let i = 0; i < 6; i++) if (halfSamples[i] !== 0) halfRoundOk = false;
  for (let i = 6; i < halfSamples.length; i++) if (halfSamples[i] !== delaySig[i - 6]) halfRoundOk = false;
}
check('delay 0.025 ms rounds 2.5 samples half-up to 3', halfRoundOk === true);

const delayHuge = getBlock('delay')!.process(
  { in: { samples: delaySig, sampleRate: ctx.sampleRate, duration: 0.02 } },
  { ...defaultParams('delay'), delay: 25 },
  ctx,
).signal;
const hugeSamples = delayHuge && !isSpectrum(delayHuge) ? delayHuge.samples : undefined;
let hugeOk = hugeSamples?.length === 4000;
if (hugeSamples) {
  for (let i = 0; i < hugeSamples.length; i++) if (hugeSamples[i] !== 0) hugeOk = false;
}
check('delay beyond buffer outputs all zeros', hugeOk === true);

check('delay output length = input length', dSamples?.length === 4000);
check('delay output rate = input rate', delayOut && !isSpectrum(delayOut) ? delayOut.sampleRate === 100000 : false);
check('delay output duration = sample span', delayOut && !isSpectrum(delayOut) ? delayOut.duration === 2000 / ctx.sampleRate : false);

const dPartial = evaluate([{ id: 'd0', type: 'delay', params: defaultParams('delay') }], [], ctx).results.d0;
check('delay missing input returns {}', dPartial !== undefined && Object.keys(dPartial).length === 0);

const dGraphNodes: EngineNode[] = [
  { id: 's', type: 'sineSource', params: defaultParams('sineSource') },
  { id: 'd', type: 'delay', params: defaultParams('delay') },
  { id: 'g', type: 'timeGraph', params: {} },
];
const dGraphEdges: EngineEdge[] = [
  { id: 'dg1', source: 's', sourceHandle: 'signal', target: 'd', targetHandle: 'in' },
  { id: 'dg2', source: 'd', sourceHandle: 'signal', target: 'g', targetHandle: 'signal' },
];
const dGraph = evaluate(dGraphNodes, dGraphEdges, ctx);
check('sine -> delay -> timeGraph no errors', Object.keys(dGraph.errors).length === 0, JSON.stringify(dGraph.errors));
check('delay graph output length = 2000 samples', dGraph.results.d?.signal?.samples.length === 4000);

console.log('block chord keys:');
const expectedKeys: Record<string, string> = {
  sineSource: 's',
  squareSource: 'q',
  amModulator: 'a',
  fmModulator: 'm',
  askSource: 'k',
  pskSource: 'p',
  fskSource: 'f',
  qamSource: 'q',
  gain: 'g',
  multiply: 'm',
  resampler: 'r',
  add: 'a',
  fft: 'f',
  ifft: 'i',
  timeGraph: 't',
  freqGraph: 'f',
  lowpassFilter: 'l',
  noiseSource: 'a',
  delay: 'd',
  analyticSignal: 'h',
  awgn: 'a',
  phaseNoise: 'p',
  stft: 't',
  waterfallGraph: 'w',
  constellationGraph: 'c',
};
for (const [type, key] of Object.entries(expectedKeys)) {
  check(`key '${key}' on ${type}`, getBlock(type)?.key === key);
}

const keyProbe: BlockDef = {
  type: 'keyProbe',
  label: 'Key Probe',
  category: 'utility',
  key: 'f',
  inputs: [],
  outputs: [],
  params: [],
  process: () => ({}),
};
let dupKeyThrew = false;
try {
  registerBlock({ ...keyProbe, type: 'keyProbeDup' });
} catch {
  dupKeyThrew = true;
}
check('duplicate chord key in a category throws', dupKeyThrew);

let sameKeyOtherCategoryOk = true;
try {
  registerBlock({ ...keyProbe, type: 'keyProbeGraph', category: 'graph', key: 'a' });
} catch {
  sameKeyOtherCategoryOk = false;
}
check('same chord key in a different category is allowed', sameKeyOtherCategoryOk);

console.log('STFT + waterfall:');
check('stft registered with key t', getBlock('stft')?.key === 't');
check('waterfallGraph registered with key w', getBlock('waterfallGraph')?.key === 'w');

const toneNode: EngineNode = {
  id: 'tone',
  type: 'sineSource',
  params: { ...defaultParams('sineSource'), frequency: (10 * 100000) / 256 },
};
const sgNodes: EngineNode[] = [
  toneNode,
  { id: 'stft', type: 'stft', params: defaultParams('stft') },
  { id: 'waterfall', type: 'waterfallGraph', params: {} },
];
const sgEdges: EngineEdge[] = [
  { id: 's1', source: 'tone', sourceHandle: 'signal', target: 'stft', targetHandle: 'signal' },
  { id: 's2', source: 'stft', sourceHandle: 'spectrogram', target: 'waterfall', targetHandle: 'spectrogram' },
];
const sgEval = evaluate(sgNodes, sgEdges, ctx);
check('STFT graph no errors', Object.keys(sgEval.errors).length === 0, JSON.stringify(sgEval.errors));
const sgOut = sgEval.results.stft.spectrogram;
check('STFT output is a spectrogram', isSpectrogram(sgOut));
if (isSpectrogram(sgOut)) {
  check('STFT frame count = 28', sgOut.frames.length === 28, `got ${sgOut.frames.length}`);
  check('STFT frame size = 256', sgOut.fftSize === 256 && sgOut.frames[0].length === 512);
  check('STFT hop = 64', sgOut.hopSize === 64);
  const bins = sgOut.frames[0];
  let peakK = 0;
  let peak = 0;
  for (let k = 0; k <= 128; k++) {
    const re = bins[k * 2];
    const im = bins[k * 2 + 1];
    const mag = Math.sqrt(re * re + im * im) / 256;
    if (mag > peak) {
      peak = mag;
      peakK = k;
    }
  }
  check('STFT coherent tone peak bin = 10', peakK === 10, `got ${peakK}`);
  check('STFT coherent tone peak magnitude ~0.5', Math.abs(peak - 0.5) < 0.02, `got ${peak.toFixed(4)}`);
}
check(
  'waterfall graph has no outputs',
  sgEval.results.waterfall !== undefined && Object.keys(sgEval.results.waterfall).length === 0,
);
const sgMissing = evaluate([{ id: 'stft', type: 'stft', params: defaultParams('stft') }], [], ctx);
check('STFT missing input returns {}', Object.keys(sgMissing.results.stft).length === 0);

const fallbackEval = evaluate(
  [
    toneNode,
    { id: 'stft', type: 'stft', params: { ...defaultParams('stft'), size: '300', hop: '3' } },
  ],
  [sgEdges[0]],
  ctx,
);
const fallbackOut = fallbackEval.results.stft.spectrogram;
check(
  'STFT invalid size/hop fall back to 256 and 64',
  isSpectrogram(fallbackOut) && fallbackOut.fftSize === 256 && fallbackOut.hopSize === 64,
);

const wrongSink = evaluate(
  [toneNode, sgNodes[1], { id: 'sink', type: 'freqGraph', params: {} }],
  [sgEdges[0], { id: 's3', source: 'stft', sourceHandle: 'spectrogram', target: 'sink', targetHandle: 'spectrum' }],
  ctx,
);
check('spectrogram into a freq port errors', (wrongSink.errors.sink ?? '').includes('domain mismatch'));

console.log('constellation graph:');
check('constellationGraph registered with key c', getBlock('constellationGraph')?.key === 'c');
check(
  'constellationGraph has no params',
  Object.keys(defaultParams('constellationGraph')).length === 0,
);
{
  const cgEval = evaluate(
    [
      { id: 'qam', type: 'qamSource', params: defaultParams('qamSource') },
      { id: 'cg', type: 'constellationGraph', params: {} },
    ],
    [{ id: 'e1', source: 'qam', sourceHandle: 'signal', target: 'cg', targetHandle: 'signal' }],
    ctx,
  );
  check('QAM -> constellationGraph no errors', Object.keys(cgEval.errors).length === 0, JSON.stringify(cgEval.errors));
  check(
    'constellation graph has no outputs',
    cgEval.results.cg !== undefined && Object.keys(cgEval.results.cg).length === 0,
  );
}
const cgMissing = evaluate([{ id: 'cg', type: 'constellationGraph', params: {} }], [], ctx);
check('constellation graph missing input returns {}', Object.keys(cgMissing.results.cg).length === 0);
const cgWrong = evaluate(
  [
    { id: 'tone', type: 'sineSource', params: defaultParams('sineSource') },
    { id: 'stft', type: 'stft', params: defaultParams('stft') },
    { id: 'cg', type: 'constellationGraph', params: {} },
  ],
  [
    { id: 'e2', source: 'tone', sourceHandle: 'signal', target: 'stft', targetHandle: 'signal' },
    { id: 'e3', source: 'stft', sourceHandle: 'spectrogram', target: 'cg', targetHandle: 'signal' },
  ],
  ctx,
);
check('spectrogram into a time port errors', (cgWrong.errors.cg ?? '').includes('domain mismatch'));

console.log('complex signal layout + sources:');
{
  const sineSig = evaluate(
    [{ id: 's', type: 'sineSource', params: defaultParams('sineSource') }],
    [],
    ctx,
  ).results.s.signal as Signal;
  check('sineSource interleaves: length = 2N', sineSig.samples.length === 4000);
  check('sineSource sample count helper = 2000', signalSampleCount(sineSig) === 2000);
  let sineImagZero = true;
  for (let i = 1; i < sineSig.samples.length; i += 2) if (sineSig.samples[i] !== 0) sineImagZero = false;
  check('sineSource imaginary part is all zero', sineImagZero);
  check('sineSource has no complex flag', sineSig.complex === undefined);
  let sineRealOk = true;
  for (let i = 0; i < 2000; i++) {
    const t = i / ctx.sampleRate;
    if (Math.abs(sineSig.samples[i * 2] - Math.sin(2 * Math.PI * 1000 * t)) > 1e-6) sineRealOk = false;
  }
  check('sineSource real part unchanged', sineRealOk);
}

console.log('complex add / multiply closed form:');
{
  const addBlock = getBlock('add')!;
  const mulBlock = getBlock('multiply')!;
  const a: Signal = {
    samples: Float32Array.from([1, 2, 3, 4, 5, 6]),
    sampleRate: ctx.sampleRate,
    duration: 3 / ctx.sampleRate,
    complex: true,
  };
  const b: Signal = {
    samples: Float32Array.from([10, 20, 30, 40, 50, 60]),
    sampleRate: ctx.sampleRate,
    duration: 3 / ctx.sampleRate,
    complex: true,
  };
  const sum = addBlock.process({ a, b }, {}, ctx).signal as Signal;
  check('complex add: (1+2j)+(10+20j) etc componentwise exact', (() => {
    const expect = [11, 22, 33, 44, 55, 66];
    return sum.samples.length === 6 && expect.every((v, i) => sum.samples[i] === v);
  })());
  check('complex add sets complex flag', sum.complex === true);
  check('complex add duration = N/Fs', sum.duration === 3 / ctx.sampleRate);
  const prod = mulBlock.process({ a, b }, {}, ctx).signal as Signal;
  check('complex multiply closed form exact', (() => {
    const expect = [-30, 40, -70, 240, -110, 600];
    return prod.samples.length === 6 && expect.every((v, i) => prod.samples[i] === v);
  })());
  check('complex multiply sets complex flag', prod.complex === true);
  const realSum = addBlock.process(
    {
      a: { samples: Float32Array.from([1, 0, 2, 0]), sampleRate: ctx.sampleRate, duration: 2 / ctx.sampleRate },
      b: { samples: Float32Array.from([3, 0, 4, 0]), sampleRate: ctx.sampleRate, duration: 2 / ctx.sampleRate },
    },
    {},
    ctx,
  ).signal as Signal;
  check('real add stays flagless', realSum.complex === undefined);
}

console.log('complex AM / flag propagation / NaN guards:');
{
  const amBlock = getBlock('amModulator')!;
  const amN = 2000;
  const amW = (2 * Math.PI * 1000) / ctx.sampleRate;
  const amCar = new Float32Array(amN * 2);
  for (let i = 0; i < amN; i++) {
    amCar[i * 2] = Math.cos(amW * i);
    amCar[i * 2 + 1] = Math.sin(amW * i);
  }
  const amMsg = new Float32Array(amN * 2);
  for (let i = 0; i < amN; i++) amMsg[i * 2] = Math.sin(2 * Math.PI * 100 * (i / ctx.sampleRate));
  const amC = amBlock.process(
    {
      carrier: { samples: amCar, sampleRate: ctx.sampleRate, duration: amN / ctx.sampleRate, complex: true },
      message: { samples: amMsg, sampleRate: ctx.sampleRate, duration: amN / ctx.sampleRate },
    },
    defaultParams('amModulator'),
    ctx,
  ).signal as Signal;
  let amcErr = 0;
  for (let i = 0; i < amN; i++) {
    const m = Math.sin(2 * Math.PI * 100 * (i / ctx.sampleRate));
    const envelope = 1 + 0.8 * m;
    amcErr = Math.max(amcErr, Math.abs(amC.samples[i * 2] - Math.cos(amW * i) * envelope), Math.abs(amC.samples[i * 2 + 1] - Math.sin(amW * i) * envelope));
  }
  check('AM complex carrier: e^{jwct} * (1 + mu*m) closed form', amcErr < 1e-5, `maxErr=${amcErr}`);
  check('AM complex carrier: output flagged complex', amC.complex === true);

  const mulBlock = getBlock('multiply')!;
  const realBuf: Signal = { samples: Float32Array.from([1, 0, 2, 0]), sampleRate: ctx.sampleRate, duration: 2 / ctx.sampleRate };
  const cplx3: Signal = { samples: Float32Array.from([1, 2, 3, 4, 5, 6]), sampleRate: ctx.sampleRate, duration: 3 / ctx.sampleRate, complex: true };
  const mixedSum = getBlock('add')!.process({ a: realBuf, b: cplx3 }, {}, ctx).signal as Signal;
  check('add mixed real+complex sets complex flag', mixedSum.complex === true);
  const mixedProd = mulBlock.process({ a: realBuf, b: cplx3 }, {}, ctx).signal as Signal;
  check('multiply mixed real+complex sets complex flag', mixedProd.complex === true);

  const realProd = mulBlock.process(
    {
      a: { samples: Float32Array.from([1, 0, 2, 0]), sampleRate: ctx.sampleRate, duration: 2 / ctx.sampleRate },
      b: { samples: Float32Array.from([3, 0, 4, 0]), sampleRate: ctx.sampleRate, duration: 2 / ctx.sampleRate },
    },
    {},
    ctx,
  ).signal as Signal;
  check('multiply real inputs stay flagless with zero imag', realProd.complex === undefined && realProd.samples[1] === 0 && realProd.samples[3] === 0);

  const noiseOut = getBlock('noiseSource')!.process({}, { ...defaultParams('noiseSource'), sigma: 0.3, seed: 1 }, ctx).signal as Signal;
  let noiseImagZero = true;
  for (let i = 1; i < noiseOut.samples.length; i += 2) if (noiseOut.samples[i] !== 0) noiseImagZero = false;
  check('noiseSource output stays flagless with zero imag', noiseOut.complex === undefined && noiseImagZero);

  const fmBlock2 = getBlock('fmModulator')!;
  const fmN3 = 2000;
  const realMsg: Signal = { samples: new Float32Array(fmN3 * 2), sampleRate: ctx.sampleRate, duration: fmN3 / ctx.sampleRate };
  const cplxMsg: Signal = { samples: new Float32Array(fmN3 * 2), sampleRate: ctx.sampleRate, duration: fmN3 / ctx.sampleRate, complex: true };
  for (let i = 0; i < fmN3; i++) {
    const m = Math.sin(2 * Math.PI * 100 * (i / ctx.sampleRate));
    realMsg.samples[i * 2] = m;
    cplxMsg.samples[i * 2] = m;
    cplxMsg.samples[i * 2 + 1] = Math.cos(2 * Math.PI * 977 * (i / ctx.sampleRate));
  }
  const fmRealMsg = fmBlock2.process(
    { carrier: fmSignal(sineBuf(1000, 1, 0, fmN3)), message: realMsg },
    { ...defaultParams('fmModulator'), deviation: 1000 },
    ctx,
  ).signal as Signal;
  const fmCplxMsg = fmBlock2.process(
    { carrier: fmSignal(sineBuf(1000, 1, 0, fmN3)), message: cplxMsg },
    { ...defaultParams('fmModulator'), deviation: 1000 },
    ctx,
  ).signal as Signal;
  let fmMsgErr = 0;
  for (let i = 0; i < fmN3 * 2; i++) fmMsgErr = Math.max(fmMsgErr, Math.abs(fmRealMsg.samples[i] - fmCplxMsg.samples[i]));
  check('FM message integral reads real part of complex message (bitwise)', fmMsgErr === 0, `maxErr=${fmMsgErr}`);

  const anB = getBlock('analyticSignal')!;
  const pnB = getBlock('phaseNoise')!;
  let tinyFinite = true;
  for (const n of [2, 5, 31]) {
    const tiny = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) tiny[i * 2] = Math.sin(2 * Math.PI * 1000 * (i / ctx.sampleRate));
    const anOut = anB.process({ in: { samples: tiny, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } }, {}, ctx).signal as Signal;
    const pnOut = pnB.process({ in: { samples: tiny, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate } }, { ...defaultParams('phaseNoise'), sigma: 5, seed: 1 }, ctx).signal as Signal;
    for (const out of [anOut, pnOut]) {
      for (let i = 0; i < n * 2; i++) {
        if (!Number.isFinite(out.samples[i])) tinyFinite = false;
      }
    }
  }
  check('hilbert tiny inputs (n=2/5/31) produce finite, NaN-free output', tinyFinite);

  const lowN = 2000;
  function meanEnvelope(f0: number): number {
    const buf = new Float32Array(lowN * 2);
    for (let i = 0; i < lowN; i++) buf[i * 2] = Math.sin(2 * Math.PI * f0 * (i / ctx.sampleRate));
    const out = anB.process({ in: { samples: buf, sampleRate: ctx.sampleRate, duration: lowN / ctx.sampleRate } }, {}, ctx).signal as Signal;
    let sum = 0;
    for (let i = 100; i < lowN - 100; i++) sum += Math.hypot(out.samples[i * 2], out.samples[i * 2 + 1]);
    return sum / (lowN - 200);
  }
  const lowEnv = meanEnvelope(1000);
  const midEnv = meanEnvelope(5000);
  check('analytic low tone (1 kHz) envelope degraded by kernel roll-off (< 0.9)', lowEnv < 0.9, `env=${lowEnv.toFixed(4)}`);
  check('analytic mid tone (5 kHz) envelope ~ 1 (kernel flat)', Math.abs(midEnv - 1) < 0.01, `env=${midEnv.toFixed(4)}`);
}

console.log('complex gain / delay / resampler:');
{
  const gainBlock = getBlock('gain')!;
  const cIn: Signal = {
    samples: Float32Array.from([1, 2, 3, 4]),
    sampleRate: ctx.sampleRate,
    duration: 2 / ctx.sampleRate,
    complex: true,
  };
  const gOut = gainBlock.process({ in: cIn }, { ...defaultParams('gain'), gainDb: 6 }, ctx).signal as Signal;
  const lin = Math.pow(10, 6 / 20);
  check('complex gain scales both components', (() => {
    for (let i = 0; i < 4; i++) {
      if (Math.abs(gOut.samples[i] - cIn.samples[i] * lin) > 1e-6) return false;
    }
    return gOut.complex === true;
  })());

  const delayBlock = getBlock('delay')!;
  const dIn = new Float32Array(40);
  for (let i = 0; i < 20; i++) {
    dIn[i * 2] = i + 1;
    dIn[i * 2 + 1] = -(i + 1);
  }
  const dOut = delayBlock.process(
    { in: { samples: dIn, sampleRate: ctx.sampleRate, duration: 20 / ctx.sampleRate, complex: true } },
    { ...defaultParams('delay'), delay: 0.01 },
    ctx,
  ).signal as Signal;
  check('complex delay 0.01ms shifts pairs by 1 sample', (() => {
    if (dOut.samples[0] !== 0 || dOut.samples[1] !== 0) return false;
    for (let i = 1; i < 20; i++) {
      if (dOut.samples[i * 2] !== i || dOut.samples[i * 2 + 1] !== -(i)) return false;
    }
    return dOut.complex === true;
  })());

  const rsBlock2 = getBlock('resampler')!;
  const halfIn = new Float32Array(2000 * 2);
  for (let i = 0; i < 2000; i++) {
    halfIn[i * 2] = Math.sin(2 * Math.PI * 1000 * (i / 50000));
    halfIn[i * 2 + 1] = Math.cos(2 * Math.PI * 250 * (i / 50000));
  }
  const rsOut = rsBlock2.process(
    { signal: { samples: halfIn, sampleRate: 50000, duration: 2000 / 50000, complex: true } },
    {},
    ctx,
  ).signal as Signal;
  check('complex resampler upsamples to ctx rate', rsOut.samples.length === 8000 && rsOut.sampleRate === ctx.sampleRate && rsOut.complex === true);
  let rsCplxErr = 0;
  {
    const inN = 2000;
    const outN = 4000;
    const scale = (inN - 1) / Math.max(1, outN - 1);
    for (let j = 0; j < outN; j++) {
      const pos = j * scale;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const ai = Math.min(i0, inN - 1) * 2;
      const bi = Math.min(i0 + 1, inN - 1) * 2;
      rsCplxErr = Math.max(
        rsCplxErr,
        Math.abs(rsOut.samples[j * 2] - (halfIn[ai] + (halfIn[bi] - halfIn[ai]) * frac)),
        Math.abs(rsOut.samples[j * 2 + 1] - (halfIn[ai + 1] + (halfIn[bi + 1] - halfIn[ai + 1]) * frac)),
      );
    }
  }
  check('complex resampler interpolates both components', rsCplxErr < 1e-6, `maxErr=${rsCplxErr}`);
}

console.log('complex lowpass filter:');
{
  const lpBlock = getBlock('lowpassFilter')!;
  const lpParams2 = { ...defaultParams('lowpassFilter'), cutoff: 4000, taps: 63, window: 'hann' };
  const n = 2000;
  const reIn = new Float32Array(n * 2);
  const imIn = new Float32Array(n * 2);
  const cplxIn = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    reIn[i * 2] = Math.sin(2 * Math.PI * 500 * (i / ctx.sampleRate));
    imIn[i * 2 + 1] = Math.sin(2 * Math.PI * 20000 * (i / ctx.sampleRate));
    cplxIn[i * 2] = reIn[i * 2];
    cplxIn[i * 2 + 1] = imIn[i * 2 + 1];
  }
  const cIn: Signal = {
    samples: cplxIn,
    sampleRate: ctx.sampleRate,
    duration: n / ctx.sampleRate,
    complex: true,
  };
  const cOut = lpBlock.process({ in: cIn }, lpParams2, ctx).signal as Signal;
  const reOnly: Signal = { samples: Float32Array.from(reIn), sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate };
  const imOnly: Signal = { samples: Float32Array.from(imIn), sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate };
  const reFilt = lpBlock.process({ in: reOnly }, lpParams2, ctx).signal as Signal;
  const imFilt = lpBlock.process({ in: imOnly }, lpParams2, ctx).signal as Signal;
  check('complex lowpass equals filtering components separately (bitwise)', (() => {
    for (let i = 0; i < n * 2; i++) {
      const expect = i % 2 === 0 ? reFilt.samples[i] : imFilt.samples[i];
      if (cOut.samples[i] !== expect) return false;
    }
    return cOut.complex === true;
  })());
  let lpReDev = 0;
  let lpImPeak = 0;
  for (let i = 400; i < n - 400; i++) {
    lpReDev = Math.max(lpReDev, Math.abs(cOut.samples[i * 2] - reIn[i * 2]));
    lpImPeak = Math.max(lpImPeak, Math.abs(cOut.samples[i * 2 + 1]));
  }
  check('complex lowpass keeps passband real component', lpReDev < 0.05, `maxDev=${lpReDev}`);
  check('complex lowpass attenuates stopband imag component', lpImPeak < 0.05, `peak=${lpImPeak}`);
  const lpPass2 = lpBlock.process(
    { in: { samples: new Float32Array([1, 2, 3, 4, 5, 6]), sampleRate: ctx.sampleRate, duration: 3e-5, complex: true } },
    { ...defaultParams('lowpassFilter'), cutoff: 60000 },
    ctx,
  ).signal as Signal;
  check('complex lowpass cutoff >= Nyquist passthrough keeps flag', (() => {
    for (let i = 0; i < 6; i++) if (lpPass2.samples[i] !== i + 1) return false;
    return lpPass2.complex === true;
  })());
}

console.log('complex FFT / IFFT:');
{
  const fftBlock = getBlock('fft')!;
  const ifftBlock = getBlock('ifft')!;
  const size = 256;
  const cSig = new Float32Array(size * 2);
  for (let i = 0; i < size; i++) {
    const ph = (2 * Math.PI * 10 * i) / size;
    cSig[i * 2] = Math.cos(ph);
    cSig[i * 2 + 1] = Math.sin(ph);
  }
  const spec = fftBlock.process(
    { signal: { samples: cSig, sampleRate: ctx.sampleRate, duration: size / ctx.sampleRate, complex: true } },
    { size: '256' },
    ctx,
  ).spectrum as { bins: Float32Array; fftSize: number; sampleRate: number; complex?: boolean };
  check('complex fft sets complex flag', spec.complex === true);
  let peakK = -1;
  let peakMag = 0;
  let offPeak = 0;
  for (let k = 0; k < size; k++) {
    const re = spec.bins[k * 2];
    const im = spec.bins[k * 2 + 1];
    const mag = Math.hypot(re, im) / size;
    if (mag > peakMag) {
      peakMag = mag;
      peakK = k;
    }
    if (k !== 10 && mag > offPeak) offPeak = mag;
  }
  check('complex exponential lands on positive bin 10 only', peakK === 10 && Math.abs(peakMag - 1) < 1e-3 && offPeak < 1e-3, `peakK=${peakK} mag=${peakMag} off=${offPeak}`);
  const back = ifftBlock.process({ spectrum: spec }, {}, ctx).signal as Signal;
  check('complex fft->ifft round-trips exact complex samples', (() => {
    if (back.complex !== true) return false;
    for (let i = 0; i < size * 2; i++) {
      if (Math.abs(back.samples[i] - cSig[i]) > 1e-4) return false;
    }
    return true;
  })());

  const bins = new Float32Array(size * 2);
  bins[60] = 3;
  bins[61] = -4;
  bins[400] = 1;
  bins[401] = 2;
  const rtSig = ifftBlock.process(
    { spectrum: { bins, fftSize: size, sampleRate: ctx.sampleRate, complex: true } },
    {},
    ctx,
  ).signal as Signal;
  let rtCplxErr = 0;
  for (let s = 0; s < size; s++) {
    let sr = 0;
    let si = 0;
    for (let k = 0; k < size; k++) {
      const ang = (2 * Math.PI * k * s) / size;
      sr += bins[k * 2] * Math.cos(ang) - bins[k * 2 + 1] * Math.sin(ang);
      si += bins[k * 2] * Math.sin(ang) + bins[k * 2 + 1] * Math.cos(ang);
    }
    rtCplxErr = Math.max(rtCplxErr, Math.abs(rtSig.samples[s * 2] - sr / size), Math.abs(rtSig.samples[s * 2 + 1] - si / size));
  }
  check('ifft of crafted complex bins matches naive IDFT/N', rtCplxErr < 1e-5, `maxErr=${rtCplxErr}`);
  check('ifft propagates complex flag', rtSig.complex === true);
  const realSpec = fftBlock.process(
    {
      signal: {
        samples: Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0]),
        sampleRate: ctx.sampleRate,
        duration: 4 / ctx.sampleRate,
      },
    },
    { size: '256' },
    ctx,
  ).spectrum as { complex?: boolean };
  check('fft of real signal leaves complex flag absent', realSpec.complex === undefined);
}

console.log('analyticSignal block:');
{
  check('analyticSignal registered', getBlock('analyticSignal') !== undefined);
  const anBlock = getBlock('analyticSignal')!;
  const dcSamples = new Float32Array(4000);
  for (let i = 0; i < 2000; i++) dcSamples[i * 2] = 0.5;
  const dcAn = anBlock.process(
    { in: { samples: dcSamples, sampleRate: ctx.sampleRate, duration: 0.02 } },
    {},
    ctx,
  ).signal as Signal;
  check('analytic DC passes exactly (real 0.5, imag 0)', (() => {
    if (dcAn.complex !== true) return false;
    for (let i = 0; i < 2000; i++) {
      if (dcAn.samples[i * 2] !== 0.5 || dcAn.samples[i * 2 + 1] !== 0) return false;
    }
    return true;
  })());
  const toneSamples = new Float32Array(4000);
  for (let i = 0; i < 2000; i++) toneSamples[i * 2] = Math.sin(2 * Math.PI * 10000 * (i / ctx.sampleRate));
  const toneAn = anBlock.process(
    { in: { samples: toneSamples, sampleRate: ctx.sampleRate, duration: 0.02 } },
    {},
    ctx,
  ).signal as Signal;
  let envDev = 0;
  let realDev = 0;
  for (let i = 40; i < 1960; i++) {
    const re = toneAn.samples[i * 2];
    const im = toneAn.samples[i * 2 + 1];
    envDev = Math.max(envDev, Math.abs(Math.hypot(re, im) - 1));
    realDev = Math.max(realDev, Math.abs(re - toneSamples[i * 2]));
  }
  check('analytic tone: |analytic| ~ tone amplitude in steady state (63-tap caveat)', envDev < 0.1, `envDev=${envDev.toFixed(4)}`);
  check('analytic tone: real part preserved in steady state', realDev < 0.02, `realDev=${realDev.toFixed(4)}`);
  check('analytic tone: first sample real finite (edge caveat)', Number.isFinite(toneAn.samples[0]));
  check('analytic output carries complex flag', toneAn.complex === true);
  const cPassthrough = new Float32Array([1, 2, 3, 4, 5, 6]);
  const anC = anBlock.process(
    { in: { samples: cPassthrough, sampleRate: ctx.sampleRate, duration: 3 / ctx.sampleRate, complex: true } },
    {},
    ctx,
  ).signal as Signal;
  check('analytic complex input is exact passthrough copy', (() => {
    for (let i = 0; i < 6; i++) if (anC.samples[i] !== cPassthrough[i]) return false;
    return anC.complex === true && anC.samples !== cPassthrough;
  })());
  const anPartial = anBlock.process({}, {}, ctx);
  check('analytic missing input returns {}', Object.keys(anPartial).length === 0);
  let signErr = 0;
  for (let i = 40; i < 1960; i++) {
    const target = -Math.cos(2 * Math.PI * 10000 * (i / ctx.sampleRate));
    signErr = Math.max(signErr, Math.abs(toneAn.samples[i * 2 + 1] - target));
  }
  check('analytic textbook sign: imag ~ -cos for sin input (z = x + jH)', signErr < 0.1, `signErr=${signErr.toFixed(4)}`);
  const segStart = 512;
  const segLen = 1024;
  const seg = new Float32Array(segLen * 2);
  for (let i = 0; i < segLen; i++) {
    seg[i * 2] = toneAn.samples[(segStart + i) * 2];
    seg[i * 2 + 1] = toneAn.samples[(segStart + i) * 2 + 1];
  }
  fftInPlace(seg, -1);
  const toneBin = Math.round((10000 / ctx.sampleRate) * segLen);
  let posPeak = 0;
  let negPeak = 0;
  for (let k = toneBin - 3; k <= toneBin + 3; k++) posPeak = Math.max(posPeak, Math.hypot(seg[k * 2], seg[k * 2 + 1]));
  for (let k = segLen - toneBin - 3; k <= segLen - toneBin + 3; k++) negPeak = Math.max(negPeak, Math.hypot(seg[k * 2], seg[k * 2 + 1]));
  check('analytic one-sided: positive bin dominates mirrored negative bin', posPeak > 10 * negPeak, `pos=${posPeak.toFixed(1)} neg=${negPeak.toFixed(1)}`);
}

console.log('complex awgn / phase noise:');
{
  const awgnBlock = getBlock('awgn')!;
  const noiseBlock = getBlock('noiseSource')!;
  const pnBlock = getBlock('phaseNoise')!;
  const sigma = 0.3;
  const zeroReal: Signal = { samples: new Float32Array(4000), sampleRate: ctx.sampleRate, duration: 0.02 };
  const awgnZero = awgnBlock.process({ in: zeroReal }, { ...defaultParams('awgn'), sigma, seed: 1 }, ctx).signal as Signal;
  const noiseRef = noiseBlock.process({}, { ...defaultParams('noiseSource'), sigma, seed: 1 }, ctx).signal as Signal;
  check('AGENTS invariant: awgn(seed 1) on zeros == noiseSource(seed 1) sample-wise', (() => {
    for (let i = 0; i < 4000; i++) if (awgnZero.samples[i] !== noiseRef.samples[i]) return false;
    return true;
  })());
  check('awgn real input stays flagless', awgnZero.complex === undefined);

  const n = 500;
  const cIn = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    cIn[i * 2] = Math.cos(2 * Math.PI * 1000 * (i / ctx.sampleRate));
    cIn[i * 2 + 1] = Math.sin(2 * Math.PI * 1000 * (i / ctx.sampleRate));
  }
  const cSig: Signal = { samples: cIn, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate, complex: true };
  const rand = mulberry32(7);
  const expect = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const [g0, g1] = gaussPair(rand);
    expect[i * 2] = cIn[i * 2] + sigma * g0;
    expect[i * 2 + 1] = cIn[i * 2 + 1] + sigma * g1;
  }
  const awgnC = awgnBlock.process({ in: cSig }, { ...defaultParams('awgn'), sigma, seed: 7 }, ctx).signal as Signal;
  check('complex awgn adds independent sigma*g per component (PRNG order exact)', (() => {
    for (let i = 0; i < n * 2; i++) if (awgnC.samples[i] !== expect[i]) return false;
    return awgnC.complex === true;
  })());
  const awgnC0 = awgnBlock.process({ in: cSig }, { ...defaultParams('awgn'), sigma: 0, seed: 7 }, ctx).signal as Signal;
  check('complex awgn sigma 0 passthrough keeps flag', (() => {
    for (let i = 0; i < n * 2; i++) if (awgnC0.samples[i] !== cIn[i]) return false;
    return awgnC0.complex === true;
  })());

  const pnC = pnBlock.process({ in: cSig }, { ...defaultParams('phaseNoise'), sigma: 0.05, seed: 3 }, ctx).signal as Signal;
  check('complex phase noise first sample untouched', pnC.samples[0] === cIn[0] && pnC.samples[1] === cIn[1]);
  check('complex phase noise keeps unit magnitude at small sigma', (() => {
    for (let i = 0; i < n; i++) {
      if (Math.abs(Math.hypot(pnC.samples[i * 2], pnC.samples[i * 2 + 1]) - 1) > 0.05) return false;
    }
    return pnC.complex === true;
  })());
  const pnC2 = pnBlock.process({ in: cSig }, { ...defaultParams('phaseNoise'), sigma: 0.05, seed: 3 }, ctx).signal as Signal;
  check('complex phase noise deterministic', (() => {
    for (let i = 0; i < n * 2; i++) if (pnC.samples[i] !== pnC2.samples[i]) return false;
    return true;
  })());
  let pnCRotated = false;
  for (let i = 2; i < n * 2; i++) if (pnC.samples[i] !== cIn[i]) pnCRotated = true;
  check('complex phase noise actually rotates (imag moves)', pnCRotated);
  const pnC0 = pnBlock.process({ in: cSig }, { ...defaultParams('phaseNoise'), sigma: 0, seed: 3 }, ctx).signal as Signal;
  check('complex phase noise sigma 0 passthrough keeps flag', (() => {
    for (let i = 0; i < n * 2; i++) if (pnC0.samples[i] !== cIn[i]) return false;
    return pnC0.complex === true;
  })());

  const dcC = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) dcC[i * 2] = 0.5;
  const pnDC = pnBlock.process(
    { in: { samples: dcC, sampleRate: ctx.sampleRate, duration: n / ctx.sampleRate, complex: true } },
    { ...defaultParams('phaseNoise'), sigma: 5, seed: 3 },
    ctx,
  ).signal as Signal;
  let dcDev = 0;
  for (let i = 0; i < n * 2; i++) dcDev = Math.max(dcDev, Math.abs(pnDC.samples[i] - dcC[i]));
  check('complex phase noise passes pure DC exactly (mean excluded)', dcDev === 0, `maxDev=${dcDev}`);
}

console.log('complex stft flag:');
{
  const stftBlock = getBlock('stft')!;
  const cSig = new Float32Array(2000 * 2);
  for (let i = 0; i < 2000; i++) {
    cSig[i * 2] = Math.cos(2 * Math.PI * 1000 * (i / ctx.sampleRate));
    cSig[i * 2 + 1] = Math.sin(2 * Math.PI * 1000 * (i / ctx.sampleRate));
  }
  const sg = stftBlock.process(
    { signal: { samples: cSig, sampleRate: ctx.sampleRate, duration: 0.02, complex: true } },
    defaultParams('stft'),
    ctx,
  ).spectrogram as { frames: Float32Array[]; complex?: boolean };
  check('complex stft sets complex flag', sg.complex === true);
  check('complex stft frame count unchanged (28)', sg.frames.length === 28);
  const rSig = new Float32Array(2000 * 2);
  for (let i = 0; i < 2000; i++) rSig[i * 2] = Math.sin(2 * Math.PI * 1000 * (i / ctx.sampleRate));
  const sgR = stftBlock.process(
    { signal: { samples: rSig, sampleRate: ctx.sampleRate, duration: 0.02 } },
    defaultParams('stft'),
    ctx,
  ).spectrogram as { complex?: boolean };
  check('real stft leaves complex flag absent', sgR.complex === undefined);
}

console.log('history:');
const histDoc = (id: string): PersistedDoc => ({
  version: 1,
  settings: { sampleRate: 100000, duration: 0.02 },
  nodes: [{ id, position: { x: 0, y: 0 }, data: { blockType: 'sineSource', params: {} } }],
  edges: [],
});
const d0 = histDoc('d0');
const d1 = histDoc('d1');
const d2 = histDoc('d2');

const h0 = createHistory(d0);
check('history starts empty', h0.past.length === 0 && h0.future.length === 0 && h0.current === d0);
check('undo at start returns null', undoHistory(h0) === null);
check('redo at end returns null', redoHistory(h0) === null);

const h1 = pushHistory(h0, d1);
check('commit pushes one past step', h1.past.length === 1 && h1.past[0] === d0 && h1.current === d1);
check('no-op commit skipped', pushHistory(h1, d1) === h1);
const h2 = pushHistory(h1, d2);
check('second commit clears redo', h2.past.length === 2 && h2.future.length === 0);

const u1 = undoHistory(h2);
check('undo yields previous doc', u1 !== null && u1.doc === d1 && u1.history.current === d1);
check('undo records redo step', u1 !== null && u1.history.future[0] === d2);
const r1 = u1 ? redoHistory(u1.history) : null;
check('redo restores next doc', r1 !== null && r1.doc === d2 && r1.history.current === d2);
const branched = u1 ? pushHistory(u1.history, histDoc('branch')) : null;
check('new edit after undo clears redo', branched !== null && branched.future.length === 0 && branched.past.length === 2);

let capped = createHistory(d0);
for (let i = 0; i < 60; i++) capped = pushHistory(capped, histDoc(`n${i}`));
check('history capped at limit', capped.past.length === HISTORY_LIMIT);
check('oldest steps evicted', capped.past[0].nodes[0].id === 'n9');
check('capped history still undoable', undoHistory(capped)?.doc.nodes[0].id === 'n58');

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');