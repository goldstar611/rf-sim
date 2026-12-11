import { evaluate } from '../src/engine/evaluate';
import { defaultParams, registerBlock } from '../src/engine/registry';
import '../src/engine/blocks';
import type { BlockDef, EngineEdge, EngineNode, EngineContext } from '../src/engine/types';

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
  outputs: [{ key: 'signal', label: 'signal' }],
  params: [],
  process: (_inputs, _params, c: EngineContext) => {
    const n = Math.round(c.sampleRate * c.duration);
    return { signal: { samples: new Float32Array(n), sampleRate: c.sampleRate * 2, duration: c.duration } };
  },
};
registerBlock(doubleRate);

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
check('graph input receives AM signal', inputs.graph?.signal?.samples.length === 2000);
check('carrier length = 2000', results.carrier?.signal?.samples.length === 2000);
check('message length = 2000', results.message?.signal?.samples.length === 2000);
check('am output present', results.am?.signal?.samples.length === 2000);
check('graph has no outputs', results.graph !== undefined && Object.keys(results.graph).length === 0);

const am = results.am.signal.samples;
let peak = 0;
for (let i = 0; i < am.length; i++) peak = Math.max(peak, Math.abs(am[i]));
// mu=0.8, carrier amp=1 -> expected peak ~1.8
check('AM peak ~1.8', Math.abs(peak - 1.8) < 0.02, `got ${peak.toFixed(4)}`);

let maxDev = 0;
for (let i = 0; i < am.length; i++) {
  const t = i / ctx.sampleRate;
  const c = Math.sin(2 * Math.PI * 1000 * t);
  const m = Math.sin(2 * Math.PI * 100 * t);
  const expected = c * (1 + 0.8 * m);
  maxDev = Math.max(maxDev, Math.abs(am[i] - expected));
}
check('AM samples match (1+mu*m)*c', maxDev < 1e-5, `maxDev=${maxDev}`);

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
check('resampled length = 500', short.results.carrier?.signal?.samples.length === 500);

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
check('resampler length = 2000', res.results.rs?.signal?.samples.length === 2000);
check('resampler preserves duration', res.results.rs?.signal?.duration === 0.02);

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

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');