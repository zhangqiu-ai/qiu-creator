import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { RelayStatus } from '@qiu-creator/contracts';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from './Dialog.js';
import { formatDate, formatNumber, formatRelative, t } from './i18n.js';
import { Icon } from './Icon.js';
import { devicePlatformLabel, formatCountdown, remainingPairingSeconds } from './mobile-pairing.js';
import {
  canRegister,
  directRules,
  EXPIRY_WARNING_DAYS,
  groupCode,
  newlyRegistered,
  qrArt,
  remoteDevices,
  type QrArt,
  type RemoteDevice,
  type RemoteState,
} from './remote-access.js';
import { isRestoring, restoringText } from './restoring.js';
import type { RemoteAccess } from './use-remote-access.js';

async function copyText(text: string): Promise<boolean> {
  try {
    if (window.creatorhub !== undefined) await window.creatorhub.copyText(text);
    else await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const ago = (iso: string) => formatRelative((Date.parse(iso) - Date.now()) / 1000);

function CopyButton({
  text,
  label,
  name,
  ghost = false,
}: {
  text: string;
  label: string;
  name?: string;
  ghost?: boolean;
}) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (result === null) return;
    const timer = setTimeout(() => {
      setResult(null);
    }, 2000);
    return () => {
      clearTimeout(timer);
    };
  }, [result]);
  return (
    <button
      type="button"
      className={ghost ? 'btn btn--ghost btn--small' : 'btn btn--small'}
      aria-label={result === null ? name : undefined}
      onClick={() => {
        void copyText(text).then((ok) => {
          setResult(ok ? 'copied' : 'failed');
        });
      }}
    >
      <Icon name={result === 'copied' ? 'check' : 'copy'} size={14} />
      {result === 'copied'
        ? t('common.copied')
        : result === 'failed'
          ? t('remoteAccess.copyFailed')
          : label}
    </button>
  );
}

/** 設定 › 外出連線 (PT-20261215-001): the switch, adding a phone, the phones added. */
export function RemoteAccessSettings({
  client,
  remote,
}: {
  client: CreatorHubClient;
  remote: RemoteAccess;
}) {
  const { status, state } = remote;
  const [dialog, setDialog] = useState<'on' | 'steps' | null>(null);
  const [reloading, setReloading] = useState(false);
  // The first phone: its QR code opens by itself once remote access is up.
  const [offerQr, setOfferQr] = useState(false);

  const reload = () => {
    setReloading(true);
    void remote.refresh().finally(() => {
      setReloading(false);
    });
  };
  const recheck = () => void remote.check();

  return (
    <section className="set-sec" aria-labelledby="set-remote">
      <header className="set-h">
        <h1 id="set-remote" className="set-h__title" tabIndex={-1}>
          {t('remoteAccess.title')}
        </h1>
        <div className="set-h__r">
          {(state === 'ok' || state === 'slow') && (
            <button
              type="button"
              className="btn btn--small"
              disabled={remote.checking}
              onClick={recheck}
            >
              <Icon name="refresh" size={14} />
              {t('common.recheck')}
            </button>
          )}
        </div>
      </header>

      {status === null || state === null ? (
        <div className="set-list">
          {remote.loadFailed ? (
            <div className="set-row" role="alert">
              <span className="set-row__k muted">{t('remoteAccess.loadFailed')}</span>
              <button
                type="button"
                className="btn btn--small"
                disabled={reloading}
                onClick={reload}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : (
            <div className="set-row" aria-busy="true">
              <span className="skel skel--line" style={{ width: '55%' }} />
            </div>
          )}
        </div>
      ) : (
        <>
          <section className="set-g" aria-label={t('remoteAccess.title')}>
            <div className="set-list">
              <SwitchRow
                remote={remote}
                status={status}
                state={state}
                onTurnOn={() => {
                  setDialog('on');
                }}
              />
              {!remote.loadFailed && (
                <Notice
                  state={state}
                  checking={remote.checking}
                  onSteps={() => {
                    setDialog('steps');
                  }}
                  onRetry={recheck}
                  onRestart={() => {
                    remote.setEnabled(true);
                  }}
                />
              )}
              <div className="set-row">
                <div className="set-row__k">
                  <b>{t('remoteAccess.sleepTitle')}</b>
                  <span className="set-row__wrap">{t('remoteAccess.sleepHint')}</span>
                </div>
                <span className="set-row__v">
                  {status.sleep === 'active'
                    ? t('remoteAccess.sleepActive')
                    : status.sleep === 'on_battery'
                      ? t('remoteAccess.sleepBattery')
                      : status.enabled
                        ? t('remoteAccess.sleepInactive')
                        : t('remoteAccess.sleepAfterOn')}
                </span>
              </div>
            </div>
          </section>
          <RegisterSection
            client={client}
            remote={remote}
            state={state}
            offer={offerQr}
            onOffered={() => {
              setOfferQr(false);
            }}
          />
          <DeviceSection client={client} remote={remote} />
        </>
      )}

      {dialog === 'on' && (
        <Dialog
          title={t('remoteAccess.onTitle')}
          width={440}
          onClose={() => {
            setDialog(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDialog(null);
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn--primary dialog__primary"
                data-autofocus
                onClick={() => {
                  setDialog(null);
                  setOfferQr(remote.certificates?.length === 0);
                  remote.setEnabled(true);
                }}
              >
                {t('remoteAccess.turnOn')}
              </button>
            </>
          }
        >
          <div className="form">
            <p>{t('remoteAccess.onBody')}</p>
            <p className="muted">{t('remoteAccess.onNote')}</p>
          </div>
        </Dialog>
      )}
      {dialog === 'steps' && status !== null && (
        <StepsDialog
          rules={directRules(status)}
          onClose={() => {
            setDialog(null);
          }}
          onDone={() => {
            setDialog(null);
            recheck();
          }}
        />
      )}
    </section>
  );
}

const DOT: Readonly<Partial<Record<RemoteState, 'ok' | 'warn' | 'bad' | 'run'>>> = {
  closing: 'run',
  starting: 'run',
  ok: 'ok',
  slow: 'warn',
  unreachable: 'bad',
  start_failed: 'bad',
  keys_unavailable: 'bad',
};

function stateLabel(state: RemoteState): string {
  switch (state) {
    case 'not_configured':
      return t('remoteAccess.stNotConfigured');
    case 'disabled':
      return t('remoteAccess.stDisabled');
    case 'off':
      return t('remoteAccess.stOff');
    case 'closing':
      return t('remoteAccess.stClosing');
    case 'starting':
      return t('remoteAccess.stStarting');

    case 'ok':
      return t('remoteAccess.stOk');
    case 'slow':
      return t('remoteAccess.stSlow');
    default:
      return t('remoteAccess.stBad');
  }
}

function stateHint(state: RemoteState, status: RelayStatus): string {
  switch (state) {
    case 'not_configured':
      return t('remoteAccess.hintNotConfigured');
    case 'disabled':
      return t('remoteAccess.hintDisabled');
    case 'off':
      return t('remoteAccess.switchOff');
    case 'closing':
      return t('remoteAccess.hintClosing');
    case 'starting':
      return t('remoteAccess.hintStarting');

    case 'ok':
    case 'slow': {
      const check = status.check;
      if (check === null) return t('remoteAccess.hintStarting');
      return check.latency_ms === null
        ? t('settingsPages.checkedAt', { when: ago(check.checked_at) })
        : t('remoteAccess.hintChecked', {
            when: ago(check.checked_at),
            ms: formatNumber(Math.round(check.latency_ms)),
          });
    }
    default:
      return t('remoteAccess.hintBad');
  }
}

function SwitchRow({
  remote,
  status,
  state,
  onTurnOn,
}: {
  remote: RemoteAccess;
  status: RelayStatus;
  state: RemoteState;
  onTurnOn: () => void;
}) {
  // A state that can no longer be read is not shown as the current one.
  const dot = remote.loadFailed ? undefined : DOT[state];
  const locked = state === 'not_configured' || state === 'disabled';
  const checked = remote.pending === 'on' || (remote.pending === null && status.enabled && !locked);
  return (
    <div className="set-row">
      <label className="set-row__k" htmlFor="remote-switch">
        <b>{t('remoteAccess.title')}</b>
        <span className="set-row__wrap num">
          {remote.loadFailed ? t('remoteAccess.loadFailed') : stateHint(state, status)}
        </span>
        {remote.checkFailed && !remote.loadFailed && (
          <span className="set-err set-row__wrap" role="alert">
            {t('remoteAccess.checkFailed')}
          </span>
        )}
        {remote.switchFailed !== null && (
          <span className="set-err set-row__wrap" role="alert">
            {remote.switchFailed === 'on'
              ? t('remoteAccess.turnOnFailed')
              : t('remoteAccess.turnOffFailed')}
          </span>
        )}
      </label>
      <div className="ra-acts">
        <span role="status" className={dot === undefined ? 'set-st' : `set-st set-st--${dot}`}>
          {dot !== undefined && <i aria-hidden="true" />}
          {!remote.loadFailed && stateLabel(state)}
        </span>
        <Switch
          id="remote-switch"
          className="set-switch"
          checked={checked}
          disabled={locked || remote.pending !== null}
          onCheckedChange={(on, details) => {
            if (on) {
              // Turning on says first what it does to sleep; off happens at once.
              details.cancel();
              onTurnOn();
            } else {
              remote.setEnabled(false);
            }
          }}
        >
          <SwitchThumb className="set-switch__thumb" />
        </Switch>
      </div>
    </div>
  );
}

function Notice({
  state,
  checking,
  onSteps,
  onRetry,
  onRestart,
}: {
  state: RemoteState;
  checking: boolean;
  onSteps: () => void;
  onRetry: () => void;
  onRestart: () => void;
}) {
  const text = (title: string, body: string) => (
    <>
      <Icon name="alert" size={16} />
      <div className="ra-note__t">
        <b>{title}</b>
        <span>{body}</span>
      </div>
    </>
  );
  const retry = (run: () => void) => (
    <button type="button" className="btn btn--small" disabled={checking} onClick={run}>
      {t('remoteAccess.retryNow')}
    </button>
  );
  switch (state) {
    case 'slow':
      return (
        <div className="ra-note" role="status">
          {text(t('remoteAccess.slowTitle'), t('remoteAccess.slowBody'))}
          <button type="button" className="btn btn--small" onClick={onSteps}>
            {t('remoteAccess.showSteps')}
          </button>
        </div>
      );
    case 'unreachable':
      return (
        <div className="ra-note ra-note--bad" role="alert">
          {text(t('remoteAccess.badTitle'), t('remoteAccess.badBody'))}
          <button type="button" className="btn btn--small" onClick={onSteps}>
            {t('remoteAccess.checkProxy')}
          </button>
          {retry(onRetry)}
        </div>
      );
    case 'start_failed':
      return (
        <div className="ra-note ra-note--bad" role="alert">
          {text(t('remoteAccess.startFailedTitle'), t('remoteAccess.startFailedBody'))}
          {retry(onRestart)}
        </div>
      );
    case 'keys_unavailable':
      return (
        <div className="ra-note ra-note--bad" role="alert">
          {text(t('remoteAccess.keysTitle'), t('remoteAccess.keysBody'))}
          {retry(onRestart)}
        </div>
      );
    default:
      return null;
  }
}

/**
 * The one-time code lives only in this component's memory: it goes when it
 * expires, when a phone used it, when the page is left and when remote access
 * is turned off; leaving it unused also ends it in the service. It is never
 * logged or stored.
 */
type Registration =
  | { step: 'closed' | 'loading' | 'expired' }
  | { step: 'failed'; message: string }
  | { step: 'open'; code: string; qr: QrArt; expiresAt: string; known: ReadonlySet<string> }
  | { step: 'done'; name: string };

const CLOSED: Registration = { step: 'closed' };
/** The countdown turns red for the last of it. */
const SOON_SECONDS = 30;

function RegisterSection({
  client,
  remote,
  state,
  offer,
  onOffered,
}: {
  client: CreatorHubClient;
  remote: RemoteAccess;
  state: RemoteState;
  offer: boolean;
  onOffered: () => void;
}) {
  const { status, certificates, paired, setWatching } = remote;
  const can = canRegister(status, remote.pending);
  const [reg, setReg] = useState<Registration>(CLOSED);
  const [byCode, setByCode] = useState(false);
  const [left, setLeft] = useState(0);
  /** Answers to a request the user has since closed are dropped. */
  const request = useRef(0);

  /** Making and ending codes in the order they were asked for. */
  const calls = useRef<Promise<unknown>>(Promise.resolve());
  /** A code was asked for and neither used nor expired. */
  const live = useRef(false);

  /** Ends the code in the service too, even one whose answer is still on its way. */
  const endCode = useCallback(() => {
    request.current += 1;
    if (!live.current) return;
    live.current = false;
    // If this fails the code still runs out by itself.
    calls.current = calls.current.then(() => client.relay.cancelCode()).catch(() => undefined);
  }, [client]);
  const close = useCallback(() => {
    endCode();
    setReg(CLOSED);
    setByCode(false);
  }, [endCode]);
  const show = useCallback(() => {
    request.current += 1;
    const mine = request.current;
    setReg({ step: 'loading' });
    setByCode(false);
    live.current = true;
    const answer = calls.current.then(async () => {
      const before = await client.relay.listCertificates();
      return { before, made: await client.relay.createCode() };
    });
    calls.current = answer.catch(() => undefined);
    answer
      .then(({ before, made }) => {
        if (mine !== request.current) return;
        setLeft(remainingPairingSeconds(made.expires_at));
        setReg({
          step: 'open',
          code: made.code,
          qr: qrArt(made.link),
          expiresAt: made.expires_at,
          known: new Set(before.items.map((c) => c.id)),
        });
      })
      .catch((err: unknown) => {
        if (mine !== request.current) return;
        live.current = false;
        setReg({
          step: 'failed',
          message: isRestoring(err) ? restoringText() : t('remoteAccess.qrFailed'),
        });
      });
  }, [client]);

  useEffect(() => endCode, [endCode]);
  useEffect(() => {
    if (!can) close();
  }, [can, close]);
  useEffect(() => {
    if (!offer || !can) return;
    onOffered();
    show();
  }, [offer, can, onOffered, show]);

  const expiresAt = reg.step === 'open' ? reg.expiresAt : null;
  useEffect(() => {
    setWatching(expiresAt !== null);
    if (expiresAt === null) return;
    const tick = () => {
      const seconds = remainingPairingSeconds(expiresAt);
      setLeft(seconds);
      if (seconds <= 0) {
        live.current = false;
        setReg({ step: 'expired' });
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      clearInterval(timer);
      setWatching(false);
    };
  }, [expiresAt, setWatching]);

  useEffect(() => {
    if (reg.step !== 'open' || certificates === null) return;
    const fresh = newlyRegistered(certificates, reg.known);
    if (fresh === null) return;
    live.current = false;
    const name = paired.find((d) => d.id === fresh.device_id)?.name;
    setReg({ step: 'done', name: name ?? t('remoteAccess.unnamedDevice') });
  }, [reg, certificates, paired]);

  const busy = reg.step === 'loading';
  const opened = reg.step !== 'closed' && reg.step !== 'failed';
  const hint = can
    ? t('remoteAccess.registerHome')
    : state === 'off' || state === 'closing'
      ? t('remoteAccess.registerOff')
      : state === 'start_failed' || state === 'keys_unavailable'
        ? t('remoteAccess.registerNotReady')
        : t('remoteAccess.registerStarting');

  return (
    <section className="set-g" aria-labelledby="set-g-remote-add">
      <h2 className="set-g__t" id="set-g-remote-add">
        {t('remoteAccess.registerGroup')}
      </h2>
      <div className="set-list">
        <div className="set-row set-row--top pair-row">
          <div className="pair-row__head">
            <div className="set-row__k">
              <b>{t('remoteAccess.registerTitle')}</b>
              <span className="set-row__wrap">{hint}</span>
            </div>
            {opened ? (
              <button type="button" className="btn btn--small" onClick={close}>
                {reg.step === 'done' ? t('common.done') : t('common.cancel')}
              </button>
            ) : (
              <button
                type="button"
                className={can ? 'btn btn--primary btn--small' : 'btn btn--small'}
                disabled={!can}
                onClick={show}
              >
                {t('remoteAccess.showQr')}
              </button>
            )}
          </div>

          {reg.step === 'failed' && (
            <p className="set-err" role="alert">
              {reg.message}
            </p>
          )}
          {reg.step === 'done' && (
            <div className="ra-done" role="status">
              <Icon name="checkCircle" size={16} />
              {t('remoteAccess.registered', { name: reg.name })}
              <span>{t('remoteAccess.registeredHint')}</span>
            </div>
          )}
          {busy && (
            <div className="ra-qr" aria-busy="true">
              <div className="ra-qr__plate ra-qr__plate--empty" />
              <span className="faint" role="status">
                {t('remoteAccess.qrLoading')}
              </span>
            </div>
          )}
          {reg.step === 'expired' && (
            <div className="ra-qr">
              <div className="ra-qr__plate ra-qr__plate--empty">
                <span role="status">{t('remoteAccess.expired')}</span>
                <button type="button" className="btn btn--primary btn--small" onClick={show}>
                  {t('remoteAccess.regenerate')}
                </button>
              </div>
              <span>{t('remoteAccess.expiredHint')}</span>
            </div>
          )}
          {reg.step === 'open' && (
            <div className="ra-qr">
              <div className="ra-qr__plate">
                <svg
                  viewBox={`0 0 ${String(reg.qr.size)} ${String(reg.qr.size)}`}
                  shapeRendering="crispEdges"
                  role="img"
                  aria-label={t('remoteAccess.qrAlt')}
                >
                  <path d={reg.qr.path} fill="currentColor" />
                </svg>
              </div>
              <div className="ra-qr__r">
                {byCode ? (
                  <>
                    <span>{t('remoteAccess.codeHint')}</span>
                    <span className="ra-code" role="group" aria-label={t('remoteAccess.codeLabel')}>
                      {groupCode(reg.code)}
                    </span>
                    <CopyButton text={reg.code} label={t('remoteAccess.copyCode')} />
                  </>
                ) : (
                  <ol className="ra-qr__steps">
                    <li>{t('remoteAccess.step1')}</li>
                    <li>{t('remoteAccess.step2')}</li>
                    <li>{t('remoteAccess.step3')}</li>
                  </ol>
                )}
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => {
                    setByCode(!byCode);
                  }}
                >
                  {byCode ? t('remoteAccess.useQr') : t('remoteAccess.useCode')}
                </button>
                <span
                  className={left <= SOON_SECONDS ? 'ra-qr__time ra-qr__time--soon' : 'ra-qr__time'}
                >
                  {t('remoteAccess.remaining', { time: formatCountdown(left) })}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function DeviceSection({ client, remote }: { client: CreatorHubClient; remote: RemoteAccess }) {
  const [revoking, setRevoking] = useState<RemoteDevice | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const rows =
    remote.certificates === null ? null : remoteDevices(remote.certificates, remote.paired);
  const nameOf = (d: RemoteDevice) => d.name ?? t('remoteAccess.unnamedDevice');

  const revoke = (device: RemoteDevice) => {
    setRevoking(null);
    setBusyId(device.deviceId);
    setFailedId(null);
    void Promise.allSettled(
      device.certificateIds.map((id) => client.relay.revokeCertificate(id)),
    ).then(async (results) => {
      if (results.some((r) => r.status === 'rejected')) setFailedId(device.deviceId);
      await remote.refresh();
      setBusyId(null);
    });
  };

  let body: ReactNode;
  if (rows === null) {
    body = remote.devicesFailed ? (
      <div className="set-row">
        <span className="set-row__k muted">{t('remoteAccess.devicesFailed')}</span>
        <button type="button" className="btn btn--small" onClick={() => void remote.refresh()}>
          {t('common.retry')}
        </button>
      </div>
    ) : (
      <div className="set-row" aria-busy="true">
        <span className="skel skel--line" style={{ width: '55%' }} />
      </div>
    );
  } else if (rows.length === 0) {
    body = (
      <div className="set-row">
        <span className="set-row__k faint">{t('remoteAccess.devicesEmpty')}</span>
      </div>
    );
  } else {
    body = rows.map((d) => (
      <div key={d.deviceId} className="set-row set-row--top">
        <span className="set-row__ic" aria-hidden="true">
          <Icon name="phone" />
        </span>
        <div className="set-row__k">
          <div className="pair-dev__head">
            <b>{nameOf(d)}</b>
            {d.platform !== null && <span className="chip">{devicePlatformLabel(d.platform)}</span>}
            {d.inUse && <span className="chip chip--ok">{t('remoteAccess.inUse')}</span>}
          </div>
          <span className="set-row__wrap num">
            {d.lastUsedAt === null
              ? t('remoteAccess.neverUsed')
              : t('remoteAccess.usedAt', { when: ago(d.lastUsedAt) })}
            {' · '}
            {d.daysLeft === 0 ? (
              <span className="ra-soon">{t('remoteAccess.expiredDevice')}</span>
            ) : d.daysLeft <= EXPIRY_WARNING_DAYS ? (
              <span className="ra-soon">
                {t('remoteAccess.expiresSoon', { count: d.daysLeft })}
              </span>
            ) : (
              t('remoteAccess.expiresOn', { date: formatDate(new Date(d.expiresAt)) })
            )}
          </span>
          {failedId === d.deviceId && (
            <span className="set-err set-row__wrap" role="alert">
              {t('remoteAccess.revokeFailed')}
            </span>
          )}
        </div>
        {d.certificateIds.length > 0 && (
          <div className="set-row__acts">
            <button
              type="button"
              className="btn btn--ghost btn--small"
              disabled={busyId !== null}
              aria-label={t('remoteAccess.revokeNamed', { name: nameOf(d) })}
              onClick={() => {
                setRevoking(d);
              }}
            >
              {busyId === d.deviceId ? t('remoteAccess.revoking') : t('remoteAccess.revoke')}
            </button>
          </div>
        )}
      </div>
    ));
  }

  return (
    <section className="set-g" aria-labelledby="set-g-remote-devices">
      <h2 className="set-g__t" id="set-g-remote-devices">
        {t('remoteAccess.devicesGroup')}
        {rows !== null && rows.length > 0 && <span className="set-g__r num">{rows.length}</span>}
      </h2>
      <div className="set-list">{body}</div>
      {rows !== null && rows.length > 0 && remote.state === 'off' && (
        <p className="set-fn">{t('remoteAccess.devicesKept')}</p>
      )}
      {revoking !== null && (
        <Dialog
          title={t('remoteAccess.revokeTitle', { name: nameOf(revoking) })}
          width={440}
          onClose={() => {
            setRevoking(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                data-autofocus
                onClick={() => {
                  setRevoking(null);
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn--danger-solid dialog__primary"
                onClick={() => {
                  revoke(revoking);
                }}
              >
                {t('remoteAccess.revoke')}
              </button>
            </>
          }
        >
          <div className="form">
            <p>{t('remoteAccess.revokeBody')}</p>
            <p className="muted">{t('remoteAccess.revokeNote')}</p>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function StepsDialog({
  rules,
  onClose,
  onDone,
}: {
  rules: readonly string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const ruleStep = (
    <li>
      {t('remoteAccess.addRules', { count: rules.length })}
      <ul className="ra-rules">
        {rules.map((rule, i) => (
          <li key={rule}>
            <code className="mono">{rule}</code>
            <CopyButton
              text={rule}
              label={t('common.copy')}
              name={t('remoteAccess.copyRule', { n: i + 1 })}
              ghost
            />
          </li>
        ))}
      </ul>
    </li>
  );
  const last = (
    <>
      {ruleStep}
      <li>{t('remoteAccess.moveTop')}</li>
      <li>{t('remoteAccess.reconnect')}</li>
    </>
  );
  return (
    <Dialog
      title={t('remoteAccess.stepsTitle')}
      width={560}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
          <button
            type="button"
            className="btn btn--primary dialog__primary"
            data-autofocus
            onClick={onDone}
          >
            {t('remoteAccess.stepsDone')}
          </button>
        </>
      }
    >
      <Tabs defaultValue="mac" loop>
        <TabsList className="ra-tabs" aria-label={t('remoteAccess.stepsFor')}>
          <TabsTab value="mac">Mac</TabsTab>
          <TabsTab value="iphone">iPhone</TabsTab>
        </TabsList>
        <TabsPanel value="mac">
          <ol className="ra-steps">
            <li>{t('remoteAccess.macOpen')}</li>
            {last}
          </ol>
        </TabsPanel>
        <TabsPanel value="iphone">
          <ol className="ra-steps">
            <li>{t('remoteAccess.phoneOpen')}</li>
            <li>{t('remoteAccess.phoneRules')}</li>
            {last}
          </ol>
        </TabsPanel>
      </Tabs>
      <p className="muted ra-steps__note">{t('remoteAccess.stepsNote')}</p>
    </Dialog>
  );
}
