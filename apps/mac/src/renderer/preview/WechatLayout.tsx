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
  MenuGroup,
  MenuGroupLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@ui-sdk/react/menu';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatNumber, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import type { WechatArticle } from './wechat-article.js';
import { ownName } from '../ui-sdk-fixes.js';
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
  const ref = useRef<HTMLDivElement>(null);
  // Opens on the theme in use.
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, [open]);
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
          ref={ref}
          className="wx-tmenu"
          aria-label={t('wechatLayout.theme')}
          side="bottom"
          align="start"
          sideOffset={6}
        >
          <MenuRadioGroup
            value={article.theme}
            onValueChange={(value) => {
              const next = WECHAT_THEME_ORDER.find((id) => id === value);
              if (next !== undefined) article.setTheme(next);
              setOpen(false);
            }}
          >
            {GROUPS.map(({ group, label }) => (
              <MenuGroup key={group} className="wx-tmenu__group">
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
              </MenuGroup>
            ))}
          </MenuRadioGroup>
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
}

export function WechatLayout({ article, title, external, serviceUp, draft }: WechatLayoutProps) {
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

  const draftUi = useDraftSend(draft, { article, title, startCopy: start });
  const copyLeads = draftUi === null || draftUi.primary === 'copy';

  // ⌘⇧C while the preview has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.isComposing) return;
      if (e.code !== 'KeyC') return;
      const panel = rowRef.current?.closest('#preview-panel');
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

  return (
    <div className="wx-layout" ref={rowRef}>
      <div className="wx-row" role="group" aria-label={t('wechatLayout.row')}>
        <span className="wx-row__label">{t('wechatLayout.row')}</span>
        <ThemeMenu article={article} />
        {external && <span className="chip wx-row__chip">{t('wechatLayout.external')}</span>}
        {long && (
          <span className="chip chip--warn wx-row__chip">
            {t('wechatLayout.charCount', { n: formatNumber(rendered.chars) })}
          </span>
        )}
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
      {rows !== null && (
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
      )}
      {note !== null && (
        <p className="wx-note" role="status">
          {note}
        </p>
      )}
    </div>
  );
}
