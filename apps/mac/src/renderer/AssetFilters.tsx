import type { CreatorHubClient } from '@qiu-creator/api-client';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import type { AssetFacets, AssetSearchIndexStatus } from '@qiu-creator/contracts';
import { PLATFORM_SHORT_KEY, PLATFORMS } from '@qiu-creator/platform-preview';
import type { MessageKey } from '@qiu-creator/i18n';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  aiFilterOf,
  aiValue,
  NO_FILTERS,
  type AiFilter,
  type HasFilters,
  type SearchFilters,
  type TimeBasis,
  type TimeRange,
} from './asset-search.js';
import { useRefreshOn } from './events.js';
import { formatDateTime, formatNumber, t } from './i18n.js';
import { requestSettings } from './navigation.js';
import { Icon } from './Icon.js';
import { ownName } from './ui-sdk-fixes.js';

/**
 * 素材庫's second row (QC-142, PT-20261129-005): beside the kind segments,
 * three filter chips — AI 生成, 時間 (by import or by EXIF capture time) and
 * 更多篩選 (被作品引用; 未引用 is the scope segment above) — each a menu that
 * keeps its value on the chip, blue while on, with × to clear; and, at the
 * right, how far the search index is, with its details in a popover.
 */

const TIMES: readonly { value: TimeRange; label: MessageKey }[] = [
  { value: 'any', label: 'assets.timeAny' },
  { value: 'today', label: 'assets.timeToday' },
  { value: '7d', label: 'assets.time7d' },
  { value: '30d', label: 'assets.time30d' },
  { value: 'year', label: 'assets.timeYear' },
];
const BASES: readonly { value: TimeBasis; label: MessageKey }[] = [
  { value: 'created', label: 'assets.timeByImport' },
  { value: 'taken', label: 'assets.timeByTaken' },
];

const HAS: readonly {
  key: keyof HasFilters;
  label: MessageKey;
  facet: 'has_ocr' | 'has_note' | 'has_tags';
}[] = [
  { key: 'ocr', label: 'assets.hasOcr', facet: 'has_ocr' },
  { key: 'note', label: 'assets.hasNote', facet: 'has_note' },
  { key: 'tags', label: 'assets.hasTags', facet: 'has_tags' },
];

function purposeLabel(purpose: 'image' | 'cover'): string {
  return purpose === 'cover' ? t('assets.aiPurposeCover') : t('assets.aiPurposeImage');
}

/** What the AI 生成 chip says while on. */
function aiLabel(f: AiFilter): string | null {
  switch (f.kind) {
    case 'any':
      return null;
    case 'all':
      return t('assets.aiAll');
    case 'model':
      return f.value;
    case 'purpose':
      return purposeLabel(f.value);
    case 'platform':
      return t(PLATFORM_SHORT_KEY[f.value]);
  }
}

/** What the 更多篩選 chip says while on: its options, joined. */
function moreLabel(f: SearchFilters): string | null {
  const on = [
    ...HAS.filter((h) => f.has[h.key]).map((h) => t(h.label)),
    ...(f.referenced === 'true' ? [t('assets.referencedOnly')] : []),
  ];
  return on.length === 0 ? null : on.join(t('assets.listSep'));
}

/** A radio option with the dot, and its count when known. */
function Opt({
  value,
  label,
  count,
  icon,
}: {
  value: string;
  label: string;
  icon?: ReactNode;
  count?: number | undefined;
}) {
  return (
    <MenuRadioItem value={value} label={label} className="fmenu__opt">
      <span className="fmenu__radio" aria-hidden="true" />
      <span className="fmenu__label pi-name">
        {icon}
        {label}
      </span>
      {count !== undefined && <span className="fmenu__n num">{formatNumber(count)}</span>}
    </MenuRadioItem>
  );
}

/** One chip: a menu trigger with its value, and × while on. */
function Chip({
  label,
  value,
  on,
  icon,
  onClear,
  children,
}: {
  label: string;
  value: string | null;
  on: boolean;
  icon?: ReactNode;
  onClear: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  return (
    <span className={on ? 'asf-chip asf-chip--on' : 'asf-chip'}>
      {/* Keys, focus and dismissal are UI SDK's Menu (QC-124). */}
      <Menu open={open} modal={false} onOpenChange={setOpen}>
        <MenuTrigger
          className="asf-chip__btn"
          aria-label={value === null ? label : `${label}：${value}`}
        >
          {icon}
          {value === null ? label : `${label} · ${value}`}
          {!on && <Icon name="chevronDown" size={12} />}
        </MenuTrigger>
        {open && (
          <MenuContent
            className="pop fmenu__pop"
            aria-label={label}
            side="bottom"
            align="start"
            sideOffset={6}
          >
            {children(close)}
          </MenuContent>
        )}
      </Menu>
      {on && (
        <button
          type="button"
          className="asf-chip__x"
          aria-label={t('assets.clearFilter', { name: label })}
          onClick={onClear}
        >
          <Icon name="close" size={11} />
        </button>
      )}
    </span>
  );
}

export function AssetFilterChips({
  filters,
  facets,
  disabled,
  onChange,
  onUnreferenced,
}: {
  filters: SearchFilters;
  /** The counts beside each option (for the current search and other filters); null until read. */
  facets: AssetFacets | null;
  disabled: boolean;
  onChange: (next: SearchFilters) => void;
  /** 更多篩選 › 未引用 is the scope segment 未引用. */
  onUnreferenced: () => void;
}) {
  const set = (patch: Partial<SearchFilters>) => {
    onChange({ ...filters, ...patch });
  };
  /**
   * One choice across 生成模型, 用途 and 平台: each section is a radio group of its own
   * (its label names it), all on the same value.
   */
  const aiRadio = (close: () => void) => ({
    value: aiValue(filters.ai),
    onValueChange: (value: string) => {
      set({ ai: aiFilterOf(value, PLATFORMS) });
      close();
    },
  });
  const timeLabel = TIMES.find((x) => x.value === filters.time)?.label ?? 'assets.timeAny';
  return (
    <div className="asf" role="group" aria-label={t('assets.filters')} aria-disabled={disabled}>
      <Chip
        label={t('assets.aiGenerated')}
        value={aiLabel(filters.ai)}
        on={filters.ai.kind !== 'any'}
        icon={
          filters.ai.kind === 'platform' ? (
            <PlatformIcon platform={filters.ai.value} size={13} />
          ) : (
            <Icon name="spark" size={13} />
          )
        }
        onClear={() => {
          set({ ai: NO_FILTERS.ai });
        }}
      >
        {(close) => (
          <>
            <MenuRadioGroup {...aiRadio(close)}>
              <Opt value="any" label={t('assets.aiAny')} />
              <Opt value="all" label={t('assets.aiAll')} count={facets?.ai_generated} />
            </MenuRadioGroup>
            {(facets?.ai_model.length ?? 0) > 0 && (
              <MenuRadioGroup {...aiRadio(close)}>
                <MenuGroupLabel className="fmenu__head">{t('assets.aiModel')}</MenuGroupLabel>
                {facets?.ai_model.map((f) => (
                  <Opt key={f.value} value={`model:${f.value}`} label={f.value} count={f.count} />
                ))}
              </MenuRadioGroup>
            )}
            {(facets?.ai_purpose.length ?? 0) > 0 && (
              <MenuRadioGroup {...aiRadio(close)}>
                <MenuGroupLabel className="fmenu__head">{t('assets.aiPurpose')}</MenuGroupLabel>
                {facets?.ai_purpose.map((f) => (
                  <Opt
                    key={f.value}
                    value={`purpose:${f.value}`}
                    label={purposeLabel(f.value)}
                    count={f.count}
                  />
                ))}
              </MenuRadioGroup>
            )}
            {(facets?.ai_platform.length ?? 0) > 0 && (
              <MenuRadioGroup {...aiRadio(close)}>
                <MenuGroupLabel className="fmenu__head">{t('assets.aiPlatform')}</MenuGroupLabel>
                {facets?.ai_platform.map((f) => (
                  <Opt
                    key={f.value}
                    value={`platform:${f.value}`}
                    label={t(PLATFORM_SHORT_KEY[f.value])}
                    icon={<PlatformIcon platform={f.value} size={14} />}
                    count={f.count}
                  />
                ))}
              </MenuRadioGroup>
            )}
          </>
        )}
      </Chip>
      <Chip
        label={t('assets.time')}
        value={
          filters.time === 'any'
            ? null
            : filters.basis === 'taken'
              ? `${t(timeLabel)}（${t('assets.timeTakenShort')}）`
              : t(timeLabel)
        }
        on={filters.time !== 'any'}
        onClear={() => {
          set({ time: NO_FILTERS.time });
        }}
      >
        {(close) => (
          <>
            <MenuRadioGroup
              value={filters.time}
              onValueChange={(value) => {
                const next = TIMES.find((x) => x.value === value);
                if (next !== undefined) set({ time: next.value });
                close();
              }}
            >
              {TIMES.map((x) => (
                <MenuRadioItem
                  key={x.value}
                  value={x.value}
                  label={t(x.label)}
                  className="fmenu__opt"
                >
                  <span className="fmenu__radio" aria-hidden="true" />
                  {t(x.label)}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <MenuSeparator className="asf__sep" />
            <MenuRadioGroup
              value={filters.basis}
              onValueChange={(value) => {
                const next = BASES.find((x) => x.value === value);
                if (next !== undefined) set({ basis: next.value });
              }}
            >
              {BASES.map((x) => (
                <MenuRadioItem
                  key={x.value}
                  value={x.value}
                  label={t(x.label)}
                  className="fmenu__opt"
                >
                  <span className="fmenu__radio" aria-hidden="true" />
                  {t(x.label)}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </>
        )}
      </Chip>
      <Chip
        label={t('assets.moreFilters')}
        value={moreLabel(filters)}
        on={
          filters.referenced === 'true' || filters.has.ocr || filters.has.note || filters.has.tags
        }
        onClear={() => {
          set({ referenced: NO_FILTERS.referenced, has: NO_FILTERS.has });
        }}
      >
        {(close) => (
          <>
            {HAS.map((h) => (
              <MenuCheckboxItem
                key={h.key}
                value={h.key}
                className="fmenu__opt"
                label={t(h.label)}
                checked={filters.has[h.key]}
                onCheckedChange={(checked) => {
                  set({ has: { ...filters.has, [h.key]: checked } });
                }}
              >
                <span className="fmenu__check" aria-hidden="true">
                  {filters.has[h.key] && <Icon name="check" size={12} />}
                </span>
                <span className="fmenu__label">{t(h.label)}</span>
                {facets !== null && (
                  <span className="fmenu__n num">{formatNumber(facets[h.facet])}</span>
                )}
              </MenuCheckboxItem>
            ))}
            <MenuSeparator className="asf__sep" />
            <MenuGroup>
              <MenuGroupLabel className="fmenu__head">{t('assets.references')}</MenuGroupLabel>
              <MenuRadioGroup
                value={filters.referenced}
                onValueChange={(value) => {
                  set({ referenced: value === 'true' ? 'true' : 'any' });
                  close();
                }}
              >
                <Opt value="any" label={t('assets.referencedAny')} />
                <Opt value="true" label={t('assets.referencedOnly')} />
              </MenuRadioGroup>
              {/* 未引用 is the scope segment above: the same thing, one place to show it. */}
              <MenuItem
                className="fmenu__opt"
                label={t('assets.scopeUnreferenced')}
                onClick={() => {
                  set({ referenced: 'any' });
                  onUnreferenced();
                  close();
                }}
              >
                <span className="fmenu__radio" aria-hidden="true" />
                {t('assets.scopeUnreferenced')}
              </MenuItem>
            </MenuGroup>
          </>
        )}
      </Chip>
    </div>
  );
}

/**
 * How far the search index is (QC-142), read again on asset changes and every
 * few seconds while it works. The service keeps searching throughout: what is
 * not indexed yet still matches by name.
 */
export function useSearchIndex(client: CreatorHubClient): AssetSearchIndexStatus | null {
  const [status, setStatus] = useState<AssetSearchIndexStatus | null>(null);
  const alive = useRef(true);
  const read = useCallback(() => {
    client.assets
      .searchIndex()
      .then((s) => {
        if (alive.current) setStatus(s);
      })
      .catch(() => undefined);
  }, [client]);
  useEffect(() => {
    alive.current = true;
    read();
    return () => {
      alive.current = false;
    };
  }, [read]);
  const busy =
    status !== null &&
    (status.state !== 'idle' ||
      status.pending > 0 ||
      status.ocr_pending > 0 ||
      status.semantic.state === 'indexing');
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(read, 4000);
    return () => {
      clearInterval(timer);
    };
  }, [busy, read]);
  useRefreshOn(['asset'], read);
  return status;
}

/** Waiting assets: text first, then text recognition (both count, either may be waiting). */
export function waiting(s: AssetSearchIndexStatus): number {
  return Math.max(s.pending, s.ocr_pending);
}

/** What the index still has to do, the 語意 layer included (QC-143): the status line's count. */
export function remaining(s: AssetSearchIndexStatus): number {
  return Math.max(waiting(s), s.semantic.state === 'indexing' ? s.semantic.pending : 0);
}

export function IndexStatus({
  client,
  status,
  owner,
}: {
  client: CreatorHubClient;
  status: AssetSearchIndexStatus | null;
  /** Only the owner rebuilds. */
  owner: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  if (status === null) return null;
  const n = remaining(status);
  const busy = status.state !== 'idle' || n > 0;
  // On battery the slow layers (圖中文字, 語意) go one at a time (QC-143).
  const slowed = busy && status.power === 'battery';
  const sem = status.semantic;
  const name = ownName(t('assets.indexTitle'));
  const done = status.total - status.pending;
  const ocrDone = status.total - status.ocr_pending;
  return (
    <Popover open={open} modal={false} onOpenChange={setOpen}>
      <PopoverTrigger className="aindex" aria-label={t('assets.indexTitle')}>
        {busy ? (
          <span className="spin aindex__spin" aria-hidden="true" />
        ) : (
          <Icon name="check" size={12} />
        )}
        <span>
          {status.state === 'rebuilding'
            ? t('assets.indexRebuilding')
            : busy
              ? t('assets.indexBusy', { count: formatNumber(n) })
              : t('assets.indexDone')}
          {slowed && ` · ${t('assets.indexSlow')}`}
        </span>
      </PopoverTrigger>
      {open && (
        <PopoverContent
          ref={name}
          className="pop aindex__pop"
          side="bottom"
          align="end"
          sideOffset={6}
        >
          <b className="aindex__title">{t('assets.indexTitle')}</b>
          <Layer label={t('assets.indexText')} done={done} total={status.total} />
          {status.ocr_available ? (
            <Layer label={t('assets.indexOcr')} done={ocrDone} total={status.total} />
          ) : (
            <p className="aindex__note">{t('assets.indexOcrUnavailable')}</p>
          )}
          {sem.state === 'unavailable' ? (
            <p className="aindex__note">{t('assets.indexSemanticOff')}</p>
          ) : (
            <Layer label={t('assets.indexSemantic')} done={sem.indexed} total={sem.total} />
          )}
          {slowed ? (
            <p className="aindex__note aindex__battery">
              <Icon name="pulse" size={12} />
              {t('assets.indexBattery')}
            </p>
          ) : (
            busy && <p className="aindex__note">{t('assets.indexNameOnly')}</p>
          )}
          {status.rebuilt_at !== null && (
            <p className="aindex__note">
              {t('assets.indexRebuiltAt', { time: formatDateTime(new Date(status.rebuilt_at)) })}
            </p>
          )}
          {owner && (
            <div className="aindex__acts">
              <button
                type="button"
                className="btn btn--small btn--ghost"
                onClick={() => {
                  setOpen(false);
                  requestSettings('search');
                }}
              >
                {t('assets.indexToSettings')}
              </button>
              {asked ? (
                <>
                  <span className="aindex__note">{t('assets.rebuildAsk')}</span>
                  <button
                    type="button"
                    className="btn btn--small btn--primary"
                    onClick={() => {
                      setAsked(false);
                      void client.assets.rebuildSearchIndex().catch(() => undefined);
                    }}
                  >
                    {t('assets.rebuild')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--small btn--ghost"
                    onClick={() => {
                      setAsked(false);
                    }}
                  >
                    {t('common.cancel')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={status.state === 'rebuilding'}
                  onClick={() => {
                    setAsked(true);
                  }}
                >
                  <Icon name="retry" size={13} />
                  {t('assets.rebuildEllipsis')}
                </button>
              )}
            </div>
          )}
        </PopoverContent>
      )}
    </Popover>
  );
}

function Layer({ label, done, total }: { label: string; done: number; total: number }) {
  const full = done >= total;
  return (
    <div className="aindex__layer">
      <span className="aindex__row">
        <span>{label}</span>
        <span className={full ? 'aindex__ok' : 'num'}>
          {full ? (
            <>
              <Icon name="check" size={12} />
              {t('assets.indexLayerDone')}
            </>
          ) : (
            `${formatNumber(done)} / ${formatNumber(total)}`
          )}
        </span>
      </span>
      {!full && (
        <span className="aindex__bar" aria-hidden="true">
          <i
            style={{ width: `${String(total === 0 ? 100 : Math.round((done / total) * 100))}%` }}
          />
        </span>
      )}
    </div>
  );
}
