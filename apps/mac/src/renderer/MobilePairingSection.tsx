import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { CreatePairCodeResponse, PairedDevice } from '@qiu-creator/contracts';
import { useCallback, useEffect, useState } from 'react';
import { formatWhen } from './format.js';
import { t } from './i18n.js';
import { Icon } from './Icon.js';
import {
  activeDeviceCount,
  devicePlatformLabel,
  formatCountdown,
  formatPairingCode,
  remainingPairingSeconds,
  sortPairedDevices,
} from './mobile-pairing.js';
import { isRestoring, restoringText } from './restoring.js';

async function copyText(text: string): Promise<boolean> {
  try {
    if (window.creatorhub !== undefined) await window.creatorhub.copyText(text);
    else await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Settings -> Local service -> Mobile pairing (iPhone / iPad) (QC-232):
 * generates single-use 6-digit pairing codes with a live 5-minute countdown
 * and manages paired iPhone/iPad devices.
 */
export function MobilePairingSection({
  client,
  baseUrl,
  dataEpoch = 0,
}: {
  client: CreatorHubClient;
  baseUrl: string;
  dataEpoch?: number;
}) {
  const [pairCode, setPairCode] = useState<CreatePairCodeResponse | null>(null);
  const [remaining, setRemaining] = useState<number>(0);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [devices, setDevices] = useState<PairedDevice[] | null>(null);
  const [devicesFailed, setDevicesFailed] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<{ id: string; message: string } | null>(null);

  const loadDevices = useCallback(() => {
    client.devices
      .list()
      .then((res) => {
        setDevicesFailed(false);
        setDevices(sortPairedDevices(res.items));
      })
      .catch(() => {
        setDevicesFailed(true);
      });
  }, [client]);

  useEffect(loadDevices, [loadDevices, dataEpoch]);

  // Live 1-second countdown while a pairing code is active.
  useEffect(() => {
    if (pairCode === null) return;
    const sync = () => {
      setRemaining(remainingPairingSeconds(pairCode.expires_at));
    };
    sync();
    const timer = setInterval(sync, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [pairCode]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, 2000);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const handleGenerate = () => {
    setGenerating(true);
    setGenerateError(null);
    setCopied(false);
    client.devices
      .createPairCode()
      .then((res) => {
        setPairCode(res);
        setRemaining(remainingPairingSeconds(res.expires_at));
        setGenerating(false);
      })
      .catch((err: unknown) => {
        setGenerating(false);
        setGenerateError(isRestoring(err) ? restoringText() : t('mobilePairing.generateFailed'));
      });
  };

  const handleRevoke = (device: PairedDevice) => {
    setRevokingId(device.id);
    setRevokeError(null);
    client.devices
      .revoke(device.id)
      .then(() => {
        setRevokingId(null);
        loadDevices();
      })
      .catch((err: unknown) => {
        setRevokingId(null);
        setRevokeError({
          id: device.id,
          message: isRestoring(err) ? restoringText() : t('mobilePairing.revokeFailed'),
        });
      });
  };

  const activeCount = activeDeviceCount(devices);
  const expired = pairCode !== null && remaining <= 0;

  return (
    <>
      <section className="set-g" aria-labelledby="set-g-mobile">
        <h2 className="set-g__t" id="set-g-mobile">
          {t('mobilePairing.sectionTitle')}
        </h2>
        <div className="set-list">
          <div className="set-row set-row--top pair-row">
            <div className="pair-row__head">
              <div className="set-row__k">
                <b>{t('mobilePairing.pairCodeTitle')}</b>
                <span className="set-row__wrap">{t('mobilePairing.pairCodeHint')}</span>
              </div>
              <button
                type="button"
                className={pairCode === null ? 'btn btn--primary btn--small' : 'btn btn--small'}
                disabled={generating}
                onClick={handleGenerate}
              >
                {generating
                  ? t('mobilePairing.generating')
                  : pairCode === null
                    ? t('mobilePairing.generateCode')
                    : t('mobilePairing.regenerateCode')}
              </button>
            </div>

            {generateError !== null && (
              <p className="set-err" role="alert">
                {generateError}
              </p>
            )}

            {pairCode !== null && (
              <div
                className={expired ? 'pair-code pair-code--expired' : 'pair-code'}
                role="status"
                aria-live="polite"
              >
                <div className="pair-code__main">
                  <span className="pair-code__digits num" data-testid="pairing-code">
                    {formatPairingCode(pairCode.code)}
                  </span>
                  <span className="pair-code__meta num">
                    {expired
                      ? t('mobilePairing.expired')
                      : t('mobilePairing.expiresIn', { time: formatCountdown(remaining) })}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={expired}
                  onClick={() => {
                    void copyText(pairCode.code).then((ok) => {
                      if (ok) setCopied(true);
                    });
                  }}
                >
                  <Icon name={copied ? 'check' : 'copy'} size={14} />
                  {copied ? t('mobilePairing.copiedCode') : t('mobilePairing.copyCode')}
                </button>
              </div>
            )}
          </div>

          <div className="set-row set-row--top">
            <div className="set-row__k">
              <b>{t('mobilePairing.connectionLabel')}</b>
              <span className="set-row__wrap mono">
                {t('mobilePairing.connectionHint', { url: baseUrl })}
              </span>
            </div>
          </div>
        </div>
        <p className="set-fn">{t('mobilePairing.securityNote')}</p>
      </section>

      <section className="set-g" aria-labelledby="set-g-devices">
        <h2 className="set-g__t" id="set-g-devices">
          {t('mobilePairing.devicesTitle')}
          {activeCount > 0 && <span className="set-g__r num">{activeCount}</span>}
        </h2>
        <div className="set-list">
          {devicesFailed ? (
            <div className="set-row">
              <span className="set-row__k muted">{t('mobilePairing.devicesLoadFailed')}</span>
              <button type="button" className="btn btn--small" onClick={loadDevices}>
                {t('common.retry')}
              </button>
            </div>
          ) : devices === null ? (
            <div className="set-row" aria-busy="true">
              <span className="skel skel--line" style={{ width: '55%' }} />
            </div>
          ) : devices.length === 0 ? (
            <div className="set-row">
              <span className="set-row__k faint set-row__wrap">
                {t('mobilePairing.devicesEmpty')}
              </span>
            </div>
          ) : (
            devices.map((d) => {
              const isRevoked = d.revoked_at !== null;
              const isBusy = revokingId === d.id;
              return (
                <div
                  key={d.id}
                  className={
                    isRevoked ? 'set-row set-row--top set-row--dim' : 'set-row set-row--top'
                  }
                >
                  <span className="set-row__ic" aria-hidden="true">
                    <Icon name="phone" />
                  </span>
                  <div className="set-row__k">
                    <div className="pair-dev__head">
                      <b>{d.name}</b>
                      <span className="chip">{devicePlatformLabel(d.platform)}</span>
                      {isRevoked && <span className="chip">{t('mobilePairing.revoked')}</span>}
                    </div>
                    <span className="set-row__wrap">
                      {t('mobilePairing.pairedAt', { when: formatWhen(d.created_at) })}
                      {' · '}
                      {d.last_used_at === null
                        ? t('mobilePairing.neverSeen')
                        : t('mobilePairing.lastSeen', { when: formatWhen(d.last_used_at) })}
                    </span>
                    {revokeError?.id === d.id && (
                      <span className="set-err set-row__wrap" role="alert">
                        {revokeError.message}
                      </span>
                    )}
                  </div>
                  {!isRevoked && (
                    <div className="set-row__acts">
                      <button
                        type="button"
                        className="btn btn--ghost btn--small"
                        disabled={isBusy}
                        onClick={() => {
                          handleRevoke(d);
                        }}
                      >
                        {isBusy ? t('mobilePairing.revoking') : t('mobilePairing.revoke')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </>
  );
}
