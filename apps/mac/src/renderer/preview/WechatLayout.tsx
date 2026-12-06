import { PlatformIcon } from '@qiu-creator/platform-icons';
import {
  WECHAT_BODY_LIMIT,
  WECHAT_THEMES,
  WECHAT_THEME_ORDER,
  type WechatThemeGroup,
  type WechatThemeId,
  type WechatUpload,
} from '@qiu-creator/platform-preview/wechat';
import {
  Menu,
  MenuContent,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from '../Dialog.js';
import { isV2 } from '../shell.js';
import { formatNumber, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import type { WechatArticle } from './wechat-article.js';
import { ownName, startOnChecked } from '../ui-sdk-fixes.js';
import { useDraftSend, type DraftOptions } from '../draft/useDraftSend.js';
import { embedImages, introSeen, setEmbedImages, setIntroSeen } from './wechat-theme-store.js';
import './wechat-layout.css';

/**
 * The 排版 row on the 公眾號 正文 screen (QC-136, PT-20261129-001 v16): the
 * theme picker, 複製到公眾號 (⌘⇧C while the preview has focus), the
 * first-use note, the 待上傳圖片 list, and the states around them (empty,
 * too long, only pictures, missing files, service down, copy failed). The
 * phone below shows the converter's own output. Keys, focus and dismissal of
 * the menu and the note are UI SDK's.
 */

const GROUPS = [
  { group: 'daily', label: 'wechatLayout.groupDaily' },
  { group: 'tutorial', label: 'wechatLayout.groupTutorial' },
  { group: 'essay', label: 'wechatLayout.groupEssay' },
] as const satisfies readonly { group: WechatThemeGroup; label: string }[];

const NAME = {
  sujian: 'wechatLayout.sujian',
  qingdan: 'wechatLayout.qingdan',
  liubai: 'wechatLayout.liubai',
  moxian: 'wechatLayout.moxian',
} as const;
const DESC = {
  sujian: 'wechatLayout.sujianDesc',
  qingdan: 'wechatLayout.qingdanDesc',
  liubai: 'wechatLayout.liubaiDesc',
  moxian: 'wechatLayout.moxianDesc',
} as const;
const FOR = {
  sujian: 'wechatLayout.sujianFor',
  qingdan: 'wechatLayout.qingdanFor',
  liubai: 'wechatLayout.liubaiFor',
  moxian: 'wechatLayout.moxianFor',
} as const;

/** How long 「已複製」 stays on the button (DESIGN.md: feedback stays where it happened). */
export const COPIED_MS = 2000;

function Swatch({ theme }: { theme: WechatThemeId }) {
  const [a, b, c] = WECHAT_THEMES[theme].swatch;
  return (
    <span className="wx-swatch" aria-hidden="true">
      <i style={{ background: a }} />
      <i style={{ background: b }} />
      <i style={{ background: c }} />
    </span>
  );
}

function ThemeMenu({ article }: { article: WechatArticle }) {
  const [open, setOpen] = useState(false);
  // One theme across the groups: each group is a radio group of its own (its label names it).
  const radio = {
    value: article.theme,
    onValueChange: (value: string) => {
      const next = WECHAT_THEME_ORDER.find((id) => id === value);
      if (next !== undefined) article.setTheme(next);
      setOpen(false);
    },
  };
  const name = t(NAME[article.theme]);
  return (
    <Menu open={open} modal={false} onOpenChange={setOpen}>
      <MenuTrigger className="wx-theme" aria-label={t('wechatLayout.themeCurrent', { name })}>
        <Swatch theme={article.theme} />
        <span className="wx-theme__name">{name}</span>
        <Icon name="chevronDown" size={12} />
      </MenuTrigger>
      {open && (
        <MenuContent
          // Opens on the theme in use.
          ref={startOnChecked}
          className="wx-tmenu"
          aria-label={t('wechatLayout.theme')}
          side="bottom"
          align="start"
          sideOffset={6}
        >
          {GROUPS.map(({ group, label }) => (
            <MenuRadioGroup key={group} className="wx-tmenu__group" {...radio}>
              <MenuGroupLabel className="wx-tmenu__label">{t(label)}</MenuGroupLabel>
              {WECHAT_THEME_ORDER.filter((id) => WECHAT_THEMES[id].group === group).map((id) => (
                <MenuRadioItem key={id} value={id} label={t(NAME[id])} className="wx-tmenu__item">
                  <Swatch theme={id} />
                  <span className="wx-tmenu__text">
                    <span className="wx-tmenu__name">
                      {t(NAME[id])}
                      {id === 'sujian' && (
                        <span className="wx-tmenu__default">{t('wechatLayout.default')}</span>
                      )}
                    </span>
                    <span className="wx-tmenu__desc">{t(DESC[id])}</span>
                    <span className="wx-tmenu__desc">{t(FOR[id])}</span>
                  </span>
                  <span className="wx-tmenu__check" aria-hidden="true">
                    {id === article.theme && <Icon name="check" size={14} />}
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          ))}
          <p className="wx-tmenu__note">{t('wechatLayout.themeNote')}</p>
        </MenuContent>
      )}
    </Menu>
  );
}

type CopyState =
  { phase: 'idle' } | { phase: 'busy' } | { phase: 'copied' } | { phase: 'failed'; reason: string };

interface UploadRow {
  upload: WechatUpload;
  copied: boolean;
  failed: boolean;
}

export interface WechatLayoutProps {
  article: WechatArticle;
  title: string;
  /** The work lives in a mounted folder (「外部」). */
  external: boolean;
  /** The local service answers; copying needs the body it serves. */
  serviceUp: boolean;
  /** 傳到草稿箱 (QC-137): the work and its 公眾號 version; absent hides it. */
  draft?: DraftOptions;
  /**
   * v2 發布 (QC-161 M5, V-06): where its parts go instead of one row: 排版 in
   * 正文's bar, the deliveries in the mode bar, their state above 發布檢查.
   */
  slots?: {
    theme: HTMLElement | null;
    actions: HTMLElement | null;
    status: HTMLElement | null;
  };
  /** v2: 「返回適配」 in the deliveries' 更多. */
  onBackToAdapt?: () => void;
}

export function WechatLayout({
  article,
  title,
  external,
  serviceUp,
  draft,
  slots,
  onBackToAdapt,
}: WechatLayoutProps) {
  const rendered = article.preview;
  const [copy, setCopy] = useState<CopyState>({ phase: 'idle' });
  const [rows, setRows] = useState<UploadRow[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [introOpen, setIntroOpen] = useState(false);
  const [dontShow, setDontShow] = useState(true);
  const [embed, setEmbed] = useState(() => embedImages());
  const rowRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const canCopy = serviceUp && !rendered.empty && copy.phase !== 'busy';
  const introName = ownName(t('wechatLayout.introTitle'));
  const bridge = window.creatorhub;

  const run = async () => {
    if (!canCopy || bridge === undefined) return;
    setCopy({ phase: 'busy' });
    try {
      const out = await article.clipboard(embed);
      await bridge.wechatCopy({ html: out.html, text: out.text });
      setRows(
        out.uploads.length === 0
          ? null
          : out.uploads.map((upload) => ({ upload, copied: false, failed: false })),
      );
      setNote(null);
      setCopy({ phase: 'copied' });
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setCopy((c) => (c.phase === 'copied' ? { phase: 'idle' } : c));
      }, COPIED_MS);
    } catch {
      setCopy({ phase: 'failed', reason: t('wechatLayout.failReason') });
    }
  };
  const start = () => {
    if (!canCopy) return;
    if (introSeen()) void run();
    else setIntroOpen(true);
  };

  // ⇧⌘D and ⇧⌘C answer only in this work: v2's deliveries are in the mode bar, so its pane.
  const scope = () =>
    slots !== undefined
      ? (rowRef.current?.closest('.tab-pane') ?? null)
      : (rowRef.current?.closest('#preview-panel') ?? null);
  const draftUi = useDraftSend(draft, { article, title, startCopy: start, scope });
  const copyLeads = draftUi === null || draftUi.primary === 'copy';

  // ⌘⇧C while the preview has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.isComposing) return;
      if (e.code !== 'KeyC') return;
      const panel = scope();
      if (panel == null || !panel.contains(document.activeElement)) return;
      e.preventDefault();
      start();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });

  const copyOne = async (n: number) => {
    const row = rows?.find((r) => r.upload.n === n);
    if (row === undefined || bridge === undefined) return;
    const mark = (patch: Partial<UploadRow>) => {
      setRows((prev) => prev?.map((r) => (r.upload.n === n ? { ...r, ...patch } : r)) ?? null);
    };
    try {
      const picture = await article.picture(row.upload);
      if (picture === null) throw new Error('no picture');
      await bridge.wechatCopyImage(picture);
      mark({ copied: true, failed: false });
      setNote(null);
    } catch {
      mark({ failed: true });
      setNote(t('wechatLayout.copyImageFailed', { n: String(n) }));
    }
  };

  const exportAll = async (uploads: readonly WechatUpload[]) => {
    if (bridge === undefined) return;
    try {
      const items: {
        picture: NonNullable<Awaited<ReturnType<WechatArticle['picture']>>>;
        fileName: string;
      }[] = [];
      for (const u of uploads) {
        const picture = await article.picture(u);
        if (picture !== null) items.push({ picture, fileName: u.fileName });
      }
      const done = await bridge.wechatExportImages(items);
      if (done !== null) setNote(t('wechatLayout.exported', { count: done.written }));
    } catch (err) {
      setNote(
        t('wechatLayout.exportFailed', {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  };

  const saveHtml = async () => {
    if (bridge === undefined) return;
    try {
      const out = await article.clipboard(false);
      const saved = await bridge.wechatSaveHtml(title, out.html);
      if (saved !== null) setNote(t('wechatLayout.savedHtml'));
    } catch (err) {
      setNote(
        t('wechatLayout.exportFailed', {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  };

  const long = rendered.chars > WECHAT_BODY_LIMIT;
  const copied = copy.phase === 'copied';
  const banners: ReactNode[] = [];
  if (!serviceUp) {
    banners.push(
      <div key="down" className="wx-banner wx-banner--bad" role="alert">
        <Icon name="offline" size={14} />
        <div>
          <b>{t('wechatLayout.serviceDown')}</b>
          <p>{t('wechatLayout.serviceDownNote')}</p>
        </div>
      </div>,
    );
  }
  if (copy.phase === 'failed') {
    banners.push(
      <div key="fail" className="wx-banner wx-banner--bad" role="alert">
        <Icon name="alert" size={14} />
        <div>
          <b>{t('wechatLayout.failTitle')}</b>
          <p>{copy.reason}</p>
          <div className="wx-banner__actions">
            <button type="button" className="btn btn--small" onClick={() => void run()}>
              {t('wechatLayout.retry')}
            </button>
            <button
              type="button"
              className="btn btn--small btn--ghost wx-link"
              onClick={() => void saveHtml()}
            >
              {t('wechatLayout.saveHtml')}
            </button>
          </div>
        </div>
      </div>,
    );
  }
  if (article.missing.length > 0) {
    banners.push(
      <div key="missing" className="wx-banner wx-banner--warn" role="status">
        <Icon name="fileMissing" size={14} />
        <div>
          <b>{t('wechatLayout.missingTitle', { count: article.missing.length })}</b>
          <p>{t('wechatLayout.missingNote', { path: article.missing[0] ?? '' })}</p>
        </div>
      </div>,
    );
  }
  if (long) {
    banners.push(
      <div key="long" className="wx-banner wx-banner--warn" role="status">
        <Icon name="info" size={14} />
        <div>
          <b>{t('wechatLayout.longTitle', { limit: formatNumber(WECHAT_BODY_LIMIT) })}</b>
          <p>{t('wechatLayout.longNote')}</p>
        </div>
      </div>,
    );
  }
  if (rendered.onlyImages && rows === null) {
    const n = rendered.uploads.length;
    banners.push(
      <div key="only" className="wx-banner wx-banner--info" role="status">
        <Icon name="image" size={14} />
        <div>
          <b>{t('wechatLayout.onlyImagesTitle', { count: n })}</b>
          <p>{t('wechatLayout.onlyImagesNote', { count: n })}</p>
          <div className="wx-banner__actions">
            <button
              type="button"
              className="btn btn--small"
              onClick={() => void exportAll(rendered.uploads)}
            >
              <Icon name="folder" size={13} />
              {t('wechatLayout.exportAll')}
            </button>
          </div>
        </div>
      </div>,
    );
  }

  const uploads = rows !== null && (
    <section
      className="wx-uploads"
      aria-label={t('wechatLayout.uploadsTitle', { count: rows.length })}
    >
      <div className="wx-uploads__head">
        <b>{t('wechatLayout.uploadsTitle', { count: rows.length })}</b>
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={() => void exportAll(rows.map((r) => r.upload))}
        >
          <Icon name="folder" size={13} />
          {t('wechatLayout.exportAll')}
        </button>
        <button
          type="button"
          className="btn btn--small btn--ghost btn--icon"
          aria-label={t('wechatLayout.closeUploads')}
          onClick={() => {
            setRows(null);
            setNote(null);
          }}
        >
          <Icon name="close" size={13} />
        </button>
      </div>
      <ul className="wx-uploads__list">
        {rows.map(({ upload, copied: done, failed }) => {
          const thumb = article.thumb(upload);
          return (
            <li key={upload.n} className="wx-uploads__row" data-upload={upload.n}>
              <span className="wx-uploads__thumb" aria-hidden="true">
                {thumb !== null && !upload.missing && <img src={thumb} alt="" />}
              </span>
              <span className="wx-uploads__name">
                <b>{t('wechatLayout.uploadsItem', { n: String(upload.n) })}</b> {upload.label}
              </span>
              {upload.missing ? (
                <span className="chip chip--warn">{t('wechatLayout.imageMissing')}</span>
              ) : (
                <button
                  type="button"
                  className={
                    done
                      ? 'btn btn--small wx-uploads__btn wx-uploads__btn--done'
                      : 'btn btn--small wx-uploads__btn'
                  }
                  aria-label={t('wechatLayout.copyImage', { n: String(upload.n) })}
                  data-failed={failed ? '' : undefined}
                  onClick={() => void copyOne(upload.n)}
                >
                  <Icon name={done ? 'check' : 'copy'} size={13} />
                  {done
                    ? t('wechatLayout.imageCopied')
                    : t('wechatLayout.copyImage', { n: String(upload.n) })}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="wx-uploads__note">{t('wechatLayout.uploadsNote')}</p>
      <label className="wx-uploads__exp">
        <input
          type="checkbox"
          checked={embed}
          onChange={(e) => {
            setEmbed(e.target.checked);
            setEmbedImages(e.target.checked);
          }}
        />
        {t('wechatLayout.experimentEmbed')}
      </label>
    </section>
  );
  const noteLine = note !== null && (
    <p className="wx-note" role="status">
      {note}
    </p>
  );
  const themeRow = (
    <>
      <span className="wx-row__label">{t('wechatLayout.row')}</span>
      <ThemeMenu article={article} />
      {external && <span className="chip wx-row__chip">{t('wechatLayout.external')}</span>}
      {long && (
        <span className="chip chip--warn wx-row__chip">
          {t('wechatLayout.charCount', { n: formatNumber(rendered.chars) })}
        </span>
      )}
    </>
  );

  if (slots !== undefined && isV2()) {
    // v2 發布 (V-06): 傳到草稿箱 leads in the mode bar (v1's button, states and all); the
    // others are in its 更多; what a delivery did shows above 發布檢查.
    const more = (
      <Menu>
        <MenuTrigger
          className="ui-btn ui-btn--secondary ui-btn--sm ui-btn--icon"
          aria-label={t('workV2.deliverMore')}
        >
          <Icon name="more" size={16} />
        </MenuTrigger>
        <MenuContent
          className="pop"
          aria-label={t('workV2.deliverMore')}
          side="bottom"
          align="end"
          sideOffset={4}
        >
          <MenuItem
            value="copy"
            label={t('wechatLayout.copy')}
            className="pop__item"
            disabled={!canCopy}
            onSelect={start}
          >
            <Icon name="copy" size={15} />
            {t('wechatLayout.copy')}
            <kbd className="pop__kbd">⇧⌘C</kbd>
          </MenuItem>
          <MenuItem
            value="images"
            label={t('workV2.deliverImages')}
            className="pop__item"
            disabled={rendered.uploads.length === 0}
            onSelect={() => {
              setRows(rendered.uploads.map((upload) => ({ upload, copied: false, failed: false })));
            }}
          >
            <Icon name="image" size={15} />
            {t('workV2.deliverImages')}
          </MenuItem>
          <MenuItem
            value="export"
            label={t('workV2.deliverExport')}
            className="pop__item"
            disabled={rendered.uploads.length === 0}
            onSelect={() => {
              void exportAll(rendered.uploads);
            }}
          >
            <Icon name="folder" size={15} />
            {t('workV2.deliverExport')}
          </MenuItem>
          {onBackToAdapt !== undefined && (
            <>
              <MenuSeparator className="pop__sep" />
              <MenuItem
                value="adapt"
                label={t('workV2.deliverBack')}
                className="pop__item"
                onSelect={onBackToAdapt}
              >
                <Icon name="chevronLeft" size={15} />
                {t('workV2.deliverBack')}
              </MenuItem>
            </>
          )}
        </MenuContent>
      </Menu>
    );
    return (
      <>
        {slots.theme !== null &&
          createPortal(
            <div className="wx-row wx-row--v2" role="group" aria-label={t('wechatLayout.row')}>
              {themeRow}
            </div>,
            slots.theme,
          )}
        {slots.actions !== null &&
          createPortal(
            <>
              {copied && (
                <span className="v2-deliver__done" role="status">
                  <Icon name="check" size={13} />
                  {t('wechatLayout.copied')}
                </span>
              )}
              {draftUi?.button ?? (
                <button
                  type="button"
                  className="ui-btn ui-btn--primary ui-btn--sm"
                  disabled={!canCopy}
                  aria-keyshortcuts="Meta+Shift+C"
                  onClick={start}
                >
                  <Icon name="copy" size={13} />
                  {t('wechatLayout.copy')}
                </button>
              )}
              {more}
            </>,
            slots.actions,
          )}
        {slots.status !== null &&
          createPortal(
            <section
              className="v2-wx-card wx-layout wx-layout--v2"
              ref={rowRef}
              aria-label={t('draft.sendToDraft')}
            >
              <header className="v2-wx-card__head">
                <span className="v2-wx-card__brand">
                  <PlatformIcon platform="wechat_mp" size={20} />
                  <span className="v2-wx-card__title">{t('draft.sendToDraft')}</span>
                </span>
                {more}
              </header>
              {/* QC-223: visual transfer pipeline with animated beam while sending to WeChat Drafts. */}
              <div
                className="v2-wx-pipe"
                data-state={draftUi?.sending ? 'sending' : draftUi?.done ? 'done' : 'idle'}
                aria-hidden="true"
              >
                <span className="v2-wx-pipe__node">
                  <Icon name="doc" size={15} />
                </span>
                <span className="v2-wx-pipe__track">
                  <span className="v2-wx-pipe__beam" />
                </span>
                <span className="v2-wx-pipe__node">
                  <Icon name="send" size={14} />
                </span>
                <span className="v2-wx-pipe__track v2-wx-pipe__track--2">
                  <span className="v2-wx-pipe__beam" />
                </span>
                <span className="v2-wx-pipe__node v2-wx-pipe__node--wx">
                  <PlatformIcon platform="wechat_mp" size={16} />
                </span>
              </div>
              <div className="v2-wx-card__acts">
                {draftUi?.button ?? (
                  <button
                    type="button"
                    className="ui-btn ui-btn--primary ui-btn--sm"
                    disabled={!canCopy}
                    aria-keyshortcuts="Meta+Shift+C"
                    onClick={start}
                  >
                    <Icon name="copy" size={13} />
                    {t('wechatLayout.copy')}
                  </button>
                )}
                {draftUi !== null && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--sm"
                    disabled={!canCopy}
                    aria-keyshortcuts="Meta+Shift+C"
                    onClick={start}
                  >
                    <Icon name={copied ? 'check' : 'copy'} size={13} />
                    {copied ? (
                      <span role="status">{t('wechatLayout.copied')}</span>
                    ) : (
                      t('wechatLayout.copy')
                    )}
                  </button>
                )}
              </div>
              <div className="v2-wx-card__body">
                {draftUi?.area}
                {rendered.empty && serviceUp && (
                  <p className="wx-empty">{t('wechatLayout.emptyBody')}</p>
                )}
                {banners}
                {uploads}
                {noteLine}
              </div>
              <footer className="v2-wx-card__foot">{t('wechatLayout.previewIsPaste')}</footer>
            </section>,
            slots.status,
          )}
        {draftUi?.dialogs}
        {introOpen && (
          <Dialog
            title={t('wechatLayout.introTitle')}
            onClose={() => {
              setIntroOpen(false);
            }}
            footer={
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setIntroOpen(false);
                  }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  data-autofocus
                  onClick={() => {
                    if (dontShow) setIntroSeen();
                    setIntroOpen(false);
                    void run();
                  }}
                >
                  {t('wechatLayout.introCopy')}
                </button>
              </>
            }
          >
            <ol className="wx-intro__steps">
              <li>{t('wechatLayout.introStep1')}</li>
              <li>{t('wechatLayout.introStep2')}</li>
              <li>{t('wechatLayout.introStep3')}</li>
            </ol>
            <p className="wx-intro__local">{t('wechatLayout.introLocal')}</p>
            <label className="wx-intro__again">
              <input
                type="checkbox"
                checked={dontShow}
                onChange={(e) => {
                  setDontShow(e.target.checked);
                }}
              />
              {t('wechatLayout.introDontShow')}
            </label>
          </Dialog>
        )}
      </>
    );
  }

  return (
    <div className="wx-layout" ref={rowRef}>
      <div className="wx-row" role="group" aria-label={t('wechatLayout.row')}>
        {themeRow}
        <span className="wx-row__gap" />
        <Popover
          open={introOpen}
          modal={false}
          onOpenChange={(next) => {
            if (next) start();
            else setIntroOpen(false);
          }}
        >
          <PopoverTrigger
            className={
              copied
                ? 'btn btn--small wx-copy wx-copy--done'
                : copyLeads
                  ? 'btn btn--small btn--primary wx-copy'
                  : 'btn btn--small btn--ghost wx-copy'
            }
            disabled={!canCopy}
            title={t('wechatLayout.copyShortcut')}
            aria-keyshortcuts="Meta+Shift+C"
          >
            <Icon name={copied ? 'check' : 'copy'} size={13} />
            {copied ? t('wechatLayout.copied') : t('wechatLayout.copy')}
          </PopoverTrigger>
          {introOpen && (
            <PopoverContent
              // Named by its own title, not by the button that opened it.
              ref={introName}
              className="pop wx-intro"
              aria-label={t('wechatLayout.introTitle')}
              side="bottom"
              align="end"
              sideOffset={6}
              initialFocus=".wx-intro__go"
            >
              <b className="wx-intro__title">{t('wechatLayout.introTitle')}</b>
              <ol className="wx-intro__steps">
                <li>{t('wechatLayout.introStep1')}</li>
                <li>{t('wechatLayout.introStep2')}</li>
                <li>{t('wechatLayout.introStep3')}</li>
              </ol>
              <p className="wx-intro__local">{t('wechatLayout.introLocal')}</p>
              <label className="wx-intro__again">
                <input
                  type="checkbox"
                  checked={dontShow}
                  onChange={(e) => {
                    setDontShow(e.target.checked);
                  }}
                />
                {t('wechatLayout.introDontShow')}
              </label>
              <div className="wx-intro__actions">
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => {
                    setIntroOpen(false);
                  }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn--small btn--primary wx-intro__go"
                  onClick={() => {
                    if (dontShow) setIntroSeen();
                    setIntroOpen(false);
                    void run();
                  }}
                >
                  {t('wechatLayout.introCopy')}
                </button>
              </div>
            </PopoverContent>
          )}
        </Popover>
        {draftUi?.button}
        <span className="visually-hidden" role="status" aria-live="polite">
          {copied ? t('wechatLayout.copied') : ''}
        </span>
      </div>
      {draftUi?.area}
      {draftUi?.dialogs}
      {rendered.empty && serviceUp && <p className="wx-empty">{t('wechatLayout.emptyBody')}</p>}
      {banners}
      {uploads}
      {noteLine}
    </div>
  );
}
