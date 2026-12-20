import type { NodeChangeset } from '@xyflow/react';
import { clearStorage, storedDoc } from './storage-mock';
import { isSpectrogram } from '../src/engine/types';
import { converterForDomains, domainMismatchMessage, useRFStore, type BlockFlowNode } from '../src/state/store';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    console.log(`  ok  ${name}`);
  } else {
    failures++;
    console.error(`FAIL  ${name} ${detail}`);
  }
}

const s = () => useRFStore.getState();

function positionChange(nodeId: string, x: number, y: number, dragging?: boolean): NodeChangeset<BlockFlowNode> {
  return {
    applyTo: (nodes: BlockFlowNode[]) =>
      nodes.map((n) => (n.id === nodeId ? { ...n, position: { x, y } } : n)),
    [Symbol.iterator]: () =>
      [{ type: 'position', id: nodeId, position: { x, y }, dragging }][Symbol.iterator](),
  } as unknown as NodeChangeset<BlockFlowNode>;
}

async function main() {
  console.log('store: add / undo / redo');
  s().resetGraph();
  check('reset starts with 4 nodes', s().nodes.length === 4);
  check('fresh history has no steps', !s().canUndo && !s().canRedo);
  s().addNode('gain', { x: 10, y: 10 });
  const gainId = s().nodes[s().nodes.length - 1].id;
  check('add creates one step', s().nodes.length === 5 && s().canUndo && !s().canRedo);
  s().undo();
  check('undo removes added node', s().nodes.length === 4 && !s().canUndo && s().canRedo);
  s().redo();
  check(
    'redo restores added node',
    s().nodes.length === 5 && !s().canRedo && s().nodes.some((n) => n.id === gainId),
  );

  console.log('store: gesture gating');
  s().beginGesture();
  s().setParam(gainId, 'gainDb', 6);
  s().setParam(gainId, 'gainDb', 12);
  s().endGesture();
  check('knob gesture applies final value', s().nodes.find((n) => n.id === gainId)?.data.params.gainDb === 12);
  s().undo();
  check('knob gesture is one step', s().nodes.find((n) => n.id === gainId)?.data.params.gainDb === 0);
  s().setParam(gainId, 'gainDb', 3);
  check('point param change clears redo', !s().canRedo);

  console.log('store: coalesced edits');
  s().setName(gainId, 'A');
  s().setName(gainId, 'AB');
  check('name updates immediately', s().nodes.find((n) => n.id === gainId)?.data.name === 'AB');
  await new Promise((r) => setTimeout(r, 450));
  check('coalesced name survives the flush window', s().nodes.find((n) => n.id === gainId)?.data.name === 'AB');
  s().undo();
  check('two keystrokes undo as one step', s().nodes.find((n) => n.id === gainId)?.data.name === undefined);
  s().setSettings({ sampleRate: 50000 });
  s().setSettings({ sampleRate: 60000 });
  await new Promise((r) => setTimeout(r, 450));
  check('coalesced settings land', s().settings.sampleRate === 60000);
  s().undo();
  check('settings undo restores Fs', s().settings.sampleRate === 100000);

  console.log('store: node drag as one gesture');
  const beforeDrag = s().nodes.find((n) => n.id === gainId)!.position;
  s().onNodesChange(positionChange(gainId, 10, 10, true));
  s().onNodesChange(positionChange(gainId, 20, 20, true));
  s().onNodesChange(positionChange(gainId, 30, 30, false));
  check(
    'drag applies final position',
    s().nodes.find((n) => n.id === gainId)!.position.x === 30,
  );
  s().undo();
  const afterUndo = s().nodes.find((n) => n.id === gainId)!.position;
  check('drag undoes to original position', afterUndo.x === beforeDrag.x && afterUndo.y === beforeDrag.y);

  console.log('store: reset and import are undoable');
  s().resetGraph();
  check('reset restores the default graph', s().nodes.length === 4 && s().canUndo && !s().canRedo);
  s().undo();
  check('undo restores pre-reset graph', s().nodes.length === 5 && s().canRedo);
  const beforeImport = { settings: s().settings, viewport: s().viewport };
  const doc = {
    version: 1 as const,
    settings: { sampleRate: 50000, duration: 0.01 },
    nodes: [
      {
        id: 'imported-1',
        position: { x: 5, y: 5 },
        data: { blockType: 'sineSource', params: {} },
      },
    ],
    edges: [],
    viewport: { x: 7, y: 8, zoom: 1.2 },
  };
  s().loadGraph(doc);
  check(
    'import applies graph, settings and viewport',
    s().nodes.length === 1 &&
      s().settings.sampleRate === 50000 &&
      s().viewport?.x === 7 &&
      s().viewport?.y === 8 &&
      s().viewport?.zoom === 1.2,
  );
  s().undo();
  check(
    'undo import restores graph but keeps viewport',
    s().nodes.length === 5 &&
      s().settings.sampleRate === beforeImport.settings.sampleRate &&
      s().viewport?.x === 7 &&
      s().viewport?.y === 8 &&
      s().canRedo,
  );
  s().setViewport({ x: 123, y: 45, zoom: 1.7 });
  s().undo();
  check(
    'pan/zoom is not an undo step',
    s().viewport?.x === 123 && s().viewport?.y === 45 && s().viewport?.zoom === 1.7,
  );

  console.log('store: STFT -> waterfall wiring');
  s().resetGraph();
  s().addNode('stft', { x: 100, y: 100 });
  s().addNode('waterfallGraph', { x: 600, y: 100 });
  const tone = s().nodes.find((n) => n.data.blockType === 'sineSource')!;
  const stft = s().nodes.find((n) => n.data.blockType === 'stft')!;
  const sink = s().nodes.find((n) => n.data.blockType === 'waterfallGraph')!;
  s().onConnect({ source: tone.id, sourceHandle: 'signal', target: stft.id, targetHandle: 'signal' });
  s().onConnect({
    source: stft.id,
    sourceHandle: 'spectrogram',
    target: sink.id,
    targetHandle: 'spectrogram',
  });
  const edgesConnected = s().edges.length;
  check('STFT graph has no errors', Object.keys(s().errors).length === 0, JSON.stringify(s().errors));
  check('waterfall receives a spectrogram', isSpectrogram(s().inputs[sink.id]?.spectrogram));
  s().undo();
  check(
    'undoing a connection is one step',
    s().edges.length === edgesConnected - 1 && Object.keys(s().errors).length === 0 && s().canRedo,
  );
  check('time to spectrogram hints STFT', converterForDomains('time', 'spectrogram') === 'STFT');
  check(
    'freq to spectrogram hints IFFT then STFT',
    converterForDomains('freq', 'spectrogram') === 'IFFT then STFT',
  );
  check('spectrogram to time has no converter', converterForDomains('spectrogram', 'time') === null);
  check(
    'time/freq converters unchanged',
    converterForDomains('time', 'freq') === 'FFT' && converterForDomains('freq', 'time') === 'IFFT',
  );
  check(
    'time to spectrogram message names STFT',
    domainMismatchMessage('time', 'spectrogram') ===
      'domain mismatch: time output into spectrogram input — convert with STFT',
  );
  check(
    'freq to spectrogram message names IFFT then STFT',
    domainMismatchMessage('freq', 'spectrogram') ===
      'domain mismatch: freq output into spectrogram input — convert with IFFT then STFT',
  );
  check(
    'spectrogram mismatch message omits converter hint',
    domainMismatchMessage('spectrogram', 'time') === 'domain mismatch: spectrogram output into time input',
  );

  console.log('store: autosave (300 ms debounce)');
  clearStorage();
  const autosaveTarget = s().nodes[0];
  s().setParam(autosaveTarget.id, 'frequency', 777);
  await new Promise((r) => setTimeout(r, 150));
  check('no autosave write before 300 ms', storedDoc() === null);
  await new Promise((r) => setTimeout(r, 250));
  const savedAfterParam = storedDoc();
  check(
    'param change persists after 300 ms',
    (savedAfterParam?.nodes as Array<Record<string, { data: { params: Record<string, unknown> } }>> | undefined)?.some(
      (n) => n.id === autosaveTarget.id && n.data.params.frequency === 777,
    ) === true,
  );
  s().setViewport({ x: 77, y: 0, zoom: 1 });
  await new Promise((r) => setTimeout(r, 400));
  check('viewport-only change persists', (storedDoc()?.viewport as { x: number } | undefined)?.x === 77);

  console.log('store: reset clears storage, autosave rewrites default');
  clearStorage();
  s().resetGraph();
  check('resetGraph clears storage synchronously', storedDoc() === null);
  await new Promise((r) => setTimeout(r, 400));
  check('autosave rewrites the default doc', (storedDoc()?.nodes as unknown[] | undefined)?.length === 4);

  console.log('store: reset does not corrupt block defaults');
  const defaultsBefore = JSON.stringify(s().nodes.find((n) => n.id === 'sineSource-1')?.data.params);
  s().setParam('sineSource-1', 'frequency', 4321);
  s().resetGraph();
  check(
    'default params pristine after mutate + reset',
    JSON.stringify(s().nodes.find((n) => n.id === 'sineSource-1')?.data.params) === defaultsBefore,
  );

  if (failures > 0) {
    console.error(`\n${failures} store check(s) failed`);
    process.exit(1);
  }
  console.log('\nall store checks passed');
  process.exit(0);
}

main();
