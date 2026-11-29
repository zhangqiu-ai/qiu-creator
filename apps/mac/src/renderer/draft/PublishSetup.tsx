import { ApiError } from '@qiu-creator/api-client';
import {
  CloudflareAccountChoiceSchema,
  PUBLISH_ERROR_SEGMENT,
  PublishErrorSchema,
  WECHAT_APP_ID_PATTERN,
  type CloudflareConnection,
  type DeployStep,
  type PublishAccount,
  type PublishTestResult,
  type RelayNameCheck,
} from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';
import { useState, type ReactNode } from 'react';
import { Dialog } from '../Dialog.js';
import { errorText, formatWhen, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import { DraftErrorCard } from './DraftErrorCard.js';
import { draftError, testLegs, type DraftError } from './draft-model.js';
import { errorCode, type DraftStore } from './draft-store.js';

/**
 * 連接與部署 (QC-137, 原型 v17 DraftSetup): five steps — connect Cloudflare
 * with an API Token (pick the account when the Token reaches several), AppID
 * and AppSecret, confirm and deploy the relay, test both legs, and (only on
 * 40164) the IP whitelist. A Worker of the same name that this App did not
 * deploy is found before the AppSecret is sent, so the choice (a new name,
 * or overwrite after confirming it is theirs) comes first. Deploying acts
 * outside this Mac and waits for the 部署 press. The AppSecret field is masked
 * and emptied when the deploy request takes it; a failed deploy keeps nothing,
 * so it is typed again.
 */

const STEP_KEYS = [
  'draft.step1',
  'draft.step2',
  'draft.step3',
  'draft.step4',
  'draft.step5',
] as const;
const DEPLOY_STEPS: readonly DeployStep[] = [
  'check_token',
  'check_name',
  'upload_script',
  'enable_workers_dev',
  'check_relay',
];
const DEPLOY_LABEL: Readonly<Record<DeployStep, MessageKey>> = {
  check_token: 'draft.dCheckToken',
  check_name: 'draft.dCheckName',
  upload_script: 'draft.dUpload',
  enable_workers_dev: 'draft.dRoute',
  check_relay: 'draft.dCheck',
};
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

/** What a failed setup request says: its card, and where the deploy stopped. */
interface Failure {
  card: DraftError | null;
  text: string;
  step: DeployStep | null;
  done: readonly DeployStep[];
}

function failureOf(err: unknown): Failure {
  const details = err instanceof ApiError ? (err.body?.error.details ?? null) : null;
  const inner = PublishErrorSchema.safeParse(details?.['error']);
  const code = errorCode(err);
  let card: DraftError | null = null;
  if (inner.success) card = draftError(inner.data);
  else if (code !== null)
    card = {
      code,
      segment: PUBLISH_ERROR_SEGMENT[code],
      at: new Date().toISOString(),
      ip: null,
      detail: code,
      image: null,
    };
  const step: unknown = details?.['step'];
  const done: unknown = details?.['done'];
  return {
    card,
    text: errorText(err),
    step: DEPLOY_STEPS.find((s) => s === step) ?? null,
    done: Array.isArray(done) ? DEPLOY_STEPS.filter((s) => (done as unknown[]).includes(s)) : [],
  };
}

function FailureView({ failure, children }: { failure: Failure; children?: ReactNode }) {
  return (
    <>
      {failure.card === null ? (
        <p className="ps-fail" role="alert">
          {failure.text}
        </p>
      ) : (
        <DraftErrorCard
          error={failure.card}
          hidden={['settings', 'retry']}
          onAction={() => undefined}
        />
      )}
      {children !== undefined && <div className="dr-err__actions">{children}</div>}
    </>
  );
}

type RowState = 'running' | 'done' | 'failed';

function DeployRows({ state }: { state: Readonly<Partial<Record<DeployStep, RowState>>> }) {
  return (
    <ol className="dr-steps">
      {DEPLOY_STEPS.map((s, i) => {
        const st = state[s] ?? 'waiting';
        return (
          <li key={s} className={`dr-step dr-step--${st}`} data-deploy-step={s}>
            <div className="dr-step__row">
              <span className="dr-step__n" aria-hidden="true">
                {st === 'done' ? (
                  <Icon name="check" size={12} />
                ) : st === 'failed' ? (
                  '!'
                ) : (
                  String(i + 1)
                )}
              </span>
              <span className="dr-step__label">{t(DEPLOY_LABEL[s])}</span>
              <span className="dr-step__state">
                {st === 'done'
                  ? t('draft.stateDone')
                  : st === 'running'
                    ? t('draft.stateRunning')
                    : st === 'failed'
                      ? t('draft.stateFailed')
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
  result: PublishTestResult;
  version: string;
  copied: boolean;
  onCopyIp: (ip: string) => void;
  onRetry: () => void;
}) {
  const legs = testLegs(result);
  const leg = (ok: boolean, label: string, code: string | null) => (
    <li className={ok ? 'ps-leg ps-leg--ok' : 'ps-leg ps-leg--bad'}>
      <span className="ps-leg__icon" aria-hidden="true">
        {ok ? <Icon name="check" size={12} /> : '!'}
      </span>
      <span className="ps-leg__label">{label}</span>
      <span className="ps-leg__state">{ok ? t('draft.legOk') : code}</span>
    </li>
  );
  const ip = legs.ip;
  return (
    <>
      <ul className="ps-legs">
        {leg(legs.relay, t('draft.legRelay', { version }), legs.relay ? null : legs.code)}
        {legs.wechat !== null &&
          leg(legs.wechat, t('draft.legWechat'), legs.wechat ? null : legs.code)}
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
  store,
  resume,
  shippedVersion,
  onClose,
}: {
  store: DraftStore;
  /** A Cloudflare connection already made (step 1 done): start at step 2. */
  resume: CloudflareConnection | null;
  /** The relay version this App ships, for the confirm step. */
  shippedVersion: string;
  onClose: () => void;
}) {
  const api = store.client.publishing;
  const [step, setStep] = useState(resume === null ? 1 : 2);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [token, setToken] = useState('');
  const [choices, setChoices] = useState<readonly { id: string; name: string }[] | null>(null);
  const [cfAccount, setCfAccount] = useState<string | null>(null);
  const [connection, setConnection] = useState<CloudflareConnection | null>(resume);
  const [appId, setAppId] = useState('');
  // Held only between typing it and pressing 部署; the request takes it and it is emptied.
  const [appSecret, setAppSecret] = useState('');
  const [name, setName] = useState('');
  const [nameCheck, setNameCheck] = useState<RelayNameCheck | null>(null);
  const [onForeign, setOnForeign] = useState<'rename' | 'overwrite' | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [deploying, setDeploying] = useState<Partial<Record<DeployStep, RowState>> | null>(null);
  const [account, setAccount] = useState<PublishAccount | null>(null);
  const [renamedFrom, setRenamedFrom] = useState<string | null>(null);
  const [test, setTest] = useState<PublishTestResult | null>(null);
  const [copied, setCopied] = useState(false);

  const connect = async () => {
    setBusy(true);
    setFailure(null);
    const value = token;
    try {
      const made = await api.connect({
        api_token: value,
        ...(cfAccount === null ? {} : { account_id: cfAccount }),
      });
      // The Token is in the Keychain now; the field forgets it.
      setToken('');
      setConnection(made);
      setChoices(null);
      setStep(2);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'cloudflare_account_choice') {
        const parsed = CloudflareAccountChoiceSchema.safeParse(err.body?.error.details);
        const accounts = parsed.success ? parsed.data.accounts : [];
        setChoices(accounts);
        setCfAccount(accounts[0]?.id ?? null);
      } else {
        setFailure(failureOf(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const toConfirm = async () => {
    if (connection === null) return;
    setBusy(true);
    setFailure(null);
    try {
      const check = await api.checkName(connection.id);
      setNameCheck(check);
      setOnForeign(null);
      setDeploying(null);
      setStep(3);
    } catch (err) {
      setFailure(failureOf(err));
    } finally {
      setBusy(false);
    }
  };

  const runTest = async (accountId: string) => {
    setBusy(true);
    try {
      const r = await api.test(accountId);
      setTest(r);
      setCopied(false);
      setStep(r.error?.code === 'wechat_ip_not_whitelisted' ? 5 : 4);
    } catch (err) {
      setFailure(failureOf(err));
    } finally {
      setBusy(false);
    }
  };

  const deploy = async () => {
    if (connection === null || nameCheck === null) return;
    setBusy(true);
    setFailure(null);
    setDeploying({ check_token: 'running' });
    const secret = appSecret;
    // Emptied as soon as the request has it: never kept in the renderer after this.
    setAppSecret('');
    const foreign = nameCheck.status === 'foreign';
    try {
      const res = await api.deploy({
        connection_id: connection.id,
        app_id: appId.trim(),
        app_secret: secret,
        ...(name.trim() === '' ? {} : { name: name.trim() }),
        script_name:
          foreign && onForeign === 'rename' ? nameCheck.suggested : nameCheck.script_name,
        overwrite_foreign: foreign && onForeign === 'overwrite',
      });
      const marks: Partial<Record<DeployStep, RowState>> = {};
      for (const s of res.steps) marks[s] = 'done';
      setDeploying(marks);
      setAccount(res.account);
      setRenamedFrom(res.renamed_from);
      void store.refreshState();
    } catch (err) {
      const f = failureOf(err);
      setFailure(f);
      const marks: Partial<Record<DeployStep, RowState>> = {};
      for (const s of f.done) marks[s] = 'done';
      if (f.step !== null) marks[f.step] = 'failed';
      setDeploying(marks);
    } finally {
      setBusy(false);
    }
  };

  const cancel = (
    <button type="button" className="btn" onClick={onClose} disabled={busy}>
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
        {choices !== null && (
          <fieldset className="ps-choices">
            <legend>{t('draft.accountChoice')}</legend>
            {choices.map((c) => (
              <label key={c.id} className="dr-check">
                <input
                  type="radio"
                  name="cf-account"
                  checked={cfAccount === c.id}
                  onChange={() => {
                    setCfAccount(c.id);
                  }}
                />
                {c.name}
              </label>
            ))}
          </fieldset>
        )}
        <p className="dr-p dr-p--muted">{t('draft.s1Check')}</p>
        {failure !== null && (
          <FailureView failure={failure}>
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
          </FailureView>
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
    const idOk = WECHAT_APP_ID_PATTERN.test(appId.trim());
    body = (
      <>
        <h3 className="ps-h">{t('draft.s2Title')}</h3>
        {connection !== null && (
          <p className="ps-ok">
            <Icon name="check" size={13} />
            {t('draft.s1Connected', { name: connection.account_name })}
          </p>
        )}
        {failure !== null && <FailureView failure={failure} />}
        <p className="dr-p dr-p--muted">{t('draft.s2Body')}</p>
        <label className="ps-field">
          <span>{t('draft.appId')}</span>
          <input
            className="input"
            value={appId}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={appId !== '' && !idOk}
            data-autofocus
            onChange={(e) => {
              setAppId(e.target.value);
            }}
          />
        </label>
        <label className="ps-field">
          <span>{failure !== null ? t('draft.secretAgain') : t('draft.appSecret')}</span>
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
            maxLength={60}
            placeholder={connection?.account_name ?? ''}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </label>
      </>
    );
    footer = (
      <>
        {resume === null && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setFailure(null);
              setStep(1);
            }}
          >
            {t('draft.back')}
          </button>
        )}
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || !idOk || appSecret === ''}
          onClick={() => void toConfirm()}
        >
          {t('draft.nextDeploy')}
        </button>
      </>
    );
  } else if (step === 3) {
    const foreign = nameCheck?.status === 'foreign';
    const original = nameCheck?.script_name ?? '';
    const workerName = foreign && onForeign === 'rename' ? nameCheck.suggested : original;
    const waiting = foreign && onForeign === null;
    body = (
      <>
        <h3 className="ps-h">{deploying === null ? t('draft.s3Title') : t('draft.deploying')}</h3>
        {deploying === null ? (
          <>
            <p className="dr-p dr-p--muted">{t('draft.s3Body')}</p>
            <dl className="ps-dl">
              <dt>{t('draft.s3Account')}</dt>
              <dd>Cloudflare · {connection?.account_name}</dd>
              <dt>{t('draft.s3Create')}</dt>
              <dd>{t('draft.s3CreateValue', { name: workerName, version: shippedVersion })}</dd>
              <dt>{t('draft.s3Secrets')}</dt>
              <dd>{t('draft.s3SecretsBody')}</dd>
              <dt>{t('draft.s3NotCreate')}</dt>
              <dd>{t('draft.s3NotCreateBody')}</dd>
              <dt>{t('draft.s3Scope')}</dt>
              <dd>{t('draft.s3ScopeBody')}</dd>
              <dt>{t('draft.s3Source')}</dt>
              <dd>{t('draft.s3SourceBody')}</dd>
            </dl>
            {foreign && (
              <section
                className="dr-err dr-err--you"
                role="alert"
                aria-label={t('draft.failExists', { name: original })}
              >
                <div className="dr-err__head">
                  <Icon name="alert" size={14} />
                  <b className="dr-err__title">{t('draft.failExists', { name: original })}</b>
                  <span className="dr-err__owner dr-err__owner--you">{t('draft.ownerYou')}</span>
                </div>
                <p className="dr-err__body">{t('draft.failExistsBody')}</p>
                <div className="dr-err__actions">
                  <button
                    type="button"
                    className={
                      onForeign === 'rename' ? 'btn btn--small btn--primary' : 'btn btn--small'
                    }
                    aria-pressed={onForeign === 'rename'}
                    onClick={() => {
                      setOnForeign('rename');
                    }}
                  >
                    {t('draft.renameDeploy')}
                  </button>
                  <button
                    type="button"
                    className={
                      onForeign === 'overwrite' ? 'btn btn--small btn--primary' : 'btn btn--small'
                    }
                    aria-pressed={onForeign === 'overwrite'}
                    onClick={() => {
                      setConfirmOverwrite(true);
                    }}
                  >
                    {t('draft.overwrite')}
                  </button>
                </div>
              </section>
            )}
          </>
        ) : (
          <DeployRows state={deploying} />
        )}
        {account !== null && (
          <p className="ps-done" role="status">
            <Icon name="check" size={13} />
            <b>{t('draft.deployed')}</b>{' '}
            {t('draft.deployedMeta', {
              url: account.relay?.url_masked ?? '',
              version: account.relay?.version ?? '',
              when: formatWhen(account.relay?.deployed_at ?? account.updated_at),
            })}
          </p>
        )}
        {account !== null && renamedFrom !== null && (
          <p className="dr-p dr-p--muted">
            {t('draft.renamedNote', { from: renamedFrom, name: account.relay?.script_name ?? '' })}
          </p>
        )}
        {failure !== null && (
          <FailureView failure={failure}>
            <button
              type="button"
              className="btn btn--small btn--primary"
              onClick={() => {
                setDeploying(null);
                setStep(2);
              }}
            >
              {t('draft.secretAgain')}
            </button>
          </FailureView>
        )}
        {confirmOverwrite && (
          <Dialog
            title={t('draft.overwriteTitle', { name: original })}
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
                    setOnForeign('overwrite');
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
    footer =
      account === null ? (
        <>
          {cancel}
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy || waiting || deploying !== null || appSecret === ''}
            onClick={() => void deploy()}
          >
            <Icon name="upload" size={14} />
            {t('draft.deploy')}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() => void runTest(account.id)}
        >
          {t('draft.nextTest')}
        </button>
      );
  } else {
    body = (
      <>
        <h3 className="ps-h">{step === 5 ? t('draft.step5') : t('draft.s4Title')}</h3>
        {test !== null && (
          <TestLegs
            result={test}
            version={account?.relay?.version ?? ''}
            copied={copied}
            onCopyIp={(ip) => {
              void window.creatorhub?.copyText(ip).then(() => {
                setCopied(true);
              });
            }}
            onRetry={() => {
              if (account !== null) void runTest(account.id);
            }}
          />
        )}
        {failure !== null && <FailureView failure={failure} />}
        <p className="dr-p dr-p--muted">{t('draft.s4Note')}</p>
      </>
    );
    footer = (
      <button type="button" className="btn btn--primary" disabled={busy} onClick={onClose}>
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
