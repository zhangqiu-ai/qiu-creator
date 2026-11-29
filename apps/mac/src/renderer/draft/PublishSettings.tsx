import { useState, type ReactNode } from 'react';
import { Dialog } from '../Dialog.js';
import { formatWhen, t } from '../i18n.js';
import './draft.css';
import { Icon, type IconName } from '../Icon.js';
import { PublishSetup, TestLegs } from './PublishSetup.js';
import {
  isSetupError,
  type DeployProgress,
  type DeployStep,
  type TestResult,
} from './draft-gateway.js';
import { relayOutdated, type PublishAccount } from './draft-model.js';
import { draftStore, usePublishState, useRefreshOnMount } from './draft-store.js';

/**
 * 設定 › 發布帳號 (QC-137, 原型 v17 DraftSettings): the route and where the
 * keys live, then either 連接 (the five-step setup) or the connected account —
 * Cloudflare, the relay (version, 重新部署, 更換權杖), the AppID (更換
 * AppSecret; the secret is never shown), 測試連線, the IP whitelist — and
 * 解除連接 with an unticked 「同時刪除 Cloudflare 上的轉送服務」. Every action
 * that changes something outside this Mac asks first.
 */

type Ask = 'redeploy' | 'cfToken' | 'secret' | 'relayToken' | 'disconnect' | null;

function Row({
  icon,
  title,
  body,
  actions,
}: {
  icon: IconName;
  title: ReactNode;
  body: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="ps-row">
      <span className="ps-row__icon" aria-hidden="true">
        <Icon name={icon} size={14} />
      </span>
      <div className="ps-row__text">
        <b>{title}</b>
        <div className="ps-row__body">{body}</div>
      </div>
      {actions !== undefined && <div className="ps-row__actions">{actions}</div>}
    </div>
  );
}

function testText(test: PublishAccount['lastTest']): string {
  if (test === null) return t('draft.testNever');
  const bad = !test.relay.ok
    ? test.relay
    : test.wechat !== null && !test.wechat.ok
      ? test.wechat
      : null;
  if (bad === null) return t('draft.testOk', { when: formatWhen(test.at) });
  return t('draft.testFailed', { when: formatWhen(test.at), reason: bad.code });
}

export function PublishSettings() {
  const store = draftStore();
  const gateway = store.gateway;
  const publish = usePublishState(store);
  useRefreshOnMount(store);
  const [setup, setSetup] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [input, setInput] = useState('');
  const [deleteWorker, setDeleteWorker] = useState(false);
  const [deploying, setDeploying] = useState<Partial<
    Record<DeployStep, 'running' | 'done'>
  > | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const close = () => {
    setAsk(null);
    // Whatever was typed (a Token, an AppSecret) goes with the dialog.
    setInput('');
    setDeleteWorker(false);
  };

  const act = async (run: () => Promise<void>, done: string | null) => {
    setBusy(true);
    setFailure(null);
    try {
      await run();
      await store.refreshState();
      setNote(done);
      close();
    } catch (err) {
      setFailure(isSetupError(err) ? err.detail : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runTest = async () => {
    setBusy(true);
    try {
      setTest(await gateway.test());
      setCopied(false);
      await store.refreshState();
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <header className="set-h">
      <h1 id="set-publish" className="set-h__title" tabIndex={-1}>
        {t('draft.pageTitle')}
      </h1>
    </header>
  );

  // Stays open through the whole setup, also once the account is connected (steps 4 and 5).
  const setupDialog = setup && (
    <PublishSetup
      gateway={gateway}
      onClose={() => {
        setSetup(false);
        void store.refreshState();
      }}
      onConnected={() => {
        void store.refreshState();
      }}
    />
  );

  // The same place in both views, so the setup keeps its state when the account connects.
  const withSetup = (content: ReactNode) => (
    <>
      {content}
      {setupDialog}
    </>
  );

  if (publish.status !== 'connected') {
    return withSetup(
      <section className="set-sec ps" aria-labelledby="set-publish">
        {header}
        <p className="ps-intro">{t('draft.pageIntro')}</p>
        {publish.status === 'none' && (
          <div className="ps-empty">
            <b>{t('draft.noneTitle')}</b>
            <p>{t('draft.noneBody')}</p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                setSetup(true);
              }}
            >
              <Icon name="link" size={14} />
              {t('draft.connect')}
            </button>
          </div>
        )}
      </section>,
    );
  }

  const account = publish.account;
  const outdated = relayOutdated(account);
  const lastTest = test ?? account.lastTest;
  const ip =
    lastTest !== null &&
    lastTest.wechat !== null &&
    !lastTest.wechat.ok &&
    lastTest.wechat.code === '40164'
      ? (lastTest.wechat.ip ?? null)
      : null;
  const sends = account.sends;

  const track = (p: DeployProgress) => {
    setDeploying((prev) => ({ ...(prev ?? {}), [p.step]: p.state }));
  };

  let dialog: ReactNode = null;
  if (ask === 'redeploy') {
    dialog = (
      <Dialog
        title={t('draft.redeployTitle')}
        onClose={close}
        width={460}
        closable={!busy}
        footer={
          <>
            <button type="button" className="btn" onClick={close} disabled={busy}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() => {
                setDeploying({});
                void act(
                  async () => {
                    const made = await gateway.redeploy(track);
                    setNote(t('draft.redeployed', { version: made.relay.version }));
                  },
                  t('draft.redeployed', { version: account.relay.requiredVersion }),
                ).finally(() => {
                  setDeploying(null);
                });
              }}
            >
              <Icon name="upload" size={14} />
              {t('draft.redeployButton')}
            </button>
          </>
        }
      >
        <p className="dr-p dr-p--muted">{t('draft.redeployBody')}</p>
        <dl className="ps-dl">
          <dt>{t('draft.s3Account')}</dt>
          <dd>Cloudflare · {account.cloudflare.accountName}</dd>
          <dt>{t('draft.worker')}</dt>
          <dd>
            {account.relay.workerName}：v{account.relay.version} → v{account.relay.requiredVersion}
          </dd>
          <dt>{t('draft.s3Secrets')}</dt>
          <dd>{t('draft.secretKeep')}</dd>
          <dt>{t('draft.impact')}</dt>
          <dd>{t('draft.impactBody')}</dd>
        </dl>
        {deploying !== null && (
          <ol className="dr-steps">
            {(['upload', 'secrets', 'route', 'check'] as const).map((s) => (
              <li key={s} className={`dr-step dr-step--${deploying[s] ?? 'waiting'}`}>
                <div className="dr-step__row">
                  <span className="dr-step__label">
                    {t(
                      s === 'upload'
                        ? 'draft.dUpload'
                        : s === 'secrets'
                          ? 'draft.dSecrets'
                          : s === 'route'
                            ? 'draft.dRoute'
                            : 'draft.dCheck',
                      { version: account.relay.requiredVersion },
                    )}
                  </span>
                  <span className="dr-step__state">
                    {deploying[s] === 'done'
                      ? t('draft.stateDone')
                      : deploying[s] === 'running'
                        ? t('draft.stateRunning')
                        : t('draft.stateWaiting')}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
        {failure !== null && (
          <p className="ps-fail" role="alert">
            {failure}
          </p>
        )}
      </Dialog>
    );
  } else if (ask === 'cfToken' || ask === 'secret') {
    const secret = ask === 'secret';
    dialog = (
      <Dialog
        title={secret ? t('draft.rotateSecretTitle') : t('draft.rotateCfTitle')}
        onClose={close}
        width={440}
        closable={!busy}
        footer={
          <>
            <button type="button" className="btn" onClick={close} disabled={busy}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || input === ''}
              onClick={() => {
                const value = input;
                // Emptied as soon as the call has it.
                setInput('');
                void act(
                  () =>
                    secret ? gateway.rotateAppSecret(value) : gateway.rotateCloudflareToken(value),
                  t('draft.rotated'),
                );
              }}
            >
              {t('draft.rotate')}
            </button>
          </>
        }
      >
        <p className="dr-p dr-p--muted">
          {secret ? t('draft.rotateSecretBody') : t('draft.rotateCfBody')}
        </p>
        <label className="ps-secret">
          <Icon name="key" size={13} />
          <input
            type="password"
            className="input"
            aria-label={secret ? t('draft.appSecret') : t('draft.s1TokenLabel')}
            autoComplete="off"
            spellCheck={false}
            value={input}
            data-autofocus
            onChange={(e) => {
              setInput(e.target.value);
            }}
          />
        </label>
        {failure !== null && (
          <p className="ps-fail" role="alert">
            {failure}
          </p>
        )}
      </Dialog>
    );
  } else if (ask === 'relayToken') {
    dialog = (
      <Dialog
        title={t('draft.rotateRelayTitle')}
        onClose={close}
        width={420}
        closable={!busy}
        footer={
          <>
            <button type="button" className="btn" data-autofocus onClick={close} disabled={busy}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() => void act(() => gateway.rotateRelayToken(), t('draft.rotated'))}
            >
              {t('draft.rotate')}
            </button>
          </>
        }
      >
        <p className="dr-p">{t('draft.rotateRelayBody')}</p>
      </Dialog>
    );
  } else if (ask === 'disconnect') {
    dialog = (
      <Dialog
        title={t('draft.disconnectConfirmTitle')}
        onClose={close}
        width={440}
        closable={!busy}
        footer={
          <>
            <button type="button" className="btn" data-autofocus onClick={close} disabled={busy}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--danger"
              disabled={busy}
              onClick={() => void act(() => gateway.disconnect({ deleteWorker }), null)}
            >
              {t('draft.disconnectConfirm')}
            </button>
          </>
        }
      >
        <p className="dr-p">{t('draft.disconnectConfirmBody')}</p>
        <label className="dr-check">
          <input
            type="checkbox"
            checked={deleteWorker}
            onChange={(e) => {
              setDeleteWorker(e.target.checked);
            }}
          />
          {t('draft.deleteWorker')}
        </label>
      </Dialog>
    );
  }

  return withSetup(
    <section className="set-sec ps" aria-labelledby="set-publish">
      {header}
      <p className="ps-intro">{t('draft.pageIntro')}</p>
      {outdated && (
        <div className="ps-outdated" role="status">
          <b>
            <Icon name="info" size={14} />
            {t('draft.outdatedTitle')}
          </b>
          <p>
            {t('draft.outdatedBody', {
              have: account.relay.version,
              need: account.relay.requiredVersion,
            })}
          </p>
          <button
            type="button"
            className="btn btn--small btn--primary"
            onClick={() => {
              setAsk('redeploy');
            }}
          >
            <Icon name="upload" size={13} />
            {t('draft.actRedeploy')}
          </button>
        </div>
      )}
      {note !== null && (
        <p className="ps-note" role="status">
          <Icon name="check" size={13} />
          {note}
        </p>
      )}
      <div className="ps-card" aria-label={account.name} role="group">
        <div className="ps-card__head">
          <span className="ps-row__icon" aria-hidden="true">
            <Icon name="robot" size={14} />
          </span>
          <div>
            <b>{account.name}</b> <span className="chip">{t('draft.platform')}</span>{' '}
            <span className="chip chip--ok">{t('draft.connected')}</span>
            <p className="ps-row__body">
              {sends.last === null
                ? t('draft.accountNoSends')
                : t('draft.accountSends', {
                    count: sends.count,
                    when: formatWhen(sends.last.at),
                    result: sends.last.ok ? t('draft.resultOk') : t('draft.resultFailed'),
                  })}
            </p>
          </div>
        </div>
        <Row
          icon="server"
          title={t('draft.rowCloudflare', { name: account.cloudflare.accountName })}
          body={t('draft.rowCloudflareBody')}
          actions={
            <button
              type="button"
              className="btn btn--small btn--ghost"
              onClick={() => {
                setAsk('cfToken');
              }}
            >
              {t('draft.rotateCfToken')}
            </button>
          }
        />
        <Row
          icon="send"
          title={t('draft.rowRelay', { name: account.relay.workerName })}
          body={t('draft.rowRelayBody', {
            url: account.relay.url,
            version: account.relay.version,
            when: formatWhen(account.relay.deployedAt),
          })}
          actions={
            <>
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  setAsk('redeploy');
                }}
              >
                <Icon name="upload" size={13} />
                {t('draft.actRedeploy')}
              </button>
              <button
                type="button"
                className="btn btn--small btn--ghost"
                onClick={() => {
                  setAsk('relayToken');
                }}
              >
                {t('draft.rotateRelayToken')}
              </button>
            </>
          }
        />
        <Row
          icon="key"
          title={t('draft.rowAppId', { appId: account.appId })}
          body={t('draft.rowAppIdBody')}
          actions={
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                setAsk('secret');
              }}
            >
              {t('draft.rotateSecret')}
            </button>
          }
        />
        <Row
          icon="refresh"
          title={t('draft.rowTest')}
          body={
            <>
              {testText(lastTest)}
              {test !== null && (
                <TestLegs
                  result={test}
                  version={account.relay.version}
                  copied={copied}
                  onCopyIp={(value) => {
                    void window.creatorhub?.copyText(value).then(() => {
                      setCopied(true);
                    });
                  }}
                  onRetry={() => void runTest()}
                />
              )}
            </>
          }
          actions={
            <button
              type="button"
              className="btn btn--small"
              disabled={busy}
              onClick={() => void runTest()}
            >
              <Icon name="refresh" size={13} />
              {busy && ask === null ? t('draft.testing') : t('draft.testButton')}
            </button>
          }
        />
        <Row
          icon="alert"
          title={t('draft.rowIp')}
          body={ip === null ? t('draft.rowIpBody') : t('draft.rowIpBlocked', { ip })}
        />
      </div>
      <p className="ps-multi">
        <Icon name="plus" size={12} />
        {t('draft.multiNote')}
      </p>
      <div className="ps-danger">
        <div>
          <b>{t('draft.disconnectTitle')}</b>
          <p>{t('draft.disconnectBody')}</p>
        </div>
        <button
          type="button"
          className="btn btn--small btn--danger"
          onClick={() => {
            setAsk('disconnect');
          }}
        >
          <Icon name="trash" size={13} />
          {t('draft.disconnect')}
        </button>
      </div>
      {dialog}
    </section>,
  );
}
