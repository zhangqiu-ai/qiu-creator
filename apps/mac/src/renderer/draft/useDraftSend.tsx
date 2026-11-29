import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n.js';
import { requestSettings } from '../navigation.js';
import type { WechatArticle } from '../preview/wechat-article.js';
import { DraftConfirm, DraftIntro, draftIntroSeen, type CoverChoice } from './DraftConfirm.js';
import { DraftArea, DraftButton } from './DraftEntry.js';
import type { SendInput } from './draft-gateway.js';
import {
  primaryAction,
  type DraftFields,
  type ErrorActionId,
  type SendAction,
} from './draft-model.js';
import { draftStore, useWorkDraft, usePublishState } from './draft-store.js';

/** What the 公眾號 preview gives 傳到草稿箱 about the work and its 公眾號 version. */
export interface DraftOptions {
  workId: string;
  /** The work's current revision number (r16). */
  revision: number;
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

/** The first characters of the article as a summary (the 確認單 lets you change it). */
function digestOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length <= 54 ? flat : `${chars.slice(0, 54).join('')}…`;
}

export function useDraftSend(
  options: DraftOptions | undefined,
  ctx: { article: WechatArticle; title: string; startCopy: () => void },
): DraftUi | null {
  const store = draftStore();
  const publish = usePublishState(store);
  const { summary, task } = useWorkDraft(options?.workId ?? '', store);
  const [stage, setStage] = useState<'intro' | 'confirm' | null>(null);
  const [forceCreate, setForceCreate] = useState(false);
  const [cancelAsk, setCancelAsk] = useState(false);
  const [ipCopied, setIpCopied] = useState(false);
  const lastInput = useRef<SendInput | null>(null);
  const themeName = t(`wechatLayout.${ctx.article.theme}` as 'wechatLayout.sujian');

  const open = useCallback(() => {
    if (publish.status !== 'connected') return;
    setStage(draftIntroSeen() ? 'confirm' : 'intro');
  }, [publish.status]);

  // ⌘⇧D while the preview has focus: opens the sheet, never sends.
  useEffect(() => {
    if (options === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.isComposing || e.code !== 'KeyD')
        return;
      const panel = document.getElementById('preview-panel');
      if (panel === null || !panel.contains(document.activeElement)) return;
      e.preventDefault();
      open();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [options, open]);

  // A send that ends while the App is not in front: a system notification.
  useEffect(
    () =>
      store.onFinished((done) => {
        if (options === undefined || done.workId !== options.workId) return;
        const account = publish.status === 'connected' ? publish.account.name : '';
        const title =
          done.state === 'done'
            ? done.action === 'update'
              ? t('draft.notifyUpdated')
              : t('draft.notifyDone')
            : t('draft.notifyFailed');
        void window.creatorhub?.notify({
          title,
          body: t('draft.notifyBody', { title: done.title, account }),
        });
      }),
    [store, options, publish],
  );

  if (options === undefined) return null;

  const send = async (fields: DraftFields, action: SendAction) => {
    if (fields.title !== options.variant.title) options.onSaveTitle(fields.title);
    setStage(null);
    setForceCreate(false);
    const out = await ctx.article.clipboard(false);
    const input: SendInput = {
      workId: options.workId,
      title: fields.title,
      revision: options.revision,
      theme: ctx.article.theme,
      action,
      fields,
      html: out.html,
      pictures: out.uploads.map((u) => ({ n: u.n, label: u.label, kind: u.kind })),
    };
    lastInput.current = input;
    await store.send(input);
  };

  const onAction = (action: ErrorActionId) => {
    const current = task;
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
        if (lastInput.current !== null) void store.send(lastInput.current);
        else open();
        return;
      case 'useCopy':
        store.dismiss(options.workId);
        ctx.startCopy();
        return;
      case 'copyIp':
        if (current?.error?.ip != null) {
          void window.creatorhub?.copyText(current.error.ip).then(() => {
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
        return;
      case 'retryImage':
      case 'retryFailed':
        if (current !== null) void store.gateway.retryFailed(current.id);
        return;
      case 'skipImage':
      case 'skipFailed':
        if (current !== null) void store.gateway.skipFailed(current.id);
        return;
      case 'adjustCrop':
      case 'changeCover':
        setStage('confirm');
        return;
      case 'revealImage':
        return;
      case 'cancelSend':
        setCancelAsk(true);
        return;
    }
  };

  const account = publish.status === 'connected' ? publish.account : null;
  const rendered = ctx.article.preview;
  const fields: DraftFields = {
    title: options.variant.title,
    author: '',
    digest: digestOf(rendered.text),
    coverAssetId: options.variant.coverAssetId,
    comments: true,
    fansOnlyComments: false,
    sourceUrl: '',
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
        revision={options.revision}
        themeName={themeName}
        cancelAsk={cancelAsk}
        onCancelAsk={setCancelAsk}
        onCancelConfirm={() => {
          setCancelAsk(false);
          if (task !== null)
            void store.gateway.cancel(task.id).then(() => {
              store.dismiss(options.workId);
            });
        }}
        onAction={onAction}
        onDismiss={() => {
          store.dismiss(options.workId);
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
