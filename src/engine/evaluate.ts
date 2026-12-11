import { getBlock } from './registry';
import type { EdgeSignal, EngineContext, EngineEdge, EngineNode, EvalResult } from './types';
import { isSpectrum } from './types';

export function evaluate(
  nodes: EngineNode[],
  edges: EngineEdge[],
  ctx: EngineContext,
): EvalResult {
  const results: Record<string, Record<string, EdgeSignal | undefined>> = {};
  const inputsById: Record<string, Record<string, EdgeSignal | undefined>> = {};
  const errors: Record<string, string> = {};

  const byId = new Map<string, EngineNode>();
  for (const n of nodes) byId.set(n.id, n);

  const indegree = new Map<string, number>();
  const outgoing = new Map<string, EngineEdge[]>();
  for (const n of nodes) {
    indegree.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
    outgoing.get(e.source)!.push(e);
  }

  const queue: string[] = [];
  for (const n of nodes) {
    if ((indegree.get(n.id) ?? 0) === 0) queue.push(n.id);
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    for (const e of outgoing.get(id) ?? []) {
      const d = (indegree.get(e.target) ?? 0) - 1;
      indegree.set(e.target, d);
      if (d === 0) queue.push(e.target);
    }
  }

  const ordered = new Set(order);
  for (const n of nodes) {
    if (!ordered.has(n.id)) {
      errors[n.id] = 'cycle detected';
    }
  }

  for (const id of order) {
    const node = byId.get(id)!;
    const def = getBlock(node.type);
    if (!def) {
      errors[id] = `unknown block type: ${node.type}`;
      continue;
    }

    const inputs: Record<string, EdgeSignal | undefined> = {};
    for (const e of edges) {
      if (e.target !== id || !e.targetHandle) continue;
      const upstream = results[e.source];
      const port = e.sourceHandle ?? 'signal';
      inputs[e.targetHandle] = upstream?.[port];
    }
    inputsById[id] = inputs;

    let domainError: string | undefined;
    for (const p of def.inputs) {
      const sig = inputs[p.key];
      if (!sig) continue;
      const domain = isSpectrum(sig) ? 'freq' : 'time';
      if (domain !== p.domain) {
        domainError = `domain mismatch (${domain} signal into '${p.key}' ${p.domain} port)`;
        break;
      }
    }
    if (domainError) {
      errors[id] = domainError;
      results[id] = {};
      continue;
    }

    const connected = Object.values(inputs).filter((s): s is EdgeSignal => s !== undefined);
    if (connected.length > 1) {
      const rates = new Set(connected.map((s) => s.sampleRate));
      if (rates.size > 1) {
        const [a, b] = [...rates];
        errors[id] = `sample rate mismatch (${a} Hz vs ${b} Hz) — connect a resampler block`;
        results[id] = {};
        continue;
      }
    }

    try {
      results[id] = def.process(inputs, node.params, ctx);
    } catch (err) {
      errors[id] = err instanceof Error ? err.message : 'process failed';
    }
  }

  return { results, inputs: inputsById, errors };
}