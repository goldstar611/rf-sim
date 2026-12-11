import { registerBlock } from '../registry';
import type { BlockDef } from '../types';

const timeGraph: BlockDef = {
  type: 'timeGraph',
  label: 'Time Graph',
  category: 'sink',
  inputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  outputs: [],
  params: [],
  process: () => ({}),
};

registerBlock(timeGraph);