import { ApiError } from '@qiu-creator/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../i18n.js';
import { m } from './messages.js';

export type Apply<A> = (action: A) => Promise<boolean>;

// Refreshes from other devices must never overwrite the result of a newer local action.
export function useRemote<S, A>(api: { list: () => Promise<S>; apply: (input: A) => Promise<S> }) {
  const [data, setData] = useState<S | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const writing = useRef(false);
  const seq = useRef(0);
  const refresh = useCallback(
    async (manual = false) => {
      if (writing.current || (!manual && document.hidden)) return;
      const n = ++seq.current;
      try {
        const next = await api.list();
        if (n === seq.current) {
          setData(next);
          if (manual) setError(null);
        }
      } catch (e) {
        if (n === seq.current) setError(errorText(e));
      }
    },
    [api],
  );

  useEffect(() => {
    const read = () => void refresh();
    void refresh(true);
    const id = window.setInterval(read, 15000);
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      ++seq.current;
      window.clearInterval(id);
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [refresh]);

  const apply: Apply<A> = async (action) => {
    if (writing.current) return false;
    writing.current = true;
    const n = ++seq.current;
    setBusy(true);
    setError(null);
    try {
      const next = await api.apply(action);
      if (n === seq.current) setData(next);
      return true;
    } catch (e) {
      if (n === seq.current && e instanceof ApiError && e.status === 409) {
        try {
          const next = await api.list();
          if (n === seq.current) setData(next);
        } catch {
          if (n === seq.current) setData(null);
        }
      }
      if (n === seq.current)
        setError(e instanceof ApiError && e.status === 409 ? m('conflict') : errorText(e));
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  return { data, error, busy, apply, refresh: () => refresh(true) };
}
