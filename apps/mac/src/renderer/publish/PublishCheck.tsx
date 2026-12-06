import type { PublishCheckItem, PublishChecklist, Platform } from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { PLATFORM_NAME_KEY } from '@qiu-creator/platform-preview';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import type { ReactNode } from 'react';
import { t } from '../i18n.js';
import { Icon, type IconName } from '../Icon.js';
import { Animated } from '../motion.js';
import type { ExtractSession } from './extract-session.js';
import { fieldName, useStore } from './PublishData.js';

/*
 * 發布檢查 (QC-161 M5, PT-20261130-003 V-06): what the chosen platform would
 * publish, one row per item (`publishChecklist`, the same rules as the
 * service's GET …/checklist). A row that is not fine says why and offers
 * 去修改 (to 適配, the field focused); a 摘要 past 草稿箱's 120 blocks only
 * that delivery and offers AI 縮短 beside it. Then the counts and what this
 * platform can deliver.
 */

export const CHECK_LEVEL_ICON: Record<PublishCheckItem['level'], IconName> = {
  ok: 'checkCircle',
  suggestion: 'alertCircle',
  unverified: 'info',
  blocking: 'xCircle',
};

export function checkItemName(item: PublishCheckItem, platform: Platform): string {
  switch (item.id) {
    case 'title':
    case 'summary':
    case 'cover':
    case 'tags':
      return fieldName(item.id, platform);
    case 'body':
      return t('workV2.checkBody');
    case 'images':
      return t('workV2.checkImages');
    case 'account':
      return t('workV2.checkAccount');
  }
}

export function checkDetail(item: PublishCheckItem): string {
  const over = (item.actual ?? 0) - (item.limit ?? 0);
  switch (item.code) {
    case 'filled':
      return item.actual === null
        ? t('workV2.checkFilled')
        : item.id === 'tags'
          ? t('workV2.checkTags', { count: item.actual })
          : t('workV2.checkChars', { count: item.actual });
    case 'missing':
      return item.level === 'blocking' ? t('workV2.checkMissingBlocks') : t('workV2.checkMissing');
    case 'too_long':
      return item.level === 'blocking'
        ? t('workV2.checkOverBlocks', { count: over, limit: item.limit ?? 0 })
        : item.level === 'unverified'
          ? t('workV2.checkOverUnverified', { count: over })
          : t('workV2.checkOverSuggest', { count: over });
    case 'too_many':
      return item.level === 'unverified'
        ? t('workV2.checkManyUnverified', { count: item.actual ?? 0, limit: item.limit ?? 0 })
        : t('workV2.checkMany', { count: item.actual ?? 0, limit: item.limit ?? 0 });
    case 'cover_not_image':
      return t('workV2.checkCoverFrame');
    case 'no_account':
      return t('workV2.checkNoAccount');
    case 'account_ready':
      return t('workV2.checkAccountReady', { name: item.name ?? '' });
  }
}

export function PublishCheck({
  platform,
  check,
  extract,
  offline,
  onGoFix,
  onShorten,
}: {
  platform: Platform;
  check: PublishChecklist;
  extract: ExtractSession;
  offline: boolean;
  onGoFix: (item: PublishCheckItem) => void;
  onShorten: (limit: number) => void;
}) {
  const run = useStore(extract);
  // AI 縮短 cannot start while offline, without an AI, or while one is writing.
  const shortening = offline || run.block !== null || run.phase === 'running';
  const { counts } = check;
  const draft = check.actions.length > 0;
  const platformName = t(PLATFORM_NAME_KEY[platform]);
  return (
    <section className="pcheck" aria-label={t('workV2.checkTitle')} tabIndex={-1}>
      <header className="pcheck__head">
        <h2 className="pcheck__title">{t('workV2.checkTitle')}</h2>
        <span className="pcheck__platform">
          <PlatformIcon platform={platform} size={14} />
          {platformName}
        </span>
      </header>
      <ul className="pcheck__list">
        {check.items.map((item) => {
          const name = checkItemName(item, platform);
          const fix = item.level !== 'ok' && item.id !== 'account';
          const shorten =
            item.id === 'summary' && item.level === 'blocking' && item.code === 'too_long';
          return (
            <li key={item.id} className="pcheck__row" data-level={item.level} data-item={item.id}>
              {/* QC-182 H1: a changed level or text is a new element and comes in where it was. */}
              <Icon key={item.level} name={CHECK_LEVEL_ICON[item.level]} size={15} />
              <span className="pcheck__name">{name}</span>
              <span key={`${item.level}-${item.code}`} className="pcheck__detail">
                {checkDetail(item)}
              </span>
              <span className="pcheck__acts">
                {shorten && item.limit !== null && (
                  <button
                    type="button"
                    className="link-btn pd-ai-link"
                    disabled={shortening}
                    onClick={() => {
                      onShorten(item.limit ?? 0);
                    }}
                  >
                    <Icon name="shortenText" size={12} />
                    {t('workV2.aiShorten')}
                  </button>
                )}
                {fix && (
                  <button
                    type="button"
                    className="link-btn pcheck__fix"
                    aria-label={t('workV2.checkFixNamed', { field: name })}
                    onClick={() => {
                      onGoFix(item);
                    }}
                  >
                    {t('workV2.checkFix')}
                    <Icon name="chevronRight" size={12} />
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="pcheck__counts" role="status">
        {t('workV2.checkCounts', { suggestion: counts.suggestion, blocking: counts.blocking })}
        {counts.unverified > 0 && ` · ${t('workV2.checkUnverified', { count: counts.unverified })}`}
        {' · '}
        {counts.blocking > 0 ? t('workV2.checkBlocksDraft') : t('workV2.checkSuggestNote')}
      </p>
      <section className="pcheck__deliver" aria-label={t('workV2.checkDeliverTitle')}>
        <h3>{t('workV2.checkDeliverTitle')}</h3>
        {draft ? (
          <ul>
            <li>{t('workV2.checkDeliverDraft')}</li>
            <li>{t('workV2.checkDeliverMore')}</li>
            <li>{t('workV2.checkDeliverOnly')}</li>
          </ul>
        ) : (
          <p>{t('workV2.checkPreviewOnly')}</p>
        )}
      </section>
    </section>
  );
}

/**
 * 發布's check chip (QC-215): 「N 項建議 · N 項阻塞」 in the preview's toolbar. It opens the check
 * (and the delivery's notes) in a popover; the mode bar's 「N 項阻塞」 opens the same one.
 */
export function CheckChip({
  check,
  open,
  onOpenChange,
  children,
}: {
  check: PublishChecklist;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const { counts } = check;
  const tone = counts.blocking > 0 ? 'block' : counts.suggestion > 0 ? 'sug' : 'ok';
  return (
    <Popover open={open} modal={false} onOpenChange={onOpenChange}>
      <PopoverTrigger
        className="ui-btn ui-btn--secondary ui-btn--sm v2-checkchip"
        data-tone={tone}
        aria-label={t('workV2.checkOpen')}
        title={t('workV2.checkOpen')}
      >
        <span className="v2-checkchip__dot" aria-hidden="true" />
        {t('workV2.checkCounts', { suggestion: counts.suggestion, blocking: counts.blocking })}
      </PopoverTrigger>
      {open && (
        <PopoverContent
          side="bottom"
          align="end"
          sideOffset={6}
          initialFocus="none"
          finalFocus="trigger"
          aria-label={t('workV2.checkTitle')}
          render={
            <Animated
              preset={{ kind: 'popover', origin: 'top right' }}
              className="qpop v2-checkpop"
            />
          }
        >
          {children}
        </PopoverContent>
      )}
    </Popover>
  );
}
