import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { DeviceCertificate, PairedDevice, RelayStatus } from '@qiu-creator/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { remoteState, type PendingSwitch, type RemoteState } from './remote-access.js';

export interface RemoteAccess {
  /** null until the first answer. */
  status: RelayStatus | null;
  state: RemoteState | null;
  loadFailed: boolean;
  pending: PendingSwitch;
  /** The last switch that did not go through. */
  switchFailed: PendingSwitch;
  certificates: readonly DeviceCertificate[] | null;
  paired: readonly PairedDevice[];
  devicesFailed: boolean;
  setEnabled: (on: boolean) => void;
  refresh: () => Promise<void>;
  /** Have the service check the way in from outside now. */
  check: () => Promise<void>;
  checking: boolean;
  checkFailed: boolean;
  /** Ask more often while a phone may be registering. */
  setWatching: (on: boolean) => void;
}

const POLL_MS = 5000;
const FAST_POLL_MS = 2000;

/**
 * The relay state for 設定: read once for the category dot and 本機服務, then
 * polled while the 外出連線 page is open (the service sends no event for it).
 */
export function useRemoteAccess(
  client: CreatorHubClient,
  open: boolean,
  dataEpoch: number,
): RemoteAccess {
  const [status, setStatus] = useState<RelayStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState<PendingSwitch>(null);
  const [switchFailed, setSwitchFailed] = useState<PendingSwitch>(null);
  const [certificates, setCertificates] = useState<readonly DeviceCertificate[] | null>(null);
  const [paired, setPaired] = useState<readonly PairedDevice[]>([]);
  const [devicesFailed, setDevicesFailed] = useState(false);
  const [watching, setWatching] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  // An answer asked for before a newer question or a switch is out of date.
  const turn = useRef(0);

  const refresh = useCallback(async () => {
    turn.current += 1;
    const mine = turn.current;
    const [s, c, d] = await Promise.allSettled([
      client.relay.status(),
      open ? client.relay.listCertificates() : Promise.resolve(null),
      open ? client.devices.list() : Promise.resolve(null),
    ]);
    if (mine !== turn.current) return;
    setLoadFailed(s.status === 'rejected');
    if (s.status === 'fulfilled') setStatus(s.value);
    if (!open) return;
    setDevicesFailed(c.status === 'rejected' || d.status === 'rejected');
    if (c.status === 'fulfilled' && c.value !== null) setCertificates(c.value.items);
    if (d.status === 'fulfilled' && d.value !== null) setPaired(d.value.items);
  }, [client, open]);

  useEffect(
    () => () => {
      turn.current += 1;
    },
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh, dataEpoch]);

  const state = status === null ? null : remoteState(status, pending);
  const fast = watching || state === 'starting';
  useEffect(() => {
    if (!open || pending !== null || checking) return;
    const timer = setInterval(() => void refresh(), fast ? FAST_POLL_MS : POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [open, pending, checking, fast, refresh]);

  const check = useCallback(async () => {
    turn.current += 1;
    const mine = turn.current;
    setChecking(true);
    setCheckFailed(false);
    try {
      const next = await client.relay.check();
      if (mine === turn.current) {
        setStatus(next);
        setLoadFailed(false);
      }
    } catch {
      if (mine === turn.current) {
        setCheckFailed(true);
        await refresh();
      }
    } finally {
      setChecking(false);
    }
  }, [client, refresh]);

  const setEnabled = useCallback(
    (on: boolean) => {
      turn.current += 1;
      setPending(on ? 'on' : 'off');
      setSwitchFailed(null);
      setCheckFailed(false);
      client.relay
        .update({ enabled: on })
        .then((next) => {
          turn.current += 1;
          setStatus(next);
        })
        .catch(() => {
          setSwitchFailed(on ? 'on' : 'off');
        })
        .finally(() => {
          setPending(null);
        });
    },
    [client],
  );

  return {
    status,
    state,
    loadFailed,
    pending,
    switchFailed,
    certificates,
    paired,
    devicesFailed,
    setEnabled,
    refresh,
    check,
    checking,
    checkFailed,
    setWatching,
  };
}
