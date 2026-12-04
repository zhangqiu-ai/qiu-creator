import type { CreatorHubClient } from '@qiu-creator/api-client';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import {
  platformFields,
  type ApplyFieldOutcome,
  type ApplyVariantFieldsResponse,
  type Platform,
  type PublishField,
  type VariantFieldMark,
} from '@qiu-creator/contracts';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../Dialog.js';
import { t } from '../i18n.js';
import { Icon } from '../Icon.js';
import type { OverrideSession, OverrideState } from '../preview/override-session.js';
import { Value as SyncValue } from './ApplyDialog.js';
import { fieldName, PlatformName, platformName } from './PublishData.js';
import { completionOf, type PublishValues } from './publish-model.js';

/*
 * 同步到其他平台 (QC-161 M4, PT-20261130-003 V-05): one entry for copying
 * this platform's fields to the others. A dry run (`mode: fill_empty`) says
 * what would be filled and which target fields already have content; by
 * default only blank fields are written. 逐項比較 lists those with content,
 * each kept or replaced, and sends the choices (`mode: choose`). Every
 * platform is its own revision, so each can be undone on its own afterwards.
 */

export type SyncResult = ApplyVariantFieldsResponse['items'][number];

const FIELDS: readonly PublishField[] = ['title', 'summary', 'tags', 'cover'];
/** The cover is off at first (V-05): another platform's ratio may cut it differently. */
const FIRST_FIELDS: readonly PublishField[] = ['title', 'summary', 'tags'];

interface Conflict {
  platform: Platform;
  field: PublishField;
  mark: VariantFieldMark | null;
  current: ApplyFieldOutcome['current'];
  incoming: ApplyFieldOutcome['incoming'];
}

interface Impact {
  /** Blank target fields that would be filled. */
  fills: { platform: Platform; field: PublishField }[];
  conflicts: Conflict[];
  /** Fields that cannot be written as they are (too long, nothing in the source…). */
  cannot: { platform: Platform; field: PublishField; reason: ApplyFieldOutcome['reason'] }[];
}

function impactOf(res: ApplyVariantFieldsResponse): Impact {
  const out: Impact = { fills: [], conflicts: [], cannot: [] };
  for (const item of res.items) {
    for (const f of item.fields) {
      if (f.reason === 'kept_existing') {
        out.conflicts.push({
          platform: item.platform,
          field: f.field,
          mark: f.mark ?? null,
          current: f.current ?? null,
          incoming: f.incoming ?? null,
        });
      } else if (f.result !== 'skipped') {
        out.fills.push({ platform: item.platform, field: f.field });
      } else if (f.reason !== 'same' && f.reason !== 'no_summary') {
        // A platform without 摘要 simply has none: not worth a line.
        out.cannot.push({ platform: item.platform, field: f.field, reason: f.reason });
      }
    }
  }
  return out;
}

function markName(mark: VariantFieldMark | null): string | null {
  if (mark === 'user') return t('workV2.markUser');
  if (mark === 'agent') return t('workV2.markAgent');
  if (mark === 'ai') return t('publish.aiFilled');
  return null;
}

function cannotText(c: Impact['cannot'][number], from: Platform): string {
  const platform = platformName(c.platform);
  const field = fieldName(c.field, c.platform);
  switch (c.reason) {
    case 'title_too_long':
      return t('workV2.syncWhyTitleLong', { platform });
    case 'summary_too_long':
      return t('workV2.syncWhySummaryLong', { platform, field });
    case 'source_empty':
      return t('workV2.syncWhySourceEmpty', { field: fieldName(c.field, from) });
    default:
      return `${platform} ${field}`;
  }
}

function targetState(platform: Platform, values: PublishValues | null): string {
  if (values === null) return '';
  const c = completionOf(platform, values);
  if (c.filled >= c.total) return t('workV2.allFilled');
  if (c.filled === 0) return t('workV2.notFilled');
  return t('workV2.adaptFilled', { filled: c.filled, total: c.total });
}

function CheckRow({
  checked,
  disabled = false,
  label,
  platform,
  note,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  /** Draws that platform's icon before the label. */
  platform?: Platform;
  note?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="sync__check">
      <Checkbox
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onCheckedChange={(next) => {
          onChange(next === true);
        }}
      >
        <CheckboxIndicator aria-hidden="true">
          <Icon name="check" size={11} />
        </CheckboxIndicator>
      </Checkbox>
      <span className="pi-name">
        {platform !== undefined && <PlatformIcon platform={platform} size={14} />}
        {label}
      </span>
      {note !== undefined && note !== '' && <span className="sync__note">{note}</span>}
    </label>
  );
}

export function SyncDialog({
  client,
  workId,
  from,
  platforms,
  states,
  sessions,
  valuesOf,
  field,
  onDone,
  onClose,
}: {
  client: CreatorHubClient;
  workId: string;
  from: Platform;
  platforms: readonly Platform[];
  states: ReadonlyMap<Platform, OverrideState>;
  sessions: ReadonlyMap<Platform, OverrideSession>;
  valuesOf: (platform: Platform) => PublishValues | null;
  /** Opened from a field's 更多: that field alone at first. */
  field?: PublishField;
  onDone: (results: readonly SyncResult[]) => void;
  onClose: () => void;
}) {
  const others = useMemo(() => platforms.filter((p) => p !== from), [platforms, from]);
  const offered = platformFields(from);
  const [targets, setTargets] = useState<ReadonlySet<Platform>>(() => new Set(others));
  const [fields, setFields] = useState<ReadonlySet<PublishField>>(
    () =>
      new Set((field === undefined ? FIRST_FIELDS : [field]).filter((f) => offered.includes(f))),
  );
  const [mode, setMode] = useState<'fill_empty' | 'compare'>('fill_empty');
  const [step, setStep] = useState<1 | 2>(1);
  const [moved, setMoved] = useState(false);
  const [lastStep, setLastStep] = useState(step);
  if (lastStep !== step) {
    setLastStep(step);
    setMoved(true);
  }
  const [impact, setImpact] = useState<Impact | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replace, setReplace] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState(false);

  const base = (p: Platform) => states.get(p)?.view.revision ?? 0;
  const chosenTargets = useMemo(() => others.filter((p) => targets.has(p)), [others, targets]);
  const chosenFields = useMemo(() => FIELDS.filter((f) => fields.has(f)), [fields]);

  // The service copies what is saved: anything still typed on the source goes first.
  useEffect(() => {
    let alive = true;
    void (sessions.get(from)?.save() ?? Promise.resolve()).finally(() => {
      if (alive) setSaved(true);
    });
    return () => {
      alive = false;
    };
  }, [sessions, from]);

  useEffect(() => {
    if (!saved) return;
    setImpact(null);
    setFailed(false);
    if (chosenTargets.length === 0 || chosenFields.length === 0) {
      setImpact({ fills: [], conflicts: [], cannot: [] });
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      client.variants
        .apply(workId, {
          from,
          fields: chosenFields,
          targets: chosenTargets.map((p) => ({
            platform: p,
            base_revision: states.get(p)?.view.revision ?? 0,
          })),
          mode: 'fill_empty',
          dry_run: true,
        })
        .then((res) => {
          if (alive) setImpact(impactOf(res));
        })
        .catch(() => {
          if (alive) setFailed(true);
        });
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [client, workId, from, chosenTargets, chosenFields, states, saved]);

  const conflicts = impact?.conflicts ?? [];
  const fills = impact?.fills ?? [];
  const id = (c: { platform: Platform; field: PublishField }) => `${c.platform}:${c.field}`;
  const replacing = conflicts.filter((c) => replace.has(id(c)));
  const count = fills.length + (step === 2 ? replacing.length : 0);
  const kinds = new Set(fills.map((f) => f.field)).size;
  const reached = new Set(fills.map((f) => f.platform)).size;

  const send = async () => {
    setBusy(true);
    try {
      const res = await client.variants.apply(workId, {
        from,
        fields: chosenFields,
        targets: chosenTargets.map((p) => ({ platform: p, base_revision: base(p) })),
        mode: 'choose',
        ...(step === 2 && replacing.length > 0
          ? {
              decisions: replacing.map((c) => ({
                platform: c.platform,
                field: c.field,
                action: 'replace' as const,
              })),
            }
          : {}),
      });
      // Each target's view is fresh before the notice offers 撤銷: its base is the sync's revision.
      await Promise.all(
        res.items.map((item) => sessions.get(item.platform)?.refresh() ?? Promise.resolve()),
      );
      onDone(res.items);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  const kept = conflicts.map((c) => {
    const mark = markName(c.mark);
    const vars = { platform: platformName(c.platform), field: fieldName(c.field, c.platform) };
    return mark === null
      ? t('workV2.syncKeptItem', vars)
      : t('workV2.syncKeptItemMark', { ...vars, mark });
  });

  const footer =
    step === 1 ? (
      <>
        <button type="button" className="btn" onClick={onClose}>
          {t('common.cancel')}
        </button>
        {conflicts.length > 0 && mode === 'fill_empty' && (
          <button
            type="button"
            className="btn"
            disabled={impact === null}
            onClick={() => {
              setMode('compare');
              setStep(2);
            }}
          >
            {t('workV2.syncCompareBtn')}
          </button>
        )}
        {mode === 'compare' && conflicts.length > 0 ? (
          <button
            type="button"
            className="btn btn--primary"
            disabled={impact === null}
            onClick={() => {
              setStep(2);
            }}
          >
            {t('workV2.syncCompareBtn')}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--primary"
            data-autofocus
            disabled={busy || impact === null || count === 0}
            onClick={() => {
              void send();
            }}
          >
            {t('workV2.syncGo', { count })}
          </button>
        )}
      </>
    ) : (
      <>
        <button
          type="button"
          className="btn btn--ghost sync__back"
          onClick={() => {
            setStep(1);
          }}
        >
          <Icon name="chevronLeft" size={13} />
          {t('workV2.syncBack')}
        </button>
        <button type="button" className="btn" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || count === 0}
          onClick={() => {
            void send();
          }}
        >
          {t('workV2.syncGo', { count })}
        </button>
      </>
    );

  return (
    <Dialog title={t('workV2.syncTitle')} onClose={onClose} footer={footer} width={600}>
      {/* QC-182 G11: each step is its own element; after a step change it comes in from the
          side it lies on (motion-v2.css), 第 2 步 from the right, 上一步 from the left. */}
      <div key={step} className="sync" data-step={step} data-moved={moved ? '' : undefined}>
        {step === 1 ? (
          <>
            <p className="sync__from">
              {t('workV2.syncFrom')}
              <b>
                <PlatformName platform={from} />
              </b>
            </p>
            <fieldset className="sync__group">
              <legend>{t('workV2.syncTargets')}</legend>
              <div className="sync__row">
                {others.map((p) => (
                  <CheckRow
                    key={p}
                    label={platformName(p)}
                    platform={p}
                    note={targetState(p, valuesOf(p))}
                    checked={targets.has(p)}
                    onChange={(next) => {
                      const set = new Set(targets);
                      if (next) set.add(p);
                      else set.delete(p);
                      setTargets(set);
                    }}
                  />
                ))}
              </div>
            </fieldset>
            <fieldset className="sync__group">
              <legend>{t('workV2.syncFields')}</legend>
              <div className="sync__row">
                {FIELDS.filter((f) => offered.includes(f)).map((f) => (
                  <CheckRow
                    key={f}
                    label={fieldName(f, from)}
                    checked={fields.has(f)}
                    onChange={(next) => {
                      const set = new Set(fields);
                      if (next) set.add(f);
                      else set.delete(f);
                      setFields(set);
                    }}
                  />
                ))}
              </div>
            </fieldset>
            <fieldset className="sync__group">
              <legend>{t('workV2.syncMode')}</legend>
              {/* Arrow keys, the one tab stop and ARIA are UI SDK's RadioGroup. */}
              <RadioGroup
                className="sync__modes"
                aria-label={t('workV2.syncMode')}
                value={mode}
                onValueChange={(next) => {
                  if (next === 'fill_empty' || next === 'compare') setMode(next);
                }}
              >
                <Radio value="fill_empty" className="sync__radio">
                  {t('workV2.syncFillEmpty')}
                  <span className="sync__note">{t('workV2.syncFillEmptyNote')}</span>
                </Radio>
                <Radio value="compare" className="sync__radio">
                  {t('workV2.syncCompare')}
                </Radio>
              </RadioGroup>
            </fieldset>
            {mode === 'fill_empty' && kept.length > 0 && (
              <p className="sync__warn" role="note">
                <Icon name="info" size={13} />
                {t('workV2.syncKeptNote', { list: kept.join(t('publish.listSep')) })}
              </p>
            )}
            {(impact?.cannot.length ?? 0) > 0 && (
              <p className="sync__cannot">
                {t('workV2.syncCantWrite', {
                  list: (impact?.cannot ?? [])
                    .map((c) => cannotText(c, from))
                    .join(t('publish.listSep')),
                })}
              </p>
            )}
            <p className="sync__impact" role="status">
              {failed
                ? t('workV2.syncFailed')
                : impact === null
                  ? t('workV2.syncWorking')
                  : count === 0 && conflicts.length === 0
                    ? t('workV2.syncNothing')
                    : t('workV2.syncImpact', { platforms: reached, kinds, count: fills.length })}
            </p>
          </>
        ) : (
          <>
            <p className="sync__from">
              {t('workV2.syncStep2', { conflicts: conflicts.length, blank: fills.length })}
            </p>
            <ul className="sync__list">
              {conflicts.map((c) => {
                const field = fieldName(c.field, c.platform);
                const target = `${platformName(c.platform)} · ${field}`;
                const mark = c.mark === 'user' || c.mark === 'agent' ? markName(c.mark) : null;
                return (
                  <li key={id(c)} className="sync__item">
                    <div className="sync__head">
                      <b>
                        <PlatformName platform={c.platform} /> · {field}
                      </b>
                      {mark !== null && (
                        <span className="sync__mark">
                          <Icon name="lock" size={11} />
                          {mark}
                        </span>
                      )}
                      <span className="sync__grow" />
                      <SegmentedControl
                        className="ui-seg ui-seg--sm"
                        aria-label={t('workV2.syncChoice', { target })}
                        value={replace.has(id(c)) ? 'replace' : 'keep'}
                        onValueChange={(next) => {
                          const set = new Set(replace);
                          if (next === 'replace') set.add(id(c));
                          else set.delete(id(c));
                          setReplace(set);
                        }}
                      >
                        <SegmentedControlIndicator className="ui-seg__indicator" />
                        <SegmentedControlItem value="keep" className="ui-seg__item">
                          {t('workV2.syncKeep')}
                        </SegmentedControlItem>
                        <SegmentedControlItem value="replace" className="ui-seg__item">
                          {t('workV2.syncReplace')}
                        </SegmentedControlItem>
                      </SegmentedControl>
                    </div>
                    <div className="sync__cmp">
                      <div>
                        <span className="sync__label">{t('workV2.syncCurrent')}</span>
                        <SyncValue field={c.field} value={c.current} />
                      </div>
                      <div>
                        <span className="sync__label">
                          {t('workV2.syncIncoming', { platform: platformName(from) })}
                        </span>
                        <SyncValue field={c.field} value={c.incoming} />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="sync__foot">{t('workV2.syncFoot')}</p>
            {failed && (
              <p className="sync__cannot" role="alert">
                {t('library.actionFailed')}
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

/**
 * The line a sync leaves above the fields: where it went, each platform's
 * 撤銷 (`POST …/variants/undo` with the write's revision: fields changed
 * since are kept), and the platforms that changed elsewhere first.
 */
export function SyncNotice({
  client,
  workId,
  results,
  states,
  sessions,
  onNotice,
  onClose,
}: {
  client: CreatorHubClient;
  workId: string;
  results: readonly SyncResult[];
  states: ReadonlyMap<Platform, OverrideState>;
  sessions: ReadonlyMap<Platform, OverrideSession>;
  onNotice: (text: string) => void;
  onClose: () => void;
}) {
  const [undone, setUndone] = useState<ReadonlySet<Platform>>(new Set());
  const [busy, setBusy] = useState(false);
  const written = results.filter(
    (r): r is SyncResult & { written_revision: number } =>
      r.error === null && typeof r.written_revision === 'number',
  );
  const stale = results.filter((r) => r.error === 'revision_conflict');
  const names = (list: readonly { platform: Platform }[]) =>
    list.map((r) => platformName(r.platform)).join(t('publish.listSep'));
  const undo = async (r: SyncResult & { written_revision: number }) => {
    setBusy(true);
    try {
      const res = await client.variants.undo(workId, {
        changes: [
          {
            platform: r.platform,
            base_revision: states.get(r.platform)?.view.revision ?? 0,
            write_revision: r.written_revision,
          },
        ],
      });
      const item = res.items[0];
      if (item?.error === 'revision_conflict') onNotice(t('publish.revertConflict'));
      else if (
        item !== undefined &&
        item.fields.length > 0 &&
        item.fields.every((f) => f.result === 'kept_changed')
      )
        onNotice(t('publish.undoKept'));
      else {
        setUndone((u) => new Set(u).add(r.platform));
        onNotice(t('workV2.syncUndone', { platform: platformName(r.platform) }));
      }
      void sessions.get(r.platform)?.refresh();
    } catch {
      onNotice(t('library.actionFailed'));
    } finally {
      setBusy(false);
    }
  };
  if (written.length === 0 && stale.length === 0) return null;
  return (
    <div className="pd-note pd-note--ok pd-sync-note" role="status">
      <Icon name="sync" size={14} />
      <span>
        {written.length > 0 && t('workV2.syncDone', { platforms: names(written) })}
        {stale.length > 0 && ` ${t('workV2.syncStale', { platforms: names(stale) })}`}
      </span>
      {written
        .filter((r) => !undone.has(r.platform))
        .map((r) => (
          <button
            key={r.platform}
            type="button"
            className="link-btn pd-note__act"
            disabled={busy}
            onClick={() => {
              void undo(r);
            }}
          >
            <Icon name="undo" size={12} />
            {t('workV2.syncUndo', { platform: platformName(r.platform) })}
          </button>
        ))}
      <button
        type="button"
        className="btn btn--ghost btn--icon btn--small"
        aria-label={t('common.close')}
        onClick={onClose}
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}
