import type { PublishTestResult } from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { useState, type ReactNode } from 'react';
import { Dialog } from '../Dialog.js';
import { errorText, formatWhen, t } from '../i18n.js';
import './draft.css';
import { Icon, type IconName } from '../Icon.js';
import { useDraftStore } from './context.js';
import { PublishSetup, TestLegs } from './PublishSetup.js';
import { testLegs } from './draft-model.js';
import { usePublishState, useRefreshOnMount } from './draft-store.js';

/**
 * 設定 › 發布帳號 (QC-137, 原型 v17 DraftSettings): the route and where the
 * keys live, then either 連接 (the five-step setup; it resumes at step 2 when
 * Cloudflare is connected but nothing deployed) or the connected account —
 * Cloudflare (更換 Token), the relay (version, 重新部署, 更換權杖), the AppID
 * (更換 AppSecret; the secret is never shown), 測試連線, the IP whitelist —
 * and 解除連接 with an unticked 「同時刪除 Cloudflare 上的轉送服務」. Every
 * action that changes something outside this Mac asks first, and a typed
 * Token or AppSecret leaves the field when the request takes it.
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

function testText(test: PublishTestResult | null): string {
  if (test === null) return t('draft.testNever');
  const legs = testLegs(test);
  if (legs.relay && legs.wechat === true) return t('draft.testOk', { when: formatWhen(test.at) });
  return t('draft.testFailed', { when: formatWhen(test.at), reason: legs.code ?? '' });
}

export function PublishSettings() {
  const store = useDraftStore();
  const publish = usePublishState(store);
  useRefreshOnMount(store);
  const [setup, setSetup] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [test, setTest] = useState<PublishTestResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [input, setInput] = useState('');
  const [deleteWorker, setDeleteWorker] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const close = () => {
    setAsk(null);
    // Whatever was typed (a Token, an AppSecret) goes with the dialog.
    setInput('');
    setDeleteWorker(false);
    setFailure(null);
  };

  const act = async (run: () => Promise<unknown>, done: string | null) => {
    setBusy(true);
    setFailure(null);
    try {
      await run();
      await store?.refreshState();
      setNote(done);
      close();
    } catch (err) {
      setFailure(errorText(err));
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

  // The same place in both views, so the setup keeps its state when the account connects.
  const setupDialog = setup && store !== null && (
    <PublishSetup
      store={store}
      resume={publish.status === 'none' ? publish.connection : null}
      shippedVersion={
        publish.status === 'none' || publish.status === 'connected'
          ? (publish.shipped?.version ?? '')
          : ''
      }
      onClose={() => {
        setSetup(false);
        void store.refreshState();
      }}
    />
  );
  const withSetup = (content: ReactNode) => (
    <>
      {content}
      {setupDialog}
    </>
  );

  if (publish.status !== 'connected' || store === null) {
    return withSetup(
      <section className="set-sec ps" aria-labelledby="set-publish">
        {header}
        <p className="ps-intro">{t('draft.pageIntro')}</p>
        {publish.status === 'none' && (
          <div className="ps-empty">
            <b className="pi-name">
              <PlatformIcon platform="wechat_mp" size={16} />
              {t('draft.noneTitle')}
            </b>
            <p>{t('draft.noneBody')}</p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                setSetup(true);
              }}
            >
              <Icon name="link" size={14} />
              {publish.connection === null
                ? t('draft.connect')
                : t('draft.s1Connected', { name: publish.connection.account_name })}
            </button>
          </div>
        )}
      </section>,
    );
  }

  const api = store.client.publishing;
  const account = publish.account;
  const relay = account.relay;
  const lastTest = test ?? account.last_test;
  const ip = lastTest === null ? null : testLegs(lastTest).ip;

  const runTest = async () => {
    setBusy(true);
    try {
      setTest(await api.test(account.id));
      setCopied(false);
      await store.refreshState();
    } catch (err) {
      setNote(errorText(err));
    } finally {
      setBusy(false);
    }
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
                void act(
                  () => api.redeploy(account.id),
                  t('draft.redeployed', { version: publish.shipped.version }),
                );
              }}
            >
              <Icon name="upload" size={14} />
              {busy ? t('draft.deploying') : t('draft.redeployButton')}
            </button>
          </>
        }
      >
        <p className="dr-p dr-p--muted">{t('draft.redeployBody')}</p>
        <dl className="ps-dl">
          <dt>{t('draft.s3Account')}</dt>
          <dd>Cloudflare · {account.connection.account_name}</dd>
          <dt>{t('draft.worker')}</dt>
          <dd>
            {relay?.script_name ?? ''}：v{relay?.version ?? '?'} → v{publish.shipped.version}
          </dd>
          <dt>{t('draft.s3Secrets')}</dt>
          <dd>{t('draft.secretKeep')}</dd>
          <dt>{t('draft.impact')}</dt>
          <dd>{t('draft.impactBody')}</dd>
        </dl>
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
                // Emptied as soon as the request has it.
                setInput('');
                void act(
                  () =>
                    secret
                      ? api.replaceAppSecret(account.id, { app_secret: value })
                      : api.replaceCloudflareToken(account.connection.id, { api_token: value }),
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
              onClick={() => void act(() => api.rotateRelayToken(account.id), t('draft.rotated'))}
            >
              {t('draft.rotate')}
            </button>
          </>
        }
      >
        <p className="dr-p">{t('draft.rotateRelayBody')}</p>
        {failure !== null && (
          <p className="ps-fail" role="alert">
            {failure}
          </p>
        )}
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
              onClick={() => void act(() => api.disconnect(account.id, { deleteWorker }), null)}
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
        {failure !== null && (
          <p className="ps-fail" role="alert">
            {failure}
          </p>
        )}
      </Dialog>
    );
  }

  return withSetup(
    <section className="set-sec ps" aria-labelledby="set-publish">
      {header}
      <p className="ps-intro">{t('draft.pageIntro')}</p>
      {relay !== null && !relay.protocol_ok && (
        <div className="ps-outdated ps-outdated--bad" role="alert">
          <b>
            <Icon name="alert" size={14} />
            {t('draft.relayProtocolOld')}
          </b>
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
      {relay !== null && relay.protocol_ok && relay.outdated && (
        <div className="ps-outdated" role="status">
          <b>
            <Icon name="info" size={14} />
            {t('draft.outdatedTitle')}
          </b>
          <p>{t('draft.outdatedBody', { have: relay.version, need: publish.shipped.version })}</p>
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
            <b>{account.name}</b>{' '}
            <span className="chip pi-name">
              <PlatformIcon platform="wechat_mp" size={13} />
              {t('draft.platform')}
            </span>{' '}
            <span className="chip chip--ok">{t('draft.connected')}</span>
          </div>
        </div>
        <Row
          icon="server"
          title={t('draft.rowCloudflare', { name: account.connection.account_name })}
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
          title={t('draft.rowRelay', { name: relay?.script_name ?? '' })}
          body={
            relay === null
              ? t('draft.errNotDeployed')
              : t('draft.rowRelayBody', {
                  url: relay.url_masked,
                  version: relay.version,
                  when: formatWhen(relay.deployed_at),
                })
          }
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
          title={t('draft.rowAppId', { appId: account.app_id_masked })}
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
                  version={relay?.version ?? ''}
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
