import { registerBlock } from '../registry';
import type { BlockDef } from '../types';

const timeGraph: BlockDef = {
  type: 'timeGraph',
  label: 'Time Graph',
  category: 'graph',
  key: 't',
  inputs: [{ key: 'signal', label: 'signal', domain: 'time' }],
  outputs: [],
  params: [],
  process: () => ({}),
};

registerBlock(timeGraph);