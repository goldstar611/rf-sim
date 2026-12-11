import { registerBlock } from '../registry';
import type { BlockDef } from '../types';

const freqGraph: BlockDef = {
  type: 'freqGraph',
  label: 'Freq Graph',
  category: 'sink',
  inputs: [{ key: 'spectrum', label: 'spectrum', domain: 'freq' }],
  outputs: [],
  params: [],
  process: () => ({}),
};

registerBlock(freqGraph);