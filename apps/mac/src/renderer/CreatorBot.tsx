import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type { BotSendRequest, BotTask, WorkDetail } from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { DialogTitle } from '@ui-sdk/react/dialog';
import { Input } from '@ui-sdk/react/input';
import { Textarea } from '@ui-sdk/react/textarea';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LanguageModelChip, shownModel } from './AiChoices.js';
import { interfaceLanguage, useAiLibrary } from './ai-library.js';
import { useStore } from './ai-parts.js';
import {
  activeTask,
  botRequest,
  botStepText,
  botWorkIssue,
  CreatorBotSession,
  watchBot,
  type BotTarget,
} from './creator-bot.js';
import { Dialog, ModalShell } from './Dialog.js';
import { useChangeEvents } from './events.js';
import { WORK_TYPE } from './format.js';
import { Icon } from './Icon.js';
import { errorText, formatDateTime, formatWhen, t } from './i18n.js';
import { ChatMemory, Sources } from './memory/ChatMemory.js';
import { newChatOptions, type ChatOptions } from './memory/chat-options.js';
import './creator-bot.css';

interface BotProps {
  client: CreatorHubClient;
  open: boolean;
  onClose: () => void;
  onOpenWork: (work: WorkDetail) => void;
  onOpenServices: () => void;
}

export function WorkPicker({
  client,
  onPick,
  onClose,
}: Pick<BotProps, 'client' | 'onClose'> & { onPick: (work: BotTarget) => void }) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<BotTarget[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setBusy(true);
    setError(null);
    const timer = window.setTimeout(
      () => {
        void client.works
          .list({ q: query.trim() || undefined, limit: 30, cursor: cursor ?? undefined })
          .then(
            (page) => {
              if (!alive) return;
              setItems((old) => (cursor === null ? page.items : [...old, ...page.items]));
              setNext(page.next_cursor);
              setBusy(false);
            },
            (err: unknown) => {
              if (!alive) return;
              setError(err);
              setBusy(false);
            },
          );
      },
      query && !cursor ? 180 : 0,
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [client, query, cursor, attempt]);
  return (
    <Dialog
      title={t('bot.pick')}
      onClose={onClose}
      footer={
        <Button className="btn" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      }
    >
      <Input
        className="input"
        aria-label={t('library.searchWorks')}
        placeholder={t('library.searchWorks')}
        data-autofocus
        maxLength={200}
        value={query}
        onValueChange={(value) => {
          setQuery(value);
          setCursor(null);
          setNext(null);
          setItems([]);
        }}
      />
      <div className="bot-works" aria-busy={busy}>
        {items.map((work) => (
          <Button
            key={work.id}
            className="btn btn--ghost"
            onClick={() => {
              onPick(work);
            }}
          >
            <Icon name="doc" size={14} />
            <span>{work.title}</span>
          </Button>
        ))}
        {busy ? (
          <span role="status">{t('common.loading')}</span>
        ) : error ? (
          <div role="alert">
            {errorText(error)}{' '}
            <Button
              className="btn btn--small"
              onClick={() => {
                setAttempt((n) => n + 1);
              }}
            >
              {t('common.retry')}
            </Button>
          </div>
        ) : next ? (
          <Button
            className="btn btn--small"
            onClick={() => {
              setCursor(next);
            }}
          >
            {t('common.more')}
          </Button>
        ) : (
          items.length === 0 && <span role="status">{t('bot.noResults')}</span>
        )}
      </div>
    </Dialog>
  );
}

function RetryTask({
  client,
  task,
  initialMemory,
  onClose,
  onConfirm,
}: Pick<BotProps, 'client' | 'onClose'> & {
  task: BotTask;
  initialMemory: ChatOptions;
  onConfirm: (target: BotTarget | null, memory: ChatOptions) => void;
}) {
  const [memory, setMemory] = useState(initialMemory);
  const [target, setTarget] = useState<BotTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const id = task.work_id;
    if (!id) return;
    let alive = true;
    void client.works.get(id).then(
      (work) => {
        if (!alive) return;
        const issue = botWorkIssue(id, work);
        if (issue) setError(t(issue));
        else setTarget(work);
      },
      (err: unknown) => {
        if (alive) setError(errorText(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [client, task.work_id]);
  return (
    <Dialog
      title={t('bot.retryTitle')}
      onClose={onClose}
      footer={
        <>
          <Button className="btn" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            className="btn btn--primary dialog__primary"
            disabled={task.work_id !== null && !target}
            onClick={() => {
              onConfirm(target, memory);
            }}
          >
            {t('bot.confirmRetry')}
          </Button>
        </>
      }
    >
      <div className="bot-retry">
        <p>{task.text}</p>
        <ChatMemory
          client={client}
          workId={task.work_id ?? undefined}
          projectIds={target?.project_ids}
          value={memory}
          onChange={setMemory}
          disabled={!!task.work_id && !target}
        />
        {target ? (
          <>
            <strong>{target.title}</strong>{' '}
            <span className="muted">
              {t('bot.version', { revision: target.current_revision_id })}
            </span>
          </>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : task.work_id ? (
          <p role="status">{t('common.loading')}</p>
        ) : (
          t('bot.none')
        )}
      </div>
    </Dialog>
  );
}

function ConfirmationCard({
  confirmation,
  busy,
  canEdit,
  onEdit,
  onResolve,
}: {
  confirmation: NonNullable<BotTask['confirmation']>;
  busy: boolean;
  canEdit: boolean;
  onEdit: () => void;
  onResolve: (approve: boolean) => Promise<void>;
}) {
  const deadline = Date.parse(confirmation.expires_at);
  const [expired, setExpired] = useState(() => !(deadline > Date.now()));
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let timer: number;
    const tick = () => {
      const remaining = deadline - Date.now();
      setExpired(!(remaining > 0));
      if (remaining > 0) timer = window.setTimeout(tick, Math.min(remaining, 2_147_483_647));
    };
    tick();
    return () => {
      window.clearTimeout(timer);
    };
  }, [deadline]);
  const stale = error instanceof ApiError && [404, 409, 410].includes(error.status);
  const resolve = async (approve: boolean) => {
    if (!(deadline > Date.now())) {
      setExpired(true);
      return;
    }
    setError(null);
    try {
      await onResolve(approve);
    } catch (err) {
      setError(err);
    }
  };
  const title = t(`bot.${confirmation.kind}`);
  return (
    <section className="bot-confirm" aria-label={title} aria-busy={busy}>
      <div className="bot-line">
        <strong>{title}</strong>
        {!expired && !stale && (
          <time dateTime={confirmation.expires_at}>
            {t('bot.expires', { time: formatDateTime(new Date(deadline)) })}
          </time>
        )}
      </div>
      <p>{confirmation.summary}</p>
      {expired || stale ? (
        <span role="alert">{t(expired ? 'bot.expired' : 'bot.stale')}</span>
      ) : (
        !!error && <span role="alert">{errorText(error)}</span>
      )}
      <div className="bot-line">
        {!expired && !stale && (
          <>
            <Button
              className="btn btn--small btn--primary"
              disabled={busy}
              onClick={() => resolve(true)}
            >
              {t('bot.approve')}
            </Button>
            <Button className="btn btn--small" disabled={busy} onClick={() => resolve(false)}>
              {t('bot.decline')}
            </Button>
          </>
        )}
        <Button className="btn btn--small btn--ghost" disabled={busy || !canEdit} onClick={onEdit}>
          {t('bot.edit')}
        </Button>
        {busy && <small role="status">{t('bot.resolving')}</small>}
      </div>
    </section>
  );
}

export function BotTaskRow({
  sourceProps,
  task,
  session,
  onRetry,
  onEdit,
  resolving,
  onOpen,
  canRetry,
}: {
  sourceProps: Pick<Parameters<typeof Sources>[0], 'client' | 'skip' | 'onSkip' | 'onManage'>;
  task: BotTask;
  session: CreatorBotSession;
  onRetry: () => void;
  onEdit: () => void;
  resolving: boolean;
  onOpen: (id: string) => Promise<string | undefined>;
  canRetry: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => {
      setCopied(false);
    }, 2000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [copied]);
  const run = async (action: () => Promise<void> | Promise<string | undefined>) => {
    setError(null);
    try {
      const issue = await action();
      if (issue) setError(issue);
    } catch (err) {
      setError(errorText(err));
    }
  };
  const copy = async () => {
    setError(null);
    try {
      if (window.creatorhub) await window.creatorhub.copyText(task.reply);
      else await navigator.clipboard.writeText(task.reply);
      setCopied(true);
    } catch {
      setError(t('ai.fullCopyFailed'));
    }
  };
  const confirmation = task.status === 'waiting' ? task.confirmation : undefined;
  const expired = confirmation && !(Date.parse(confirmation.expires_at) > Date.now());
  const workId = task.results?.some((result) => result.id === task.work_id) ? null : task.work_id;
  const isProactive = task.origin === 'proactive_reminder' || task.text.trim() === '';
  return (
    <article className="bot-task">
      {!isProactive && <p className="bot-task__user">{task.text}</p>}
      <div className="bot-line bot-task__meta">
        <Icon name="robot" size={16} />
        <strong role="status" data-status={task.status}>
          {confirmation ? t(expired ? 'memory.expired' : 'bot.awaiting') : t(`bot.${task.status}`)}
        </strong>
        <time dateTime={task.created_at} title={formatDateTime(new Date(task.created_at))}>
          {formatWhen(task.created_at)}
        </time>
        {task.status === 'waiting' && task.next_run_at && (
          <time dateTime={task.next_run_at}>
            {t('bot.next', { time: formatDateTime(new Date(task.next_run_at)) })}
          </time>
        )}
        {activeTask(task) && !confirmation && (
          <Button className="btn btn--small" onClick={() => run(() => session.stop(task.id))}>
            {t('ai.stop')}
          </Button>
        )}
      </div>
      {task.steps.length > 0 && (
        <ol className="bot-task__steps">
          {task.steps.map((step, index) => {
            const { label, detail } = botStepText(step);
            return (
              <li key={`${step.label}-${String(index)}`}>
                <span data-status={step.status}>{t(`bot.${step.status}`)}</span> · {label}
                {detail && <p>{detail}</p>}
              </li>
            );
          })}
        </ol>
      )}
      {task.reply && <p className="bot-task__reply">{task.reply}</p>}
      {confirmation && (
        <ConfirmationCard
          key={confirmation.id}
          confirmation={confirmation}
          busy={resolving}
          canEdit={canRetry}
          onEdit={onEdit}
          onResolve={(approve) => session.resolve(task.id, confirmation.id, approve)}
        />
      )}
      <Sources {...sourceProps} turnId={task.id} used={task.memory_used} />
      {!!task.results?.length && (
        <ul className="bot-results" aria-label={t('bot.results')}>
          {task.results.map((work) => (
            <li key={work.id}>
              <Button className="btn btn--small" onClick={() => run(() => onOpen(work.id))}>
                <Icon name={WORK_TYPE[work.type].icon} size={15} />
                <span>{work.title || t('memory.fallback')}</span>
                <small>{WORK_TYPE[work.type].label}</small>
                <span>{t('bot.openWork')}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {workId && task.work_title && <strong>{task.work_title}</strong>}
      <div className="bot-line">
        {workId && (
          <Button className="btn btn--small" onClick={() => run(() => onOpen(workId))}>
            <Icon name="doc" size={14} />
            {t('bot.openWork')}
          </Button>
        )}
        {task.status === 'failed' && (
          <Button className="btn btn--small" disabled={!canRetry} onClick={onRetry}>
            <Icon name="retry" size={14} />
            {t('common.retry')}
          </Button>
        )}
        {task.reply && (
          <Button className="btn btn--ghost btn--small" onClick={copy}>
            <Icon name={copied ? 'check' : 'copy'} size={14} />
            {copied ? t('common.copied') : t('bot.copy')}
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

export function CreatorBot({ client, open, onClose, onOpenWork, onOpenServices }: BotProps) {
  const session = useMemo(() => new CreatorBotSession(client.bot), [client]);
  const s = useStore(session);
  const { state } = useAiLibrary();
  const [text, setText] = useState('');
  const [target, setTarget] = useState<BotTarget | null>(null);
  const [memory, setMemory] = useState(newChatOptions);
  const [skip, setSkip] = useState(false);
  const [picking, setPicking] = useState(false);
  const [retry, setRetry] = useState<BotTask | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const sentFromDraft = useRef(false);
  const generation = useRef(0);
  const opener = useMemo(() => (open ? document.activeElement : null), [open]);
  const navigating = useRef(false);
  useChangeEvents((event) => {
    if (open && event.action === 'bot.changed') void session.refresh();
  });
  useEffect(() => {
    if (!open) return;
    navigating.current = false;
    const stop = watchBot(session, document, window);
    return () => {
      generation.current++;
      stop();
      following.current = true;
      if (!navigating.current && opener instanceof HTMLElement)
        opener.focus({ preventScroll: true });
    };
  }, [open, session, opener]);
  useLayoutEffect(() => {
    const el = thread.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [open, s.tasks]);
  if (!open) return null;
  const openWork = async (id: string) => {
    const before = generation.current;
    const work = await client.works.get(id);
    if (before !== generation.current) return;
    const issue = botWorkIssue(id, work);
    if (issue) return t(issue);
    navigating.current = true;
    onClose();
    onOpenWork(work);
  };
  const request = (message: string, work: BotTarget | null, options = memory) =>
    botRequest(message, work, {
      ...options,
      ...(skip && { memory_mode: 'off' as const }),
      ...shownModel(state),
      language: state.preferences?.output_language ?? 'follow',
      interface_language: interfaceLanguage(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  const send = async (payload: BotSendRequest, draft: boolean) => {
    sentFromDraft.current = draft;
    if (await session.send(payload)) {
      if (payload.memory_mode === 'off') setSkip(false);
      if (draft) setText('');
      following.current = true;
      const el = thread.current;
      if (el) el.scrollTop = el.scrollHeight;
      input.current?.focus();
    }
  };
  const locked = s.sending || !!s.unsent;
  const canSend = text.trim() !== '' && !locked;
  return (
    <ModalShell dismissible onClose={onClose} initialFocus={() => input.current}>
      <div className="dialog creator-bot">
        <div className="dialog__head">
          <Icon name="robot" />
          <DialogTitle className="dialog__title">{t('bot.title')}</DialogTitle>
          {s.engine && (
            <span className="muted">{s.engine === 'loopx' ? 'LoopX' : t('bot.local')}</span>
          )}
          <Button
            className="btn btn--icon btn--ghost dialog__primary"
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <Icon name="close" />
          </Button>
        </div>
        {!!s.listError && (
          <div className="bot-line bot-error" role="alert">
            <Icon name="offline" />
            {errorText(s.listError)}
            <Button className="btn btn--small" onClick={() => session.refresh()}>
              {t('common.retry')}
            </Button>
          </div>
        )}
        <div
          className="bot-thread"
          role="log"
          tabIndex={0}
          aria-label={t('bot.thread')}
          ref={thread}
          onScroll={(e) => {
            const el = e.currentTarget;
            following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
        >
          {s.more && (
            <div className="bot-line bot-earlier">
              {!!s.olderError && <span role="alert">{errorText(s.olderError)}</span>}
              <Button
                className="btn btn--small btn--ghost"
                disabled={s.loadingOlder}
                onClick={() => {
                  following.current = false;
                  return session.loadOlder();
                }}
              >
                <Icon name="history" size={14} />
                {s.loadingOlder ? t('common.loading') : t('bot.older')}
              </Button>
            </div>
          )}
          {!s.engine && !s.listError && <p role="status">{t('common.loading')}</p>}
          {s.engine && s.tasks.length === 0 && !text && (
            <div className="bot-examples">
              {(target
                ? (['bot.polish', 'bot.watch'] as const)
                : (['bot.count', 'bot.create'] as const)
              ).map((key) => (
                <Button
                  key={key}
                  className="btn"
                  disabled={locked}
                  onClick={() => {
                    setText(t(key).replace(/…$/, ''));
                    input.current?.focus();
                  }}
                >
                  {t(key)}
                </Button>
              ))}
            </div>
          )}
          {s.tasks.map((task) => (
            <BotTaskRow
              sourceProps={{
                client,
                onManage: onClose,
                skip,
                onSkip: () => {
                  setSkip((value) => !value);
                },
              }}
              key={task.id}
              task={task}
              session={session}
              onRetry={() => {
                setRetry(task);
              }}
              resolving={s.resolving.has(task.id)}
              onEdit={() => {
                if (!text.trim()) setText(task.text);
                input.current?.focus();
              }}
              canRetry={!locked}
              onOpen={openWork}
            />
          ))}
        </div>
        <div className="bot-compose">
          {!!s.sendError && (
            <div role="alert" className="bot-line bot-error">
              {s.unsent ? (
                <>
                  <span className="bot-pending">
                    {t('bot.uncertain')} · {s.unsent.text}
                  </span>
                  <Button
                    className="btn btn--small"
                    onClick={() => s.unsent && send(s.unsent, sentFromDraft.current)}
                  >
                    {t('bot.resend')}
                  </Button>
                </>
              ) : s.sendError instanceof ApiError && s.sendError.status === 409 ? (
                t('bot.changed')
              ) : (
                errorText(s.sendError)
              )}
              <Button
                className="btn btn--small btn--ghost"
                onClick={() => {
                  session.dismissError();
                }}
              >
                {t('common.close')}
              </Button>
            </div>
          )}
          {prefsError && <p role="alert">{prefsError}</p>}
          <ChatMemory
            client={client}
            workId={target?.id}
            value={memory}
            onChange={setMemory}
            cancelSkip={
              skip
                ? () => {
                    setSkip(false);
                  }
                : undefined
            }
            disabled={locked}
            projectIds={target ? (target.project_ids ?? []) : undefined}
          />
          <Textarea
            ref={input}
            className="bot-input"
            rows={2}
            autoResize
            maxLength={16000}
            value={text}
            onValueChange={setText}
            readOnly={locked}
            aria-label={t('bot.message')}
            placeholder={t('bot.placeholder')}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !e.metaKey || e.nativeEvent.isComposing || e.repeat) return;
              e.preventDefault();
              e.stopPropagation();
              if (canSend) void send(request(text, target), true);
            }}
          />
          <div className="bot-line">
            <Button
              className="btn btn--small bot-pick"
              disabled={locked}
              aria-haspopup="dialog"
              aria-label={t('bot.pick')}
              title={target?.title ?? t('bot.pick')}
              onClick={() => {
                setPicking(true);
              }}
            >
              <Icon name="doc" size={14} />
              <span>{target?.title ?? t('bot.pick')}</span>
            </Button>
            {target && (
              <Button
                className="btn btn--small btn--icon btn--ghost"
                disabled={locked}
                aria-label={t('bot.clear')}
                title={t('bot.clear')}
                onClick={() => {
                  setTarget(null);
                  setMemory({ ...newChatOptions(), memory_mode: memory.memory_mode });
                  session.dismissError();
                }}
              >
                <Icon name="close" size={14} />
              </Button>
            )}
            <LanguageModelChip
              deferModels
              sample={text}
              onError={setPrefsError}
              onOpenServices={() => {
                navigating.current = true;
                onOpenServices();
              }}
            />
            <Button
              className="btn btn--primary dialog__primary"
              disabled={!canSend}
              aria-keyshortcuts="Meta+Enter"
              title={t('bot.send') + ' (⌘↩)'}
              onClick={() => send(request(text, target), true)}
            >
              {t('bot.send')}
              <Icon name="send" size={15} />
            </Button>
          </div>
        </div>
        {picking && (
          <WorkPicker
            client={client}
            onClose={() => {
              setPicking(false);
            }}
            onPick={(work) => {
              setTarget(work);
              setMemory({ ...newChatOptions(), memory_mode: memory.memory_mode });
              setPicking(false);
              session.dismissError();
            }}
          />
        )}
        {retry && (
          <RetryTask
            client={client}
            task={retry}
            initialMemory={
              retry.work_id === (target?.id ?? null)
                ? memory
                : { ...newChatOptions(), memory_mode: memory.memory_mode }
            }
            onClose={() => {
              setRetry(null);
            }}
            onConfirm={(work, options) => {
              setRetry(null);
              void send(request(retry.text, work, options), false);
            }}
          />
        )}
      </div>
    </ModalShell>
  );
}
