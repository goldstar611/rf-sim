import { useRFStore } from '../state/store';

export function Toast() {
  const toast = useRFStore((s) => s.toast);
  if (!toast) return null;
  return (
    <div className="toast" role="status" aria-live="polite">
      {toast}
    </div>
  );
}
