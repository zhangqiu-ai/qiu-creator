import type { Platform } from '@qiu-creator/contracts';
import { PLATFORM_UI } from '@qiu-creator/platform-preview';
import type { ReactNode } from 'react';
import { t } from '../i18n.js';
import { Icon } from '../Icon.js';
import type { PhoneActions, PhoneBlock, PhoneModel, Screen } from './phone-model.js';
import './phone.css';

/*
 * The simulated screens of each platform (QC-084, PT-20261123-001 v2): 刷到時
 * and 正文 (read-only, taps go back to 發布資料, which QC-138 moved out of the
 * phone). The stage draws the bezel, status bar and pager; each screen is one
 * page of it. Platform screens use fixed colours, never the App theme.
 */

// ---------------------------------------------------------------- pure helpers

/** Light or dark page for a platform's screen (抖音 is dark throughout; 視頻號 after publishing). */
export function screenTone(platform: Platform, screen: Screen): 'light' | 'dark' {
  if (platform === 'douyin') return 'dark';
  if (platform === 'wechat_channels' && screen !== 'publish') return 'dark';
  return 'light';
}

/** The status bar's background, matching the top of each screen. */
export function statusBarColor(platform: Platform, screen: Screen): string {
  if (screenTone(platform, screen) === 'dark') return screen === 'publish' ? '#111' : '#000';
  if (screen === 'feed' && platform === 'xiaohongshu') return '#F5F5F5';
  if (screen === 'feed' && platform === 'wechat_mp') return '#EDEDED';
  if (screen === 'publish' && platform === 'wechat_mp') return '#F7F7F7';
  return '#fff';
}

/** Code points in a string. */
function codePoints(text: string): string[] {
  return Array.from(text);
}

/** The first `max` code points on one line, with an ellipsis when there is more. */
export function excerpt(text: string, max: number): string {
  const flat = codePoints(text.replace(/\s+/g, ' ').trim());
  return flat.length > max ? `${flat.slice(0, max).join('')}…` : flat.join('');
}

/** `12/20`, or just `12` without a limit. */
export function countText(count: number, limit: number | null): string {
  return limit === null ? String(count) : `${count} / ${limit}`;
}

export function isOver(count: number, limit: number | null): boolean {
  return limit !== null && count > limit;
}

/** Where a block stands against the platform's cut. */
export type BlockCut =
  { kind: 'whole' } | { kind: 'cut' } | { kind: 'split'; before: string; after: string };

/**
 * Splits the body blocks at `cutAt` (code points into the body text). Text
 * blocks are placed by `at`; an image is cut when it comes after the cut.
 */
export function splitBlocks(blocks: readonly PhoneBlock[], cutAt: number | null): BlockCut[] {
  let past = false;
  return blocks.map((block): BlockCut => {
    if (cutAt === null) return { kind: 'whole' };
    if (block.kind === 'image' || block.at < 0) return past ? { kind: 'cut' } : { kind: 'whole' };
    const chars = codePoints(block.text);
    if (block.at >= cutAt) {
      past = true;
      return { kind: 'cut' };
    }
    if (block.at + chars.length <= cutAt) return { kind: 'whole' };
    past = true;
    const k = cutAt - block.at;
    return { kind: 'split', before: chars.slice(0, k).join(''), after: chars.slice(k).join('') };
  });
}

// ---------------------------------------------------------------- small parts

function Spacer() {
  return <div className="ph-sbspace" aria-hidden="true" />;
}

function Img({ src, className }: { src: string | null; className?: string }) {
  if (src === null)
    return (
      <span className={`ph-noimg ${className ?? ''}`}>
        <span>{t('phone.noCover')}</span>
      </span>
    );
  return <img className={`ph-img ${className ?? ''}`} src={src} alt="" draggable={false} />;
}

function Pencil() {
  return (
    <svg className="ph-pencil" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 20h4L19 9l-4-4L4 16Z" />
    </svg>
  );
}

/** 「正文跟隨左邊原稿 · 在原稿編輯」 on the body screen. */
function SourceHint({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="ph-srchint" onClick={onClick}>
      <Pencil />
      <span>{t('phone.bodyFollows')}</span>
      <span aria-hidden="true">·</span>
      <span className="ph-srchint__go">{t('phone.editInSource')}</span>
    </button>
  );
}

/** A tappable area on the read-only screens (title, cover): back to editing that field. */
function Tap({
  label,
  onTap,
  className,
  full,
  children,
}: {
  label: string;
  onTap: () => void;
  className?: string;
  /** The whole text, as the tip of a cut one (QC-162). */
  full?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`ph-tap ${className ?? ''}`}
      aria-label={label}
      title={full}
      onClick={onTap}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- screens

function rootClass(platform: Platform, screen: Screen): string {
  return `ph-scr ph-scr--${platform} ph-scr--${screen}${
    screenTone(platform, screen) === 'dark' ? ' ph-scr--dark' : ''
  }`;
}

/** 刷到時: how the post looks among others (read-only; title and cover go back to editing). */
export function FeedScreen({ model, actions }: { model: PhoneModel; actions: PhoneActions }) {
  const ui = PLATFORM_UI[model.platform];
  const goTitle = () => {
    actions.goEdit('title');
  };
  const goCover = () => {
    actions.goEdit('cover');
  };
  const cover = (ratio: number) => (
    <Tap label={t('phone.editCover')} onTap={goCover} className="ph-feedcover">
      <span className="ph-ratio" style={{ aspectRatio: String(ratio) }}>
        <Img src={model.cover.value} />
      </span>
    </Tap>
  );
  const titleTap = (className: string) => (
    <Tap
      label={t('phone.editTitle')}
      onTap={goTitle}
      className={className}
      full={model.title.value}
    >
      {/* The lines are cut on this span: the button's padding then never shows part of the next one (QC-162). */}
      <span className="ph-tap__text">{model.title.value}</span>
    </Tap>
  );
  const tabs = (
    <div className="ph-ftabs" aria-hidden="true">
      {ui.feedTabs.map((tab, i) => (
        <span key={tab} className={i === ui.feedActiveTab ? 'ph-ftabs__on' : ''}>
          {tab}
        </span>
      ))}
    </div>
  );

  let content: ReactNode;
  if (model.platform === 'xiaohongshu') {
    const other = (i: number) => {
      const card = ui.feedCards[i];
      if (card === undefined) return null;
      return (
        <div className="ph-fcard" aria-hidden="true">
          <span className="ph-fcard__ph" style={{ aspectRatio: String(card.ratio) }} />
          <div className="ph-fcard__t">
            <span className="ph-tap__text">{card.title}</span>
          </div>
          <div className="ph-fcard__u">
            <i />
            {ui.feedUser}
            <span>{card.likes}</span>
          </div>
        </div>
      );
    };
    content = (
      <>
        <Spacer />
        {tabs}
        <div className="ph-fgrid">
          <div className="ph-fcol">
            <div className="ph-fcard ph-mine">
              {cover(model.coverRatio)}
              {titleTap('ph-fcard__t')}
              <div className="ph-fcard__u">
                <i className="ph-avatar" />
                {model.author}
                <span>{ui.feedOwnLikes}</span>
              </div>
              <span className="ph-mtag">{t('phone.yourNote')}</span>
            </div>
            {other(0)}
          </div>
          <div className="ph-fcol">
            {other(1)}
            {other(2)}
          </div>
        </div>
      </>
    );
  } else if (model.platform === 'wechat_mp') {
    content = (
      <>
        <Spacer />
        <div className="ph-wxhead" aria-hidden="true">
          {ui.feedHeader}
        </div>
        <div className="ph-wxtime" aria-hidden="true">
          {ui.feedTime}
        </div>
        <div className="ph-wxpush ph-mine">
          <div className="ph-wxpush__acct">
            <i className="ph-avatar ph-avatar--wx" />
            {model.author}
          </div>
          {cover(model.coverRatio)}
          {titleTap('ph-wxpush__title')}
          <div className="ph-wxpush__more" aria-hidden="true">
            <span className="ph-bar" />
            <i />
          </div>
        </div>
        <div className="ph-wxother" aria-hidden="true">
          <i />
          {ui.feedOther}
        </div>
      </>
    );
  } else {
    const dy = model.platform === 'douyin';
    content = (
      <div className={`ph-full${dy ? ' ph-full--dy' : ' ph-full--ch'}`}>
        <div className="ph-full__cover">{cover(dy ? 3 / 4 : 6 / 7)}</div>
        {tabs}
        <div className="ph-full__side" aria-hidden="true">
          {dy ? <i className="ph-avatar ph-avatar--ring" /> : null}
          {ui.feedCounts.map((c) => (
            <span key={c.icon}>
              {c.icon}
              <br />
              {c.value}
            </span>
          ))}
        </div>
        <div className="ph-full__text">
          {dy ? (
            <b className="ph-full__who">@{model.author}</b>
          ) : (
            <div className="ph-full__who">
              <i className="ph-avatar" />
              <b>{model.author}</b>
            </div>
          )}
          {titleTap(dy ? 'ph-full__title' : 'ph-full__title ph-full__title--strong')}
          {dy ? (
            <div className="ph-full__tags">
              {model.tags.value
                .slice(0, 2)
                .map((tag) => `#${tag}`)
                .join(' ')}{' '}
              … {ui.feedMore}
            </div>
          ) : (
            <div className="ph-full__desc">{excerpt(model.body.text, 60)}</div>
          )}
        </div>
        {dy ? (
          <div className="ph-full__nav" aria-hidden="true">
            {ui.feedNav.map((item, i) => (
              <span
                key={item}
                className={i === 0 ? 'ph-full__nav-on' : item === '＋' ? 'ph-full__nav-plus' : ''}
              >
                {item}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className={rootClass(model.platform, 'feed')} data-screen="feed">
      {content}
    </div>
  );
}

/** The body as the platform shows it, with the follow highlight and the cut. */
function BodyBlocks({ model, actions }: { model: PhoneModel; actions: PhoneActions }) {
  const { body } = model;
  const rich = model.platform === 'wechat_mp';
  const cuts = splitBlocks(body.blocks, body.cutAt);
  let lineDrawn = false;

  const cutLine = () => {
    if (body.limit === null || body.cutAt === null) return null;
    lineDrawn = true;
    const limit = body.limit;
    return (
      <div className="ph-cutwrap">
        <div className="ph-cutline pv-cutline">
          {t('phone.cutLine', { limit, count: Math.max(0, body.length - body.cutAt) })}
        </div>
        <div className="ph-cutacts">
          <button type="button" className="ph-ai" onClick={actions.markCut}>
            {t('phone.markCut', { limit })}
          </button>
          <button type="button" className="ph-ai" onClick={actions.shorten}>
            <Icon name="spark" size={12} />
            {t('phone.shorten')}
          </button>
        </div>
      </div>
    );
  };

  const out: ReactNode[] = [];
  body.blocks.forEach((block, i) => {
    const cut = cuts[i] ?? { kind: 'whole' };
    if (block.kind === 'image' && !rich) return;
    const current = model.current === i ? ' curp' : '';
    if (cut.kind === 'cut' && !lineDrawn) out.push(<div key="cutline">{cutLine()}</div>);
    const faded = cut.kind === 'cut' ? ' ph-cut' : '';
    if (cut.kind === 'split') {
      out.push(
        <div key={i} data-block={i} className={`ph-blk${current}`}>
          <p>{cut.before}</p>
          {cutLine()}
          <p className="ph-cut">{cut.after}</p>
        </div>,
      );
      return;
    }
    if (block.kind === 'image') {
      out.push(
        <div key={i} data-block={i} className={`ph-blk ph-blk--img${current}${faded}`}>
          <img src={block.src ?? ''} alt="" draggable={false} />
        </div>,
      );
    } else if (rich && block.kind === 'heading') {
      out.push(
        <h3 key={i} data-block={i} className={`ph-blk ph-h${current}${faded}`}>
          {block.text}
        </h3>,
      );
    } else {
      const item = rich && block.kind === 'item' ? ' ph-item' : '';
      out.push(
        <p key={i} data-block={i} className={`ph-blk${item}${current}${faded}`}>
          {block.text}
        </p>,
      );
    }
  });
  return <div className="ph-bodyro">{out}</div>;
}

/** 正文: what a reader sees after tapping in (read-only; follows the source). */
export function BodyScreen({ model, actions }: { model: PhoneModel; actions: PhoneActions }) {
  const ui = PLATFORM_UI[model.platform];
  const goTitle = () => {
    actions.goEdit('title');
  };
  const hint = model.ownText ? null : (
    <SourceHint
      onClick={() => {
        const at = model.current === null ? undefined : model.body.blocks[model.current];
        actions.editSource(at?.sourceStart ?? model.body.blocks[0]?.sourceStart ?? 0);
      }}
    />
  );
  const tagLine =
    model.tags.value.length === 0 ? null : (
      <Tap
        label={t('phone.editTags')}
        onTap={() => {
          actions.goEdit('tags');
        }}
        className="ph-tagline"
      >
        {model.tags.value.map((tag) => `#${tag}`).join(' ')}
      </Tap>
    );

  let content: ReactNode;
  if (model.platform === 'xiaohongshu') {
    const n = model.images.value.length;
    content = (
      <>
        <div className="ph-dhead">
          <span className="ph-dhead__back" aria-hidden="true">
            ‹
          </span>
          <i className="ph-avatar ph-avatar--lg" />
          <b>{model.author}</b>
          <span className="ph-dhead__follow" aria-hidden="true">
            {ui.followButton}
          </span>
        </div>
        <Tap
          label={t('phone.editCover')}
          onTap={() => {
            actions.goEdit('cover');
          }}
          className="ph-dcover"
        >
          <span className="ph-ratio" style={{ aspectRatio: String(model.coverRatio) }}>
            <Img src={model.cover.value} />
          </span>
          {n > 0 ? <span className="ph-dcover__n">1/{n}</span> : null}
        </Tap>
        <div className="ph-dpad">
          <Tap label={t('phone.editTitle')} onTap={goTitle} className="ph-dtitle">
            {model.title.value}
          </Tap>
          {hint}
          <BodyBlocks model={model} actions={actions} />
          {tagLine}
          <div className="ph-date">{model.dateLabel}</div>
        </div>
      </>
    );
  } else if (model.platform === 'wechat_mp') {
    content = (
      <div className="ph-dpad ph-dpad--wx">
        <Tap label={t('phone.editTitle')} onTap={goTitle} className="ph-dtitle ph-dtitle--wx">
          {model.title.value}
        </Tap>
        <div className="ph-wxby">
          {model.author} <span>· {model.dateLabel}</span>
        </div>
        {hint}
        {model.wechatHtml === undefined ? (
          <BodyBlocks model={model} actions={actions} />
        ) : model.wechatHtml === '' ? (
          <p className="ph-wxempty">{t('wechatLayout.emptyPhone')}</p>
        ) : (
          // The converter's output (QC-136): every text escaped, URLs checked, raw HTML
          // dropped; shown as is because it is exactly what pastes into the editor.
          <div className="ph-wxart" dangerouslySetInnerHTML={{ __html: model.wechatHtml }} />
        )}
      </div>
    );
  } else {
    content = (
      <div className="ph-dpad ph-dpad--dark">
        <div className="ph-dwho">
          <i className="ph-avatar ph-avatar--lg" />
          <b>@{model.author}</b>
        </div>
        <Tap label={t('phone.editTitle')} onTap={goTitle} className="ph-dtitle ph-dtitle--sm">
          {model.title.value}
        </Tap>
        {hint}
        <BodyBlocks model={model} actions={actions} />
        {tagLine}
        <div className="ph-date">{model.dateLabel}</div>
      </div>
    );
  }

  return (
    <div className={rootClass(model.platform, 'body')} data-screen="body">
      <Spacer />
      {content}
    </div>
  );
}
