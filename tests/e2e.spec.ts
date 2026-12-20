import { expect, test, type Locator, type Page } from '@playwright/test';

const STORAGE_KEY = 'web-rf-sim.graph';

interface DocNode {
  id: string;
  position: { x: number; y: number };
  data: {
    blockType: string;
    name?: string;
    params?: Record<string, unknown>;
    plot?: {
      auto?: boolean;
      panY?: boolean;
      view?: { start?: number; end?: number; yMin?: number; yMax?: number } | null;
    };
  };
}

interface Doc {
  version?: number;
  nodes: DocNode[];
  edges: unknown[];
  settings: { sampleRate: number; duration: number };
}

async function freshApp(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate((k) => localStorage.removeItem(k), STORAGE_KEY);
  await page.reload();
  await expect(page.locator('.react-flow')).toBeVisible();
}

function flowNode(page: Page, id: string): Locator {
  return page.locator(`.react-flow__node[data-id="${id}"]`);
}

function menuName(label: string): RegExp {
  return new RegExp(label.split('').join('\\s*'), 'i');
}

async function readDoc(page: Page): Promise<Doc | null> {
  return page.evaluate((k) => {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as Doc) : null;
  }, STORAGE_KEY);
}

async function docNode(page: Page, id: string): Promise<DocNode | undefined> {
  const doc = await readDoc(page);
  return doc?.nodes.find((n) => n.id === id);
}

async function pollDoc(page: Page, fn: (doc: Doc | null) => boolean, timeout = 5000): Promise<void> {
  await expect.poll(async () => fn(await readDoc(page)), { timeout }).toBe(true);
}

async function blur(page: Page): Promise<void> {
  await page.locator('.toolbar-hint').click();
}

async function dragConnect(page: Page, from: Locator, to: Locator): Promise<void> {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await expect(to).toHaveClass(/port-valid/, { timeout: 3000 });
  await page.mouse.up();
}

async function dragNode(page: Page, nodeSel: string, dx: number, dy: number): Promise<void> {
  const cat = page.locator(`${nodeSel} .block-cat`);
  const box = await cat.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
}

const waterfallDoc: Doc = {
  version: 1 as const,
  settings: { sampleRate: 100000, duration: 0.02 },
  edges: [
    { id: 'e-1', source: 'sineSource-1', sourceHandle: 'signal', target: 'stft-2', targetHandle: 'signal' },
    { id: 'e-2', source: 'stft-2', sourceHandle: 'spectrogram', target: 'waterfallGraph-3', targetHandle: 'spectrogram' },
  ],
  nodes: [
    {
      id: 'sineSource-1',
      position: { x: 0, y: 0 },
      data: { blockType: 'sineSource', name: 'Tone', params: { frequency: 1000, amplitude: 1, phase: 0 } },
    },
    {
      id: 'stft-2',
      position: { x: 340, y: 0 },
      data: { blockType: 'stft', params: { size: '256', window: 'hann', hop: '4' } },
    },
    {
      id: 'waterfallGraph-3',
      position: { x: 700, y: 0 },
      data: { blockType: 'waterfallGraph', params: {} },
    },
  ],
} as Doc;

const WF_ID = 'waterfallGraph-3';
const T_MAX = ((28 - 1) * 64) / 100000;
const F_MAX = 50000;

test('default AM graph loads and evaluates', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.react-flow')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Sine Source' })).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'AM Modulator' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'File' })).toBeVisible();
});

test('STFT and waterfall wire up by drag and wire tool; waterfall renders the tone', async ({ page }) => {
  await freshApp(page);

  await page.keyboard.press('u');
  await expect(page.getByRole('menuitem', { name: menuName('STFT') })).toBeVisible();
  await page.keyboard.press('t');
  await expect(page.locator('.react-flow__node[data-id^="stft-"]')).toHaveCount(1);

  await page.keyboard.press('g');
  await expect(page.getByRole('menuitem', { name: menuName('Waterfall Graph') })).toBeVisible();
  await page.keyboard.press('w');
  await expect(page.locator('.react-flow__node[data-id^="waterfallGraph-"]')).toHaveCount(1);

  await dragNode(page, '[data-id^="waterfallGraph-"]', 500, 80);
  await dragNode(page, '[data-id^="stft-"]', 60, 400);
  await page.keyboard.press('a');
  await page.waitForTimeout(300);

  const stftIn = page.locator('[data-id^="stft-"] .react-flow__handle.port-time');
  const stftOut = page.locator('[data-id^="stft-"] .react-flow__handle.port-spectrogram');
  const wfIn = page.locator('[data-id^="waterfallGraph-"] .react-flow__handle.port-spectrogram');
  const sineOut = page.locator('[data-id="sineSource-1"] .react-flow__handle.port-time');
  for (const handle of [stftIn, stftOut, wfIn, sineOut]) {
    await expect(handle).toHaveCount(1);
  }
  await expect(page.locator('.legend-dot.dot-spectrogram')).toBeVisible();
  await expect(page.locator('.legend-dot.dot-time')).toBeVisible();

  await dragConnect(page, sineOut, stftIn);
  await expect(page.locator('.react-flow__edge')).toHaveCount(4);

  await page.keyboard.press('w');
  await expect(page.locator('.wire-banner')).toContainText('click source node');
  await page.locator('[data-id^="stft-"] .block-cat').click();
  await expect(page.locator('.wire-banner')).toContainText('click sink node to connect');
  await page.locator('[data-id^="waterfallGraph-"] .block-cat').click();
  await expect(page.locator('.wire-banner')).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(5);

  await pollDoc(page, (doc) => {
    const wf = doc?.nodes.find((n) => n.id.startsWith('waterfallGraph-'));
    return wf !== undefined && doc!.edges.length === 5;
  });

  const sums = await page.evaluate((sel: string) => {
    const canvas = document.querySelector(sel) as HTMLCanvasElement | null;
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const dpr = window.devicePixelRatio || 1;
    return [
      [317, 249],
      [317, 133],
    ].map(([cx, cy]) => {
      const d = ctx.getImageData(Math.round(cx * dpr), Math.round(cy * dpr), 1, 1).data;
      return d[0] + d[1] + d[2];
    });
  }, '[data-id^="waterfallGraph-"] canvas.plot-canvas');
  expect(sums).not.toBeNull();
  expect(sums![0]).toBeGreaterThan(150);
  expect(sums![1]).toBeLessThan(100);
});

test('cross-domain drag-connect is rejected with red ring and toast', async ({ page }) => {
  await freshApp(page);

  await page.keyboard.press('g');
  await page.keyboard.press('w');
  await expect(page.locator('.react-flow__node[data-id^="waterfallGraph-"]')).toHaveCount(1);
  await dragNode(page, '[data-id^="waterfallGraph-"]', 500, 80);
  await page.keyboard.press('a');
  await page.waitForTimeout(300);

  const sineOut = page.locator('[data-id="sineSource-1"] .react-flow__handle.port-time');
  const wfIn = page.locator('[data-id^="waterfallGraph-"] .react-flow__handle.port-spectrogram');
  const a = await sineOut.boundingBox();
  const b = await wfIn.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await expect(wfIn).toHaveClass(/port-invalid/, { timeout: 3000 });
  await page.mouse.up();

  const toast = page.locator('.toast');
  await expect(toast).toContainText('domain mismatch');
  await expect(toast).toContainText('STFT');
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
});

test('waterfall autoscale capture, wheel zoom, drag pan, pan y and undo per gesture', async ({ page }) => {
  await page.addInitScript((doc) => localStorage.setItem('web-rf-sim.graph', JSON.stringify(doc)), waterfallDoc);
  await page.goto('/');
  await expect(flowNode(page, WF_ID)).toBeVisible();

  const canvas = flowNode(page, WF_ID).locator('canvas.plot-canvas');
  const autoscale = flowNode(page, WF_ID).getByRole('button', { name: 'autoscale' });

  await autoscale.click();
  await expect(flowNode(page, WF_ID).getByRole('button', { name: 'pan y' })).toBeVisible();
  await expect(flowNode(page, WF_ID).locator('.plot-hint')).toContainText('shift+wheel');
  await pollDoc(page, (doc) => {
    const plot = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot;
    return (
      plot?.auto === false &&
      plot?.view?.start === 0 &&
      plot?.view?.end === T_MAX &&
      plot?.view?.yMin === 0 &&
      plot?.view?.yMax === F_MAX
    );
  });

  const box = await canvas.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -120);
  let startWheel = 0;
  await pollDoc(page, (doc) => {
    const plot = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot;
    if (!plot?.view) return false;
    const span = (plot.view.end ?? 0) - (plot.view.start ?? 0);
    if (Math.abs(span - T_MAX / 1.25) > 1e-3) return false;
    startWheel = plot.view.start ?? 0;
    return true;
  });

  await page.mouse.down();
  await page.mouse.move(cx - 150, cy, { steps: 8 });
  await page.mouse.up();
  let startPan = 0;
  await pollDoc(page, (doc) => {
    const start = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view?.start;
    if (typeof start !== 'number') return false;
    if (start <= startWheel + 1e-4) return false;
    startPan = start;
    return true;
  });

  await page.keyboard.press('Control+z');
  await pollDoc(page, (doc) => {
    const start = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view?.start;
    return typeof start === 'number' && Math.abs(start - startWheel) < 1e-6;
  });

  await page.keyboard.press('Control+z');
  await pollDoc(page, (doc) => {
    const plot = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot;
    return plot?.view?.start === 0 && plot?.view?.end === T_MAX;
  });

  await page.keyboard.press('Control+z');
  await pollDoc(page, (doc) => doc?.nodes.find((n) => n.id === WF_ID)?.data.plot === undefined);

  await page.keyboard.press('Control+Shift+z');
  await pollDoc(page, (doc) => {
    const plot = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot;
    return plot?.view?.start === 0 && plot?.view?.end === T_MAX;
  });
  await page.keyboard.press('Control+Shift+z');
  await pollDoc(page, (doc) => {
    const start = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view?.start;
    return typeof start === 'number' && Math.abs(start - startWheel) < 1e-6;
  });
  await page.keyboard.press('Control+Shift+z');
  await pollDoc(page, (doc) => {
    const start = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view?.start;
    return typeof start === 'number' && Math.abs(start - startPan) < 1e-6;
  });

  await page.keyboard.press('Control+z');
  await page.keyboard.down('Shift');
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Shift');
  let fSpan = 0;
  await pollDoc(page, (doc) => {
    const view = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view;
    if (typeof view?.yMin !== 'number' || typeof view?.yMax !== 'number') return false;
    fSpan = view.yMax - view.yMin;
    return Math.abs(fSpan - F_MAX / 1.25) < 1e-3 && view.yMin > 0;
  });

  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Shift');
  await pollDoc(page, (doc) => {
    const view = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view;
    if (typeof view?.yMin !== 'number') return false;
    return Math.abs(view.yMax! - view.yMin! - F_MAX / 1.5625) < 1e-3;
  });

  const beforePanY = (await docNode(page, WF_ID))?.data.plot?.view?.yMin ?? 0;
  await flowNode(page, WF_ID).getByRole('button', { name: 'pan y' }).click();
  await pollDoc(page, (doc) => doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.panY === true);

  const cy2 = (await canvas.boundingBox()).y + (await canvas.boundingBox()).height / 2;
  const cx2 = (await canvas.boundingBox()).x + (await canvas.boundingBox()).width / 2;
  await page.mouse.move(cx2, cy2);
  await page.mouse.down();
  await page.mouse.move(cx2, cy2 + 40, { steps: 6 });
  await page.mouse.up();
  await pollDoc(page, (doc) => {
    const yMin = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view?.yMin;
    return typeof yMin === 'number' && yMin > beforePanY + 4000;
  });
});

test('waterfall colors stay calibrated to the whole spectrogram across pan and zoom', async ({ page }) => {
  await page.addInitScript((doc) => localStorage.setItem('web-rf-sim.graph', JSON.stringify(doc)), waterfallDoc);
  await page.goto('/');
  await expect(flowNode(page, WF_ID)).toBeVisible();

  const canvas = flowNode(page, WF_ID).locator('canvas.plot-canvas');

  await flowNode(page, WF_ID).getByRole('button', { name: 'autoscale' }).click();
  await pollDoc(page, (doc) => doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.auto === false);

  const stripMax = async (frameLo: number, frameHi: number, binLo: number, binHi: number): Promise<number[]> => {
    return page.evaluate(
      ([fLo, fHi, kLo, kHi]) => {
        const canvas = document.querySelector('[data-id="waterfallGraph-3"] canvas.plot-canvas') as HTMLCanvasElement | null;
        if (!canvas) return null;
        const raw = localStorage.getItem('web-rf-sim.graph');
        if (!raw) return null;
        const doc = JSON.parse(raw) as Doc;
        const plot = doc.nodes.find((n) => n.id === 'waterfallGraph-3')?.data.plot;
        const view = plot && plot.auto === false && plot.view ? plot.view : null;
        const sr = 100000;
        const fftSize = 256;
        const hop = 64;
        const frames = 28;
        const lastBin = 128;
        const pw = 542;
        const ph = 242;
        const mLeft = 46;
        const mTop = 12;
        const start = view ? view.start ?? 0 : 0;
        const end = view ? view.end ?? 0.01728 : 0.01728;
        const yMin = view ? view.yMin ?? 0 : 0;
        const yMax = view ? view.yMax ?? 50000 : 50000;
        const binW = sr / fftSize;
        const i0 = Math.min(Math.max(Math.floor((start * sr) / hop), 0), frames - 1);
        const i1 = Math.min(Math.max(Math.ceil((end * sr) / hop), i0 + 1), frames - 1);
        const k0 = Math.min(Math.max(Math.floor(yMin / binW), 0), lastBin);
        const k1 = Math.min(Math.max(Math.ceil(yMax / binW), k0 + 1), lastBin);
        const cols = Math.min(pw, Math.max(1, i1 - i0 + 1));
        const rows = Math.min(ph, Math.max(1, k1 - k0 + 1));
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        const dpr = window.devicePixelRatio || 1;
        let best: number[] | null = null;
        let bestSum = -1;
        for (let f = Math.max(fLo, i0); f <= Math.min(fHi, i1); f++) {
          const c = Math.min(Math.max(Math.round(((f - i0) / (i1 - i0)) * (cols - 1)), 0), cols - 1);
          const x = mLeft + (c + 0.5) * (pw / cols);
          for (let k = Math.max(kLo, k0); k <= Math.min(kHi, k1); k++) {
            const r = Math.round(((k1 - k) / (k1 - k0)) * (rows - 1));
            const y = mTop + (r + 0.5) * (ph / rows);
            const d = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
            const s = d[0] + d[1] + d[2];
            if (s > bestSum) {
              bestSum = s;
              best = [d[0], d[1], d[2]];
            }
          }
        }
        return best;
      },
      [frameLo, frameHi, binLo, binHi],
    ) as Promise<number[]>;
  };

  const close = (a: number[] | null, b: number[] | null): boolean =>
    a !== null && b !== null && a.length === 3 && b.length === 3 && a.every((v, i) => Math.abs(v - b[i]) <= 8);
  const sum = (c: number[] | null): number => (c ? c[0] + c[1] + c[2] : -1);

  const toneBase = await stripMax(9, 11, 1, 5);
  const floorBase = await stripMax(9, 11, 90, 110);
  expect(sum(toneBase)).toBeGreaterThan(150);
  expect(sum(floorBase)).toBeLessThan(100);

  const box = await canvas.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -120);
  await pollDoc(page, (doc) => (doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view?.start ?? 0) !== 0);
  const toneZoom = await stripMax(9, 11, 1, 5);
  const floorZoom = await stripMax(9, 11, 90, 110);
  expect(close(toneBase, toneZoom)).toBe(true);
  expect(sum(floorZoom)).toBeLessThan(100);

  await page.mouse.move(cx, box.y + box.height - 21);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Shift');
  await pollDoc(page, (doc) => {
    const view = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view;
    return view?.yMin === 0 && view?.yMax === F_MAX / 1.25;
  });
  const toneFzoom = await stripMax(9, 11, 1, 5);
  const floorFzoom = await stripMax(9, 11, 90, 110);
  expect(close(toneBase, toneFzoom)).toBe(true);
  expect(sum(floorFzoom)).toBeLessThan(100);

  const startPan = (await docNode(page, WF_ID))?.data.plot?.view?.start ?? 0;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 150, cy, { steps: 8 });
  await page.mouse.up();
  await pollDoc(page, (doc) => (doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view?.start ?? 0) > startPan + 0.001);
  const tonePan = await stripMax(9, 11, 1, 5);
  const floorPan = await stripMax(9, 11, 90, 110);
  expect(close(toneBase, tonePan)).toBe(true);
  expect(sum(floorPan)).toBeLessThan(100);
  expect(sum(tonePan)).toBeGreaterThan(sum(floorPan));

  await page.mouse.move(cx, box.y + 13);
  let yMinOut = 0;
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Shift');
  await pollDoc(page, (doc) => {
    const view = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view;
    if (typeof view?.yMin !== 'number' || Math.abs((view.yMax ?? 0) - view.yMin - F_MAX / 1.5625) > 1) return false;
    if (view.yMin <= 2500) return false;
    yMinOut = view.yMin;
    return true;
  });
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Shift');
  await pollDoc(page, (doc) => {
    const view = doc?.nodes.find((n) => n.id === WF_ID)?.data.plot?.view;
    return (
      typeof view?.yMin === 'number' &&
      view.yMin > yMinOut + 1000 &&
      Math.abs((view.yMax ?? 0) - view.yMin - F_MAX / 1.953125) < 1
    );
  });
  const floorOut = await stripMax(9, 11, 90, 110);
  expect(close(floorBase, floorOut)).toBe(true);
  expect(sum(floorOut)).toBeLessThan(100);
});

test('knob and node drags commit one step; name and Fs edits coalesce', async ({ page }) => {
  await freshApp(page);

  const knobSvg = flowNode(page, 'sineSource-1')
    .locator('.knob', { hasText: 'Freq' })
    .locator('svg');
  const knobValue = knobSvg.locator('.knob-value');
  await expect(knobValue).toHaveText('1k');
  const kbox = await knobSvg.boundingBox();
  await page.mouse.move(kbox.x + 32, kbox.y + 32);
  await page.mouse.down();
  await page.mouse.move(kbox.x + 32, kbox.y - 88, { steps: 10 });
  await page.mouse.up();
  await expect(knobValue).toHaveText('50k');
  await pollDoc(
    page,
    (doc) => doc?.nodes.find((n) => n.id === 'sineSource-1')?.data.params?.frequency === 50000,
  );

  await page.keyboard.press('Control+z');
  await expect(knobValue).toHaveText('1k');
  await page.keyboard.press('Control+Shift+z');
  await expect(knobValue).toHaveText('50k');

  const cat = flowNode(page, 'amModulator-1').locator('.block-cat');
  const cbox = await cat.boundingBox();
  const ccx = cbox.x + cbox.width / 2;
  const ccy = cbox.y + cbox.height / 2;
  await page.mouse.move(ccx, ccy);
  await page.mouse.down();
  await page.mouse.move(ccx + 64, ccy + 48, { steps: 8 });
  await page.mouse.up();
  let moved: { x: number; y: number } | null = null;
  await pollDoc(page, (doc) => {
    const pos = doc?.nodes.find((n) => n.id === 'amModulator-1')?.position;
    if (!pos || (pos.x === 340 && pos.y === 140)) return false;
    moved = pos;
    return true;
  });
  const freqAfterNodeDrag = (await docNode(page, 'sineSource-1'))?.data.params?.frequency;

  await page.keyboard.press('Control+z');
  await pollDoc(page, (doc) => {
    const pos = doc?.nodes.find((n) => n.id === 'amModulator-1')?.position;
    return pos?.x === 340 && pos?.y === 140;
  });
  expect((await docNode(page, 'sineSource-1'))?.data.params?.frequency).toBe(50000);
  await page.keyboard.press('Control+Shift+z');
  await pollDoc(page, (doc) => {
    const pos = doc?.nodes.find((n) => n.id === 'amModulator-1')?.position;
    if (!pos) return false;
    return pos.x === moved!.x && pos.y === moved!.y;
  });
  expect((await docNode(page, 'sineSource-1'))?.data.params?.frequency).toBe(50000);
  expect(freqAfterNodeDrag).toBe(50000);

  const nameInput = flowNode(page, 'sineSource-1').locator('input.block-name');
  await nameInput.fill('Alpha');
  await nameInput.fill('Beta');
  await page.waitForTimeout(700);
  await expect(nameInput).toHaveValue('Beta');
  await blur(page);
  await page.keyboard.press('Control+z');
  await expect(nameInput).toHaveValue('Carrier');

  const fsInput = page.locator('input.tinput').first();
  await fsInput.fill('120000');
  await fsInput.press('Enter');
  await fsInput.fill('130000');
  await fsInput.press('Enter');
  await page.waitForTimeout(700);
  await expect(fsInput).toHaveValue('130000');
  await pollDoc(page, (doc) => doc?.settings.sampleRate === 130000);
  await blur(page);
  await page.keyboard.press('Control+z');
  await expect(fsInput).toHaveValue('100000');
  await pollDoc(page, (doc) => doc?.settings.sampleRate === 100000);
});

test('Alt menus, add-block chords, undo/redo states, Reset and Import undo', async ({ page }) => {
  await freshApp(page);
  page.on('dialog', (dialog) => dialog.accept());

  const undoItem = page.getByRole('menuitem', { name: 'Undo' });
  const redoItem = page.getByRole('menuitem', { name: 'Redo' });

  await page.keyboard.press('Alt+e');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(undoItem).toBeDisabled();
  await expect(redoItem).toBeDisabled();
  await page.keyboard.press('Escape');

  await page.keyboard.press('Alt+f');
  await expect(page.getByRole('menuitem', { name: 'Reset' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.keyboard.press('f');
  await expect(page.getByRole('menuitem', { name: menuName('Lowpass Filter') })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.keyboard.press('u');
  await page.keyboard.press('a');
  const added = page.locator('.react-flow__node[data-id^="add-"]');
  await expect(added).toHaveCount(1);

  await page.keyboard.press('Control+z');
  await expect(added).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(added).toHaveCount(1);

  await page.keyboard.press('Alt+e');
  await expect(undoItem).toBeEnabled();
  await expect(redoItem).toBeDisabled();
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+z');
  await page.keyboard.press('Alt+e');
  await expect(undoItem).toBeDisabled();
  await expect(redoItem).toBeEnabled();
  await redoItem.click();
  await expect(added).toHaveCount(1);

  await page.keyboard.press('u');
  await page.keyboard.press('r');
  const resampler = page.locator('.react-flow__node[data-id^="resampler-"]');
  await expect(resampler).toHaveCount(1);

  await page.keyboard.press('Alt+f');
  await page.getByRole('menuitem', { name: 'Reset' }).click();
  await pollDoc(page, (doc) => doc?.nodes.length === 4);
  await expect(page.locator('.react-flow__node[data-id^="resampler-"]')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(resampler).toHaveCount(1);
  await page.keyboard.press('Control+Shift+z');
  await expect(resampler).toHaveCount(0);

  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: 'graph.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        version: 1,
        settings: { sampleRate: 48000, duration: 0.01 },
        nodes: [{ id: 'gain-9', position: { x: 0, y: 0 }, data: { blockType: 'gain', params: { gainDb: -3 } } }],
        edges: [],
      }),
    ),
  });
  await expect(page.locator('.toast')).toContainText('graph imported');
  await expect(page.locator('.react-flow__node[data-id="gain-9"]')).toHaveCount(1);
  const fsInput = page.locator('input.tinput').first();
  await expect(fsInput).toHaveValue('48000');
  await blur(page);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.react-flow__node[data-id="gain-9"]')).toHaveCount(0);
  await expect(fsInput).toHaveValue('100000');

  await fileInput.setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{not valid'),
  });
  await expect(page.locator('.toast')).toContainText('import failed');
});

test('constellation graph wires to QAM source and renders the QPSK points', async ({ page }) => {
  await freshApp(page);

  await page.keyboard.press('m');
  await expect(page.getByRole('menuitem', { name: menuName('QAM Source') })).toBeVisible();
  await page.keyboard.press('q');
  await expect(page.locator('.react-flow__node[data-id^="qamSource-"]')).toHaveCount(1);

  await page.keyboard.press('g');
  await expect(page.getByRole('menuitem', { name: menuName('Constellation Graph') })).toBeVisible();
  await page.keyboard.press('c');
  await expect(page.locator('.react-flow__node[data-id^="constellationGraph-"]')).toHaveCount(1);

  await dragNode(page, '[data-id^="constellationGraph-"]', 500, 80);
  await dragNode(page, '[data-id^="qamSource-"]', 60, 400);
  await page.keyboard.press('a');
  await page.waitForTimeout(300);

  const qamOut = page.locator('[data-id^="qamSource-"] .react-flow__handle.port-time');
  const cgIn = page.locator('[data-id^="constellationGraph-"] .react-flow__handle.port-time');
  await expect(qamOut).toHaveCount(1);
  await expect(cgIn).toHaveCount(1);
  await dragConnect(page, qamOut, cgIn);
  await expect(page.locator('.react-flow__edge')).toHaveCount(4);

  await pollDoc(page, (doc) => doc !== null && doc.edges.length === 4);

  const pointPixels = await page.evaluate((sel: string) => {
    const canvas = document.querySelector(sel) as HTMLCanvasElement | null;
    if (!canvas) return -1;
    const ctx = canvas.getContext('2d');
    if (!ctx) return -1;
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    let points = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 100 && data[i + 1] > 150 && data[i + 2] > 180) points++;
    }
    return points;
  }, '[data-id^="constellationGraph-"] canvas.plot-canvas');
  expect(pointPixels).toBeGreaterThan(30);
});
