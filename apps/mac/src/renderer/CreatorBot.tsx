import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type { BotSendRequest, BotTask, BotWork, WorkDetail } from '@qiu-creator/contracts';
import { createStickToBottom, type StickToBottom } from '@ui-sdk/core';
import { Button } from '@ui-sdk/react/button';
import { DialogTitle } from '@ui-sdk/react/dialog';
import { Input } from '@ui-sdk/react/input';
import { Textarea } from '@ui-sdk/react/textarea';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BotFace } from './bot/BotFace.js';
import { BotTurn } from './bot/BotTurn.js';
import type { BotHost } from './bot/WorkRows.js';
import { LanguageModelChip, shownModel } from './AiChoices.js';
import { interfaceLanguage, useAiLibrary } from './ai-library.js';
import { useStore } from './ai-parts.js';
import {
  botRequest,
  botWorkIssue,
  CreatorBotSession,
  watchBot,
  writingTask,
  type BotTarget,
} from './creator-bot.js';
import { Dialog, ModalShell } from './Dialog.js';
import { useChangeEvents } from './events.js';
import { Icon } from './Icon.js';
import { errorText, t } from './i18n.js';
import { ChatMemory } from './memory/ChatMemory.js';
import { currentMotionMode, moves } from './motion-mode.js';
import type { EventStreamStatus } from '../shared/bridge.js';
import { newChatOptions, type ChatOptions } from './memory/chat-options.js';
import './bot/bot.css';
import './creator-bot.css';

interface BotProps {
  client: CreatorHubClient;
  open: boolean;
  onClose: () => void;
  onOpenWork: (work: WorkDetail) => void;
  /** The work with its 歷史 in front, to pick a version from. */
  onOpenHistory: (work: WorkDetail) => void;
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

/** The longest wish that can still join a reply under way. */
const JOIN_MAX = 4000;

export function CreatorBot({
  client,
  open,
  onClose,
  onOpenWork,
  onOpenHistory,
  onOpenServices,
}: BotProps) {
  const session = useMemo(() => new CreatorBotSession(client.bot), [client]);
  const s = useStore(session);
  const { state } = useAiLibrary();
  const [text, setText] = useState('');
  const [target, setTarget] = useState<BotTarget | null>(null);
  const [memory, setMemory] = useState(newChatOptions);
  const [picking, setPicking] = useState(false);
  const [retry, setRetry] = useState<BotTask | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [halting, setHalting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const stick = useRef<StickToBottom | null>(null);
  const [away, setAway] = useState(false);
  /** The turn written in front of the reader, whose question stays in sight until they scroll. */
  const live = useRef<string | null>(null);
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
    const bridge = window.creatorhub;
    const offStream = bridge?.onBotStream((event) => {
      session.onStream(event);
    });
    let previous: EventStreamStatus | null = null;
    const offStatus = bridge?.onEventStatus((status) => {
      if (status === 'open' && previous === 'reconnecting') session.resume();
      previous = status;
    });
    return () => {
      generation.current++;
      stop();
      offStream?.();
      offStatus?.();
      if (!navigating.current && opener instanceof HTMLElement)
        opener.focus({ preventScroll: true });
    };
  }, [open, session, opener]);
  useLayoutEffect(() => {
    const el = thread.current;
    if (!open || !el) return;
    const follow = createStickToBottom({
      threshold: 48,
      onChange: (state) => {
        setAway(!state.atBottom);
      },
    });
    stick.current = follow;
    const disconnect = follow.connect(el);
    return () => {
      disconnect();
      stick.current = null;
      live.current = null;
      setAway(false);
    };
  }, [open]);
  const last = s.tasks.at(-1);
  const writingId = last && writingTask(last) ? last.id : null;
  const turns = s.tasks.length;
  useEffect(() => {
    if (writingId !== null) live.current = writingId;
  }, [writingId]);
  // Follow a reply as it grows, but never push its own question out of sight.
  useLayoutEffect(() => {
    const el = thread.current;
    const turn = el?.querySelector<HTMLElement>('.bx-turn:last-of-type');
    if (!open || !el || !turn) return;
    const observer = new ResizeObserver(() => {
      if (live.current === null || stick.current?.get().following !== true) return;
      const top =
        el.scrollTop + turn.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
      if (top >= el.scrollHeight - el.clientHeight) return;
      stick.current.release();
      el.scrollTop = top;
    });
    observer.observe(turn);
    return () => {
      observer.disconnect();
    };
  }, [open, turns]);
  if (!open) return null;
  const openWork = async (id: string, show: (work: WorkDetail) => void) => {
    const before = generation.current;
    setNotice(null);
    try {
      const work = await client.works.get(id);
      if (before !== generation.current) return;
      const issue = botWorkIssue(id, work);
      if (issue) {
        setNotice(t(issue));
        return;
      }
      navigating.current = true;
      onClose();
      show(work);
    } catch (err) {
      if (before === generation.current) setNotice(errorText(err));
    }
  };
  const host: BotHost = {
    client,
    openWork: (id) => void openWork(id, onOpenWork),
    openHistory: (id) => void openWork(id, onOpenHistory),
  };
  const openServices = () => {
    navigating.current = true;
    onOpenServices();
  };
  const request = (message: string, work: BotTarget | null, options = memory) =>
    botRequest(message, work, {
      ...options,
      ...shownModel(state),
      language: state.preferences?.output_language ?? 'follow',
      interface_language: interfaceLanguage(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  const send = async (payload: BotSendRequest, draft: boolean) => {
    sentFromDraft.current = draft;
    if (await session.send(payload)) {
      if (draft) setText('');
      stick.current?.scrollToBottom();
      input.current?.focus();
    }
  };
  const running = s.tasks.findLast(writingTask);
  /** Said while it works: one more wish for the same reply. While it speaks: that one ends here. */
  const say = async (message: string, draft: boolean) => {
    setNotice(null);
    if (running?.attempt !== undefined) {
      const same = running.work_id === (target?.id ?? null);
      if (running.reply === '' && same && message.trim().length <= JOIN_MAX) {
        try {
          if (await session.join(running.id, message.trim())) {
            if (draft) setText('');
            stick.current?.scrollToBottom();
            return;
          }
        } catch {
          return;
        }
      } else if (running.reply !== '') {
        // It may have ended meanwhile; either way the new message is sent.
        await session.stop(running.id).catch(() => undefined);
      }
    }
    await send(request(message, target), draft);
  };
  const pick = async (choice: BotWork) => {
    const work = await client.works.get(choice.id);
    const issue = botWorkIssue(choice.id, work);
    if (issue) setNotice(t(issue));
    else await send(request(work.title || choice.title, work), false);
  };
  const stop = async () => {
    if (!running) return;
    setHalting(true);
    setNotice(null);
    try {
      await session.stop(running.id);
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setHalting(false);
      input.current?.focus();
    }
  };
  const locked = s.sending || !!s.unsent;
  const canSend = text.trim() !== '' && !locked;
  const stopping = text.trim() === '' && running !== undefined;
  return (
    <ModalShell dismissible onClose={onClose} initialFocus={() => input.current}>
      <div className="dialog creator-bot">
        <div className="dialog__head">
          <Icon name="robot" />
          <DialogTitle className="dialog__title">{t('bot.title')}</DialogTitle>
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
          className="bot-thread bx"
          onWheel={() => {
            live.current = null;
          }}
          onKeyDown={(e) => {
            if (['End', 'PageDown', 'ArrowDown', ' '].includes(e.key)) live.current = null;
          }}
          role="log"
          tabIndex={0}
          aria-label={t('bot.thread')}
          ref={thread}
        >
          {s.more && (
            <div className="bot-line bot-earlier">
              {!!s.olderError && <span role="alert">{errorText(s.olderError)}</span>}
              <Button
                className="btn btn--small btn--ghost"
                disabled={s.loadingOlder}
                onClick={() => session.loadOlder()}
              >
                <Icon name="history" size={14} />
                {s.loadingOlder ? t('common.loading') : t('bot.older')}
              </Button>
            </div>
          )}
          {!s.engine && !s.listError && <p role="status">{t('common.loading')}</p>}
          {s.engine && s.tasks.length === 0 && (
            <div className="bx-hello">
              <BotFace />
              <div className="bx-starts">
                {s.suggestions.length > 0
                  ? s.suggestions.map(({ text: words, reason }) => (
                      <Button key={words} disabled={locked} onClick={() => say(words, false)}>
                        <b>{words}</b>
                        {reason !== '' && <small>{reason}</small>}
                      </Button>
                    ))
                  : (target
                      ? (['bot.polish', 'bot.watch'] as const)
                      : (['bot.count', 'bot.create'] as const)
                    ).map((key) => (
                      <Button
                        key={key}
                        disabled={locked}
                        onClick={() => {
                          setText(t(key).replace(/…$/, ''));
                          input.current?.focus();
                        }}
                      >
                        <b>{t(key)}</b>
                      </Button>
                    ))}
              </div>
            </div>
          )}
          {s.tasks.map((task, i) => {
            const after = s.tasks[i + 1];
            const choices = task.cards?.flatMap((card) =>
              card.kind === 'choices' ? card.items.map((work) => work.id) : [],
            );
            return (
              <BotTurn
                key={task.id}
                task={task}
                previous={s.tasks[i - 1]}
                newest={after === undefined}
                picked={choices?.find((id) => id === after?.work_id)}
                host={host}
                actions={{
                  undo: (changeId, redo) => session.undo(task.id, changeId, redo),
                  retryStep: (changeId, useLatest) =>
                    session.retry(task, {
                      change_id: changeId,
                      ...(useLatest && { use_latest: true }),
                    }),
                  changed: task.retry?.target_changed === true,
                  resolve: (id, approve, scheduleOverride) =>
                    session.resolve(task.id, id, approve, scheduleOverride),
                  edit: () => {
                    if (!text.trim()) setText(task.text);
                    input.current?.focus();
                  },
                  again: () =>
                    task.retry?.can_retry
                      ? session.retry(task)
                      : send(request(task.text, null), false),
                  pick,
                  retrying: s.steps.get(task.id),
                }}
                onStop={() => session.stop(task.id)}
                onRetry={(options) => session.retry(task, options)}
                onReview={() => {
                  setRetry(task);
                }}
                ready={!locked}
                onAsk={(words) => void say(words, false)}
                onOpenServices={openServices}
              />
            );
          })}
          {away && s.tasks.length > 0 && (
            <Button
              className="bx-latest"
              aria-label={t('botReply.latest')}
              title={t('botReply.latest')}
              onClick={() => {
                live.current = null;
                stick.current?.scrollToBottom({
                  behavior: moves(currentMotionMode()) ? 'smooth' : 'auto',
                });
              }}
            >
              <Icon name="chevronDown" size={18} />
            </Button>
          )}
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
          {notice !== null && <p role="alert">{notice}</p>}
          <ChatMemory
            client={client}
            workId={target?.id}
            value={memory}
            onChange={setMemory}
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
              if (canSend) void say(text, true);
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
              onOpenServices={openServices}
            />
            {stopping ? (
              <Button
                key="go"
                className="btn btn--primary dialog__primary bot-go"
                disabled={halting}
                onClick={stop}
              >
                {t('ai.stop')}
                <i className="bot-stop" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                key="go"
                className="btn btn--primary dialog__primary bot-go"
                disabled={!canSend}
                aria-keyshortcuts="Meta+Enter"
                title={t('bot.send') + ' (⌘↩)'}
                onClick={() => say(text, true)}
              >
                {t('bot.send')}
                <Icon name="send" size={15} />
              </Button>
            )}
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
