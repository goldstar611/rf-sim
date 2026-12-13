import { registerBlock } from '../registry';
import type { BlockDef } from '../types';

const waterfallGraph: BlockDef = {
  type: 'waterfallGraph',
  label: 'Waterfall Graph',
  category: 'graph',
  key: 'w',
  inputs: [{ key: 'spectrogram', label: 'spectrogram', domain: 'spectrogram' }],
  outputs: [],
  params: [],
  process: () => ({}),
};

registerBlock(waterfallGraph);
