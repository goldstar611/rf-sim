export function isEditableTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
  );
}

let chordPending = false;

export function setChordPending(v: boolean): void {
  chordPending = v;
}

export function isChordPending(): boolean {
  return chordPending;
}
