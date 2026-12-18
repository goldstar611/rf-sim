import { registerBlock } from '../registry';
import type { BlockDef } from '../types';

const constellationGraph: BlockDef = {
  type: 'constellationGraph',
  label: 'Constellation Graph',
  category: 'graph',
  key: 'c',
  inputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  outputs: [],
  params: [],
  process: () => ({}),
};

registerBlock(constellationGraph);