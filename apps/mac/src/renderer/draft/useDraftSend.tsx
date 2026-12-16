import { ApiError } from '@qiu-creator/api-client';
import { PUBLISH_ERROR_SEGMENT, type CreatePublicationRequest } from '@qiu-creator/contracts';
import { useCallback, useRef, useEffect, useState, type ReactNode } from 'react';
import { errorText, t } from '../i18n.js';
import { requestSettings } from '../navigation.js';
import type { WechatArticle } from '../preview/wechat-article.js';
import { useDraftStore } from './context.js';
import { DraftConfirm, DraftIntro, draftIntroSeen, type CoverChoice } from './DraftConfirm.js';
import { DraftArea, DraftButton } from './DraftEntry.js';
import {
  canSend,
  primaryAction,
  type DraftError,
  type DraftFields,
  type ErrorActionId,
  type SendAction,
} from './draft-model.js';
import { errorCode, usePublishState, useWorkDraft } from './draft-store.js';

/** What the 公眾號 preview gives 傳到草稿箱 about the work and its 公眾號 version. */
export interface DraftOptions {
  workId: string;
  /** The work's current revision number (r16). */
  revision: number;
  revisionNumberOf: (revisionId: string) => number | null;
  /** Saves the editor's draft; resolves with the saved revision id the send is based on. */
  beforeSend: () => Promise<string>;
  /** The 公眾號 version's title and cover (確認單 edits are written back to it). */
  variant: { title: string; coverAssetId: string | null; coverUrl: string | null };
  /** The article's pictures, to pick a cover from. */
  images: readonly CoverChoice[];
  onSetCover: (assetId: string) => void;
  onSaveTitle: (title: string) => void;
  onGoPublish: () => void;
  /** Opens the 歷史 tab on this send's record. */
  onShowRecord: () => void;
}

export interface DraftUi {
  /** Which button leads on the 排版 row. */
  primary: 'copy' | 'draft';
  button: ReactNode;
  area: ReactNode;
  dialogs: ReactNode;
}

const BACKSTAGE = 'https://mp.weixin.qq.com/';

/** The first characters of the article as a summary (the 確認單 lets you change it; 120 at most). */
function digestOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length <= 54 ? flat : `${chars.slice(0, 54).join('')}…`;
}

function base64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export interface SendFailure {
  card: DraftError | null;
  text: string;
}

/** A request the service turned down before starting (409, cover_missing…): a card when it has a code. */
function requestError(err: unknown): SendFailure {
  const code = errorCode(err);
  const gaps = err instanceof ApiError ? err.body?.error.details?.['placeholders'] : undefined;
  if (typeof gaps === 'number')
    return { card: null, text: t('workV2.checkPlaceholders', { count: gaps }) };
  if (code === null) return { card: null, text: errorText(err) };
  return {
    card: {
      code,
      segment: PUBLISH_ERROR_SEGMENT[code],
      at: new Date().toISOString(),
      ip: null,
      detail: code,
      image: null,
    },
    text: errorText(err),
  };
}

export function useDraftSend(
  options: DraftOptions | undefined,
  ctx: {
    article: WechatArticle;
    title: string;
    startCopy: () => void;
    /**
     * The part of the window ⇧⌘D answers in: this work's preview (v1) or pane (v2),
     * found from this layout's own element, so another work's open tab never answers.
     */
    scope: () => Element | null;
  },
): DraftUi | null {
  const store = useDraftStore();
  const publish = usePublishState(store);
  const { summary, task } = useWorkDraft(store, options?.workId ?? '');
  const [stage, setStage] = useState<'intro' | 'confirm' | null>(null);
  const [forceCreate, setForceCreate] = useState(false);
  const [cancelAsk, setCancelAsk] = useState(false);
  const [ipCopied, setIpCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SendFailure | null>(null);
  const [last, setLast] = useState<{ fields: DraftFields; action: SendAction } | null>(null);
  const themeName = t(`wechatLayout.${ctx.article.theme}` as 'wechatLayout.sujian');

  const open = useCallback(() => {
    if (publish.status !== 'connected') return;
    setStage(draftIntroSeen() ? 'confirm' : 'intro');
  }, [publish.status]);

  // The latest scope for the key handler below (a new function each render).
  const scope = useRef(ctx.scope);
  useEffect(() => {
    scope.current = ctx.scope;
  });
  // ⌘⇧D while the preview has focus: opens the sheet, never sends.
  useEffect(() => {
    if (options === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.isComposing || e.code !== 'KeyD')
        return;
      const panel = scope.current();
      if (panel === null || !panel.contains(document.activeElement)) return;
      e.preventDefault();
      open();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [options, open]);

  if (options === undefined || store === null) return null;

  const send = async (fields: DraftFields, action: SendAction) => {
    if (publish.status !== 'connected' || fields.coverAssetId === null) return;
    if (fields.title !== options.variant.title) options.onSaveTitle(fields.title);
    setStage(null);
    setForceCreate(false);
    setFailure(null);
    setLast({ fields, action });
    setBusy(true);
    try {
      const base = await options.beforeSend();
      const figures = await ctx.article.figures();
      const request: CreatePublicationRequest = {
        account_id: publish.account.id,
        base_revision: base,
        action,
        fields: {
          title: fields.title,
          author: fields.author,
          digest: fields.digest,
          content_source_url: fields.sourceUrl,
          need_open_comment: fields.comments,
          only_fans_can_comment: fields.comments && fields.fansOnlyComments,
        },
        cover_asset_id: fields.coverAssetId,
        figures: figures.map((f) => ({
          kind: f.kind,
          source: f.source,
          png_base64: base64(f.png),
          width: f.width,
          height: f.height,
        })),
      };
      await store.send(options.workId, request);
    } catch (err) {
      setFailure(requestError(err));
    } finally {
      setBusy(false);
    }
  };

  const decide = (decision: 'retry' | 'skip' | 'accept_quality') => {
    if (task === null) return;
    setBusy(true);
    store
      .resolve(task, decision)
      .catch((err: unknown) => {
        setFailure(requestError(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const onAction = (action: ErrorActionId) => {
    const error = task?.error ?? failure?.card ?? null;
    switch (action) {
      case 'redeploy':
      case 'settings':
      case 'rotateToken':
      case 'rotateSecret':
      case 'retest':
        requestSettings('publish');
        return;
      case 'createNew':
        setForceCreate(true);
        setStage('confirm');
        return;
      case 'retry':
      case 'retryNow':
      case 'addedRetry':
        if (last !== null) void send(last.fields, last.action);
        else open();
        return;
      case 'useCopy':
        store.dismiss(options.workId);
        setFailure(null);
        ctx.startCopy();
        return;
      case 'copyIp':
        if (error?.ip != null) {
          void window.creatorhub?.copyText(error.ip).then(() => {
            setIpCopied(true);
          });
        }
        return;
      case 'openBackstage':
      case 'openPermissions':
        window.open(BACKSTAGE, '_blank');
        return;
      case 'tomorrow':
        store.dismiss(options.workId);
        setFailure(null);
        return;
      case 'retryFailed':
        decide('retry');
        return;
      case 'skipFailed':
        decide('skip');
        return;
      case 'acceptQuality':
        decide('accept_quality');
        return;
      case 'changeCover':
        setFailure(null);
        setStage('confirm');
        return;
      case 'cancelSend':
        setCancelAsk(true);
        return;
    }
  };

  const account = publish.status === 'connected' ? publish.account : null;
  const rendered = ctx.article.preview;
  const fields: DraftFields = {
    title: last?.fields.title ?? options.variant.title,
    author: last?.fields.author ?? '',
    digest: last?.fields.digest ?? digestOf(rendered.text),
    coverAssetId: options.variant.coverAssetId,
    comments: last?.fields.comments ?? true,
    fansOnlyComments: last?.fields.fansOnlyComments ?? false,
    sourceUrl: last?.fields.sourceUrl ?? '',
  };

  const dialogs =
    account === null ? null : stage === 'intro' ? (
      <DraftIntro
        account={account}
        onCancel={() => {
          setStage(null);
        }}
        onContinue={() => {
          setStage('confirm');
        }}
      />
    ) : stage === 'confirm' ? (
      <DraftConfirm
        key={forceCreate ? 'create' : 'auto'}
        account={account}
        initial={fields}
        coverUrl={options.variant.coverUrl}
        images={options.images}
        themeName={themeName}
        chars={rendered.chars}
        pictures={rendered.uploads.length}
        lastDraft={forceCreate ? null : (summary?.lastDraft ?? null)}
        currentRevision={options.revision}
        revisionNumberOf={options.revisionNumberOf}
        onSetCover={options.onSetCover}
        onGoPublish={() => {
          setStage(null);
          options.onGoPublish();
        }}
        onCancel={() => {
          setStage(null);
          setForceCreate(false);
        }}
        onSend={(f, a) => {
          void send(f, a);
        }}
      />
    ) : null;

  return {
    primary: primaryAction(publish),
    button: (
      <DraftButton
        publish={publish}
        task={task}
        disabled={busy || (publish.status === 'connected' && !canSend(publish))}
        onOpen={open}
        onCancel={() => {
          setCancelAsk(true);
        }}
        onCopy={ctx.startCopy}
      />
    ),
    area: (
      <DraftArea
        publish={publish}
        task={task}
        summary={summary}
        failure={failure}
        themeName={themeName}
        busy={busy}
        cancelAsk={cancelAsk}
        onCancelAsk={setCancelAsk}
        onCancelConfirm={() => {
          setCancelAsk(false);
          if (task !== null)
            void store.cancel(task).catch((err: unknown) => {
              setFailure(requestError(err));
            });
        }}
        onAction={onAction}
        onDismiss={() => {
          store.dismiss(options.workId);
          setFailure(null);
        }}
        onOpenBackstage={() => {
          window.open(BACKSTAGE, '_blank');
        }}
        onShowRecord={options.onShowRecord}
        ipCopied={ipCopied}
      />
    ),
    dialogs,
  };
}
