import {
  charCount,
  PLATFORM_LIMITS,
  type Platform,
  type VariantCover,
  type VideoUnderstandingResult,
} from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { useEffect, useMemo, useState } from 'react';
import type { FrameGrabber } from '../frames.js';
import { t } from '../i18n.js';
import { Icon } from '../Icon.js';
import { timeLabel, VIDEO_PLATFORMS } from '../video-work.js';
import { fieldName, platformName } from './PublishData.js';
import type { AdaptAi } from '../work-v2.js';
import { suggestionFits } from './publish-model.js';

/** What a suggestion writes into the platform 適配 shows. */
export type PlatformSuggestion = { title: string } | { summary: string } | { cover: VariantCover };

/** Small pictures of a video at `times`, as they are grabbed; a frame that fails stays absent. */
function useFrameThumbs(
  grabber: FrameGrabber | null,
  times: readonly number[],
): Readonly<Record<number, string>> {
  const [urls, setUrls] = useState<Readonly<Record<number, string>>>({});
  useEffect(() => {
    setUrls({});
    if (grabber === null) return;
    const run = { live: true };
    for (const at of times) {
      grabber
        .thumbnail(at)
        .then((url) => {
          if (run.live) setUrls((u) => ({ ...u, [at]: url }));
        })
        .catch(() => undefined);
    }
    return () => {
      run.live = false;
    };
  }, [grabber, times]);
  return urls;
}

const unique = (list: readonly string[]): string[] => [
  ...new Set(list.map((x) => x.trim()).filter((x) => x !== '')),
];

/** 「21/30 21/16」: a suggestion's length against each platform's limit, amber where it is over. */
function Counts({ text, field }: { text: string; field: 'title' | 'summary' }) {
  return (
    <span className="vs-counts">
      {suggestionFits(text, field, VIDEO_PLATFORMS).map(({ platform, count, limit, over }) => {
        const name = platformName(platform);
        const says =
          over > 0
            ? t('workV2.overPlatform', { platform: name, count: over })
            : t('workV2.fitsPlatform', { platform: name });
        return (
          <span
            key={platform}
            className={over > 0 ? 'vs-count vs-count--over num' : 'vs-count num'}
            title={says}
          >
            <PlatformIcon platform={platform} size={13} />
            {limit === null ? String(count) : `${String(count)}/${String(limit)}`}
            <span className="visually-hidden">{says}</span>
          </span>
        );
      })}
    </span>
  );
}

/**
 * 適配's AI panel of a video work (QC-268, PT-20261216-001): the understanding's suggestions
 * fitted to the platform in front. 創作 keeps its own list (VideoWorkEditor's Results).
 */
export function VideoSuggestions({
  result,
  platform,
  readOnly,
  grabber,
  ai,
  onUse,
  onWorkTitle,
  onSeek,
  onReanalyze,
}: {
  result: VideoUnderstandingResult;
  platform: Platform;
  readOnly: boolean;
  grabber: FrameGrabber | null;
  /** 適配's AI: what its fields hold, shortening into them, and taking back. */
  ai: AdaptAi | null;
  onUse: (change: PlatformSuggestion) => void;
  /** A title for the work itself, which every platform that follows it shows. */
  onWorkTitle: (text: string) => void;
  onSeek: (at: number) => void;
  onReanalyze: () => void;
}) {
  const titles = unique(result.title_suggestions);
  const descriptions = unique(result.description_suggestions);
  const times = useMemo(
    () =>
      result.cover_suggestions
        .filter((c) => c.within_duration !== false)
        .map((c) => c.time_seconds),
    [result],
  );
  const thumbs = useFrameThumbs(grabber, times);
  const useOn = t('workV2.useOnPlatform', { platform: platformName(platform) });
  const now = ai !== null && ai.platform === platform ? ai : null;
  const limitOf = (field: 'title' | 'summary') =>
    field === 'title'
      ? PLATFORM_LIMITS[platform].titleMaxChars
      : PLATFORM_LIMITS[platform].summaryMaxChars;
  const texts = (field: 'title' | 'summary', list: readonly string[]) =>
    list.map((text) => {
      const used = now !== null && now[field].ai && now[field].text.trim() === text;
      const limit = limitOf(field);
      const over = limit !== null && charCount(text) > limit ? limit : null;
      const use = () => {
        onUse(field === 'title' ? { title: text } : { summary: text });
      };
      const shorten = over === null ? '' : t('fill.shortenUse', { count: over });
      return (
        <div key={text} className="vs-sugg">
          <p>{text}</p>
          <div className="vs-sugg__foot">
            <Counts text={text} field={field} />
            {used ? (
              <span className="vs-used">
                <Icon name="check" size={12} />
                {t('fill.used')}
                <button
                  type="button"
                  className="link-btn pd-gap"
                  disabled={now.busy}
                  onClick={() => {
                    now.undo(field);
                  }}
                >
                  {t('publish.undo')}
                </button>
              </span>
            ) : over !== null && now !== null ? (
              // Too long here: AI shortens this very text into the field.
              <button
                type="button"
                className="btn btn--small"
                disabled={readOnly || now.off}
                onClick={(e) => {
                  now.shorten(field, text, e.currentTarget, shorten);
                }}
              >
                <Icon name="spark" size={12} />
                {shorten}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--small"
                disabled={readOnly || now?.busy === true}
                onClick={use}
              >
                {useOn}
              </button>
            )}
            {(field === 'title' || over !== null) && (
              <Menu>
                <MenuTrigger
                  className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
                  aria-label={t('fill.moreUses')}
                  disabled={readOnly || now?.busy === true}
                >
                  <Icon name="more" size={15} />
                </MenuTrigger>
                <MenuContent
                  className="pop ui-menu"
                  aria-label={t('fill.moreUses')}
                  side="bottom"
                  align="end"
                  sideOffset={4}
                >
                  {over !== null && (
                    <MenuItem
                      value="as-is"
                      label={t('fill.useAsIs', { platform: platformName(platform) })}
                      className="pop__item ui-menu__item"
                      onSelect={use}
                    >
                      {t('fill.useAsIs', { platform: platformName(platform) })}
                    </MenuItem>
                  )}
                  {field === 'title' && (
                    <MenuItem
                      value="work"
                      label={t('fill.useAsWorkTitle')}
                      className="pop__item ui-menu__item"
                      onSelect={() => {
                        onWorkTitle(text);
                      }}
                    >
                      {t('fill.useAsWorkTitle')}
                    </MenuItem>
                  )}
                </MenuContent>
              </Menu>
            )}
          </div>
        </div>
      );
    });
  return (
    <div className="vs">
      <section>
        <h3>{t('videoWork.summary')}</h3>
        <p>{result.summary}</p>
      </section>
      {titles.length > 0 && (
        <section data-sugg="title">
          <h3>{t('workV2.suggTitles')}</h3>
          {texts('title', titles)}
        </section>
      )}
      {descriptions.length > 0 && PLATFORM_LIMITS[platform].summaryMaxChars !== null && (
        <section data-sugg="summary">
          <h3>{fieldName('summary', platform)}</h3>
          {texts('summary', descriptions)}
        </section>
      )}
      {result.cover_suggestions.length > 0 && (
        <section data-sugg="cover">
          <h3>{t('publish.cover')}</h3>
          {result.cover_suggestions.map((c) => {
            const time = timeLabel(c.time_seconds);
            const beyond = c.within_duration === false;
            const url = thumbs[c.time_seconds];
            return (
              <div key={c.time_seconds} className="vs-frame">
                {url === undefined ? (
                  <span className="vs-frame__none" aria-hidden="true">
                    <Icon name="video" size={16} />
                  </span>
                ) : (
                  <img src={url} alt={t('workV2.frameOf', { time })} draggable={false} />
                )}
                <div>
                  <b className="num">{time}</b>
                  <p>{c.description || c.label}</p>
                  {beyond && <span className="vs-count--over">{t('videoWork.beyondEnd')}</span>}
                  {now !== null &&
                  now.frame !== null &&
                  Math.abs(now.frame - c.time_seconds) < 0.05 ? (
                    <span className="vs-used">
                      <Icon name="check" size={12} />
                      {t('fill.currentCover')}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--small"
                      disabled={readOnly || beyond}
                      onClick={() => {
                        onUse({ cover: { time_seconds: c.time_seconds } });
                      }}
                    >
                      {t('workV2.useFrame')}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}
      {result.key_moments.length > 0 && (
        <section>
          <h3>{t('videoWork.keyMoments')}</h3>
          <ul className="vs-moments">
            {[...result.key_moments]
              .sort((a, b) => a.time_seconds - b.time_seconds)
              .map((m) => (
                <li key={`${String(m.time_seconds)}-${m.label}`}>
                  <button
                    type="button"
                    className="link-btn num"
                    disabled={m.within_duration === false}
                    onClick={() => {
                      onSeek(m.time_seconds);
                    }}
                  >
                    {timeLabel(m.time_seconds)}
                  </button>
                  <div>
                    <b>{m.label}</b>
                    <span>{m.description}</span>
                  </div>
                </li>
              ))}
          </ul>
        </section>
      )}
      <p className="vs-note">
        {t('videoWork.disclaimer')}{' '}
        <button type="button" className="link-btn" onClick={onReanalyze}>
          {t('videoWork.reanalyze')}
        </button>
      </p>
    </div>
  );
}
