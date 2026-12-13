import type { PersistedDoc } from './persistence';

export const HISTORY_LIMIT = 50;

export interface HistoryState {
  past: PersistedDoc[];
  future: PersistedDoc[];
  current: PersistedDoc;
}

export function createHistory(current: PersistedDoc): HistoryState {
  return { past: [], future: [], current };
}

export function sameDoc(a: PersistedDoc, b: PersistedDoc): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function appendPast(past: PersistedDoc[], doc: PersistedDoc): PersistedDoc[] {
  const next = [...past, doc];
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next;
}

export function pushHistory(history: HistoryState, next: PersistedDoc): HistoryState {
  if (sameDoc(history.current, next)) return history;
  return { past: appendPast(history.past, history.current), future: [], current: next };
}

export function undoHistory(history: HistoryState): { history: HistoryState; doc: PersistedDoc } | null {
  if (history.past.length === 0) return null;
  const doc = history.past[history.past.length - 1];
  return {
    doc,
    history: {
      past: history.past.slice(0, -1),
      future: [history.current, ...history.future].slice(0, HISTORY_LIMIT),
      current: doc,
    },
  };
}

export function redoHistory(history: HistoryState): { history: HistoryState; doc: PersistedDoc } | null {
  if (history.future.length === 0) return null;
  const doc = history.future[0];
  return {
    doc,
    history: {
      past: appendPast(history.past, history.current),
      future: history.future.slice(1),
      current: doc,
    },
  };
}
