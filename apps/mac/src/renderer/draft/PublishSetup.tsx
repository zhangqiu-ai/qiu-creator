import { useRef, useState, type ReactNode } from 'react';
import { Dialog } from '../Dialog.js';
import { formatWhen, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import {
  DEPLOY_STEPS,
  isSetupError,
  SetupError,
  type DeployProgress,
  type DeployStep,
  type DraftGateway,
  type TestResult,
  type VerifiedToken,
} from './draft-gateway.js';
import type { PublishAccount } from './draft-model.js';

/**
 * 連接與部署 (QC-137, 原型 v17 DraftSetup): five steps — connect Cloudflare
 * with an API Token, AppID and AppSecret, confirm and deploy the relay, test
 * both legs, and (only on 40164) the IP whitelist. Deploying acts outside
 * this Mac, so it always waits for the 部署 press. The AppSecret field is
 * masked and emptied the moment the deploy call takes it; it is never kept
 * in state after that, nor in storage. Deploy failures (Token without
 * permission, a Worker of the same name, the network) say what happened and
 * what to do, in place.
 */

const STEP_KEYS = [
  'draft.step1',
  'draft.step2',
  'draft.step3',
  'draft.step4',
  'draft.step5',
] as const;
const DEPLOY_LABEL: Readonly<
  Record<DeployStep, 'draft.dUpload' | 'draft.dSecrets' | 'draft.dRoute' | 'draft.dCheck'>
> = {
  upload: 'draft.dUpload',
  secrets: 'draft.dSecrets',
  route: 'draft.dRoute',
  check: 'draft.dCheck',
};
const RELAY_VERSION = '1.3.0';
const CF_TOKENS = 'https://dash.cloudflare.com/profile/api-tokens';
const BACKSTAGE = 'https://mp.weixin.qq.com/';

function StepBar({ step }: { step: number }) {
  return (
    <ol className="ps-steps" aria-label={t('draft.setupSteps')}>
      {STEP_KEYS.map((k, i) => (
        <li
          key={k}
          className={
            i + 1 < step
              ? 'ps-steps__s ps-steps__s--done'
              : i + 1 === step
                ? 'ps-steps__s ps-steps__s--now'
                : 'ps-steps__s'
          }
          aria-current={i + 1 === step ? 'step' : undefined}
        >
          <span className="ps-steps__n">{String(i + 1)}</span> {t(k)}
        </li>
      ))}
    </ol>
  );
}

/** A deploy failure, in place (原型 v17 部署失敗). */
function DeployFailure({ error, children }: { error: SetupError; children: ReactNode }) {
  const title =
    error.code === 'token_forbidden'
      ? t('draft.failForbidden')
      : error.code === 'token_invalid'
        ? t('draft.failInvalid')
        : error.code === 'worker_exists'
          ? t('draft.failExists', { name: error.detail })
          : t('draft.failNetwork');
  const body =
    error.code === 'token_forbidden'
      ? t('draft.failForbiddenBody')
      : error.code === 'token_invalid'
        ? t('draft.failInvalidBody')
        : error.code === 'worker_exists'
          ? t('draft.failExistsBody')
          : t('draft.failNetworkBody', { step: String(error.step ?? 1) });
  const owner = error.code === 'network' ? 'wait' : 'you';
  return (
    <section
      className={`dr-err dr-err--${owner}`}
      role="alert"
      aria-label={title}
      data-setup-error={error.code}
    >
      <div className="dr-err__head">
        <Icon name="alert" size={14} />
        <b className="dr-err__title">{title}</b>
        <span className={`dr-err__owner dr-err__owner--${owner}`}>
          {owner === 'wait' ? t('draft.ownerWait') : t('draft.ownerYou')}
        </span>
      </div>
      <p className="dr-err__body">{body}</p>
      <div className="dr-err__actions">{children}</div>
      {error.code !== 'worker_exists' && (
        <p className="dr-err__tech">
          <code>{error.detail}</code>
        </p>
      )}
    </section>
  );
}

function DeployRows({
  progress,
}: {
  progress: Readonly<Partial<Record<DeployStep, 'running' | 'done'>>>;
}) {
  return (
    <ol className="dr-steps">
      {DEPLOY_STEPS.map((s, i) => {
        const state = progress[s] ?? 'waiting';
        return (
          <li key={s} className={`dr-step dr-step--${state}`} data-deploy-step={s}>
            <div className="dr-step__row">
              <span className="dr-step__n" aria-hidden="true">
                {state === 'done' ? <Icon name="check" size={12} /> : String(i + 1)}
              </span>
              <span className="dr-step__label">
                {t(DEPLOY_LABEL[s], { version: RELAY_VERSION })}
              </span>
              <span className="dr-step__state">
                {state === 'done'
                  ? t('draft.stateDone')
                  : state === 'running'
                    ? t('draft.stateRunning')
                    : t('draft.stateWaiting')}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The two legs of a test, and the IP whitelist step when WeChat answers 40164. */
export function TestLegs({
  result,
  version,
  copied,
  onCopyIp,
  onRetry,
}: {
  result: TestResult;
  version: string;
  copied: boolean;
  onCopyIp: (ip: string) => void;
  onRetry: () => void;
}) {
  const leg = (ok: boolean, label: string, code: string | null) => (
    <li className={ok ? 'ps-leg ps-leg--ok' : 'ps-leg ps-leg--bad'}>
      <span className="ps-leg__icon" aria-hidden="true">
        {ok ? <Icon name="check" size={12} /> : '!'}
      </span>
      <span className="ps-leg__label">{label}</span>
      <span className="ps-leg__state">{ok ? t('draft.legOk') : code}</span>
    </li>
  );
  const wechat = result.wechat;
  const ip = wechat !== null && !wechat.ok && wechat.code === '40164' ? (wechat.ip ?? null) : null;
  return (
    <>
      <ul className="ps-legs">
        {leg(
          result.relay.ok,
          t('draft.legRelay', { version }),
          result.relay.ok ? null : result.relay.code,
        )}
        {wechat !== null && leg(wechat.ok, t('draft.legWechat'), wechat.ok ? null : wechat.code)}
      </ul>
      {ip !== null && (
        <section className="ps-ip" role="alert" aria-label={t('draft.ipTitle', { ip })}>
          <b>
            <Icon name="alert" size={14} />
            {t('draft.ipTitle', { ip })}
          </b>
          <p>{t('draft.ipBody')}</p>
          <div className="dr-err__actions">
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                onCopyIp(ip);
              }}
            >
              <Icon name={copied ? 'check' : 'copy'} size={13} />
              {copied ? t('draft.copied') : t('draft.actCopyIp')}
            </button>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                window.open(BACKSTAGE, '_blank');
              }}
            >
              <Icon name="link" size={13} />
              {t('draft.openWechatBackstage')}
            </button>
            <button type="button" className="btn btn--small btn--primary" onClick={onRetry}>
              {t('draft.actAddedRetry')}
            </button>
          </div>
        </section>
      )}
    </>
  );
}

export function PublishSetup({
  gateway,
  onClose,
  onConnected,
}: {
  gateway: DraftGateway;
  onClose: () => void;
  onConnected: (account: PublishAccount) => void;
}) {
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SetupError | null>(null);
  const [token, setToken] = useState('');
  const [verified, setVerified] = useState<VerifiedToken | null>(null);
  const [appId, setAppId] = useState('');
  // Held only between typing it and pressing 部署; the deploy call takes it and it is emptied.
  const [appSecret, setAppSecret] = useState('');
  const [name, setName] = useState(t('draft.displayNameDefault'));
  const [onExisting, setOnExisting] = useState<'rename' | 'overwrite' | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [progress, setProgress] = useState<Partial<Record<DeployStep, 'running' | 'done'>>>({});
  const [account, setAccount] = useState<PublishAccount | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);
  const [copied, setCopied] = useState(false);
  const tokenRef = useRef('');

  const fail = (err: unknown) => {
    setError(isSetupError(err) ? err : null);
  };
  const track = (p: DeployProgress) => {
    setProgress((prev) => ({ ...prev, [p.step]: p.state }));
  };

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const v = await gateway.verifyToken(token);
      tokenRef.current = token;
      setVerified(v);
      setStep(2);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const runTest = async () => {
    setBusy(true);
    try {
      const r = await gateway.test();
      setTest(r);
      setCopied(false);
      const blocked = r.wechat !== null && !r.wechat.ok && r.wechat.code === '40164';
      setStep(blocked ? 5 : 4);
    } finally {
      setBusy(false);
    }
  };

  const deploy = async () => {
    setBusy(true);
    setError(null);
    setProgress({});
    const secret = appSecret;
    // Emptied as soon as the call has it: never kept in the renderer after this.
    setAppSecret('');
    try {
      const made = await gateway.deploy(
        tokenRef.current,
        {
          appId: appId.trim(),
          appSecret: secret,
          name,
          ...(onExisting === null ? {} : { onExisting }),
        },
        track,
      );
      setAccount(made);
      onConnected(made);
    } catch (err) {
      fail(err);
      // A Worker of that name appeared after the check: the choice is made, the secret typed again.
      if (isSetupError(err) && err.code === 'worker_exists') setStep(2);
    } finally {
      setBusy(false);
    }
  };

  const retryDeploy = async () => {
    setBusy(true);
    setError(null);
    setProgress({});
    try {
      const made = await gateway.retryDeploy(track);
      setAccount(made);
      onConnected(made);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const cancel = (
    <button type="button" className="btn" onClick={onClose}>
      {t('common.cancel')}
    </button>
  );

  let body: ReactNode;
  let footer: ReactNode;
  if (step === 1) {
    body = (
      <>
        <h3 className="ps-h">{t('draft.s1Title')}</h3>
        <p className="dr-p dr-p--muted">{t('draft.s1Body')}</p>
        <div className="ps-method">
          <b>{t('draft.s1Token')}</b>
          <p className="dr-p dr-p--muted">{t('draft.s1TokenHelp')}</p>
          <label className="ps-secret">
            <Icon name="key" size={13} />
            <input
              type="password"
              className="input"
              aria-label={t('draft.s1TokenLabel')}
              autoComplete="off"
              spellCheck={false}
              value={token}
              data-autofocus
              onChange={(e) => {
                setToken(e.target.value);
              }}
            />
            <span className="ps-secret__note">{t('draft.keychain')}</span>
          </label>
        </div>
        <p className="dr-p dr-p--muted">{t('draft.s1Check')}</p>
        {error !== null && (
          <DeployFailure error={error}>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                window.open(CF_TOKENS, '_blank');
              }}
            >
              <Icon name="link" size={13} />
              {t('draft.openCfTokens')}
            </button>
          </DeployFailure>
        )}
      </>
    );
    footer = (
      <>
        {cancel}
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || token.trim() === ''}
          onClick={() => void connect()}
        >
          {t('draft.connectButton')}
        </button>
      </>
    );
  } else if (step === 2) {
    body = (
      <>
        <h3 className="ps-h">{t('draft.s2Title')}</h3>
        {verified !== null && (
          <p className="ps-ok">
            <Icon name="check" size={13} />
            {t('draft.s1Connected', { name: verified.accountName })}
          </p>
        )}
        <p className="dr-p dr-p--muted">{t('draft.s2Body')}</p>
        <label className="ps-field">
          <span>{t('draft.appId')}</span>
          <input
            className="input"
            value={appId}
            spellCheck={false}
            autoComplete="off"
            data-autofocus
            onChange={(e) => {
              setAppId(e.target.value);
            }}
          />
        </label>
        <label className="ps-field">
          <span>{t('draft.appSecret')}</span>
          <span className="ps-secret">
            <Icon name="key" size={13} />
            <input
              type="password"
              className="input"
              aria-label={t('draft.appSecret')}
              autoComplete="off"
              spellCheck={false}
              value={appSecret}
              onChange={(e) => {
                setAppSecret(e.target.value);
              }}
            />
            <span className="ps-secret__note">{t('draft.secretOnce')}</span>
          </span>
        </label>
        <label className="ps-field">
          <span>{t('draft.displayName')}</span>
          <input
            className="input"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </label>
        {error?.code === 'worker_exists' && <DeployFailure error={error}>{null}</DeployFailure>}
      </>
    );
    footer = (
      <>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setStep(1);
          }}
        >
          {t('draft.back')}
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={appId.trim() === '' || appSecret === ''}
          onClick={() => {
            setError(null);
            setStep(3);
          }}
        >
          {t('draft.nextDeploy')}
        </button>
      </>
    );
  } else if (
    step === 3 &&
    account === null &&
    Object.keys(progress).length === 0 &&
    error === null
  ) {
    const workerName =
      onExisting === 'rename' ? `${verified?.workerName ?? ''}-2` : (verified?.workerName ?? '');
    const conflict = verified?.workerExists === true && onExisting === null;
    body = (
      <>
        <h3 className="ps-h">{t('draft.s3Title')}</h3>
        <p className="dr-p dr-p--muted">{t('draft.s3Body')}</p>
        <dl className="ps-dl">
          <dt>{t('draft.s3Account')}</dt>
          <dd>Cloudflare · {verified?.accountName}</dd>
          <dt>{t('draft.s3Create')}</dt>
          <dd>{t('draft.s3CreateValue', { name: workerName, version: RELAY_VERSION })}</dd>
          <dt>{t('draft.s3Secrets')}</dt>
          <dd>{t('draft.s3SecretsBody')}</dd>
          <dt>{t('draft.s3NotCreate')}</dt>
          <dd>{t('draft.s3NotCreateBody')}</dd>
          <dt>{t('draft.s3Scope')}</dt>
          <dd>{t('draft.s3ScopeBody')}</dd>
          <dt>{t('draft.s3Source')}</dt>
          <dd>{t('draft.s3SourceBody')}</dd>
        </dl>
        {conflict && (
          <DeployFailure error={new SetupError('worker_exists', null, workerName)}>
            <button
              type="button"
              className="btn btn--small btn--primary"
              onClick={() => {
                setOnExisting('rename');
              }}
            >
              {t('draft.renameDeploy')}
            </button>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                setConfirmOverwrite(true);
              }}
            >
              {t('draft.overwrite')}
            </button>
          </DeployFailure>
        )}
        {confirmOverwrite && (
          <Dialog
            title={t('draft.overwriteTitle', { name: workerName })}
            onClose={() => {
              setConfirmOverwrite(false);
            }}
            width={420}
            footer={
              <>
                <button
                  type="button"
                  className="btn"
                  data-autofocus
                  onClick={() => {
                    setConfirmOverwrite(false);
                  }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => {
                    setConfirmOverwrite(false);
                    setOnExisting('overwrite');
                  }}
                >
                  {t('draft.overwriteConfirm')}
                </button>
              </>
            }
          >
            <p className="dr-p">{t('draft.overwriteBody')}</p>
          </Dialog>
        )}
      </>
    );
    footer = (
      <>
        {cancel}
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || conflict}
          onClick={() => void deploy()}
        >
          <Icon name="upload" size={14} />
          {t('draft.deploy')}
        </button>
      </>
    );
  } else if (step === 3) {
    body = (
      <>
        <h3 className="ps-h">{t('draft.deploying')}</h3>
        <DeployRows progress={progress} />
        {account !== null && (
          <p className="ps-done" role="status">
            <Icon name="check" size={13} />
            <b>{t('draft.deployed')}</b>{' '}
            {t('draft.deployedMeta', {
              url: account.relay.url,
              version: account.relay.version,
              when: formatWhen(account.relay.deployedAt),
            })}
          </p>
        )}
        {error !== null && (
          <DeployFailure error={error}>
            {error.code === 'network' ? (
              <button
                type="button"
                className="btn btn--small btn--primary"
                onClick={() => void retryDeploy()}
              >
                <Icon name="retry" size={13} />
                {t('draft.retryDeploy')}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--small btn--primary"
                onClick={() => {
                  setError(null);
                  setStep(1);
                }}
              >
                {t('draft.rotateToken')}
              </button>
            )}
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                window.open(CF_TOKENS, '_blank');
              }}
            >
              <Icon name="link" size={13} />
              {t('draft.openCfTokens')}
            </button>
          </DeployFailure>
        )}
      </>
    );
    footer = (
      <>
        {account === null && cancel}
        <button
          type="button"
          className="btn btn--primary"
          disabled={account === null || busy}
          onClick={() => void runTest()}
        >
          {t('draft.nextTest')}
        </button>
      </>
    );
  } else {
    body = (
      <>
        <h3 className="ps-h">{step === 5 ? t('draft.step5') : t('draft.s4Title')}</h3>
        {test !== null && (
          <TestLegs
            result={test}
            version={account?.relay.version ?? RELAY_VERSION}
            copied={copied}
            onCopyIp={(ip) => {
              void window.creatorhub?.copyText(ip).then(() => {
                setCopied(true);
              });
            }}
            onRetry={() => void runTest()}
          />
        )}
        <p className="dr-p dr-p--muted">{t('draft.s4Note')}</p>
      </>
    );
    footer = (
      <button
        type="button"
        className="btn btn--primary"
        disabled={step === 5 || busy}
        onClick={onClose}
      >
        {t('draft.finish')}
      </button>
    );
  }

  return (
    <Dialog
      title={t('draft.setupTitle')}
      onClose={onClose}
      width={560}
      closable={!busy}
      footer={footer}
    >
      <StepBar step={step} />
      <div className="ps-body">{body}</div>
    </Dialog>
  );
}
