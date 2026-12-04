import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  charCount,
  PLATFORM_LIMITS,
  VariantCoverSchema,
  type ApplyFieldOutcome,
  type ApplySource,
  type ApplyVariantFieldsResponse,
  type Platform,
  type PublishField,
  type WorkDetail,
} from '@qiu-creator/contracts';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { useEffect, useMemo, useState } from 'react';
import { thumbnailUrl } from '../../shared/bridge.js';
import { Dialog } from '../Dialog.js';
import { t } from '../i18n.js';
import { Icon } from '../Icon.js';
import type { OverrideSession, OverrideState } from '../preview/override-session.js';
import { fieldName, PlatformName, platformName } from './PublishData.js';
import { applyRows, type ApplyRow, type PublishValues } from './publish-model.js';

/**
 * 套用到其他平台 (QC-138, PT-20261129-003): one card's value copied to the
 * other platforms, each fitted to its limits as the service will write it
 * (`adaptToPlatform`). What fits is ticked; what cannot be written is shown
 * in red and cannot be ticked; a field the person changed on the target is
 * pointed out. Each platform is written on its own revision, so one that
 * changed elsewhere (409) does not stop the others, and each can be undone.
 */

type Result = ApplyVariantFieldsResponse['items'][number];

function pictureSize(src: string | null): Promise<{ width: number; height: number } | null> {
  if (src === null) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      resolve(null);
    };
    img.src = src;
  });
}

function reasonText(row: ApplyRow, field: PublishField): { text: string; tone: string } {
  const { outcome, platform } = row;
  const limits = PLATFORM_LIMITS[platform];
  switch (outcome.reason) {
    case 'tags_trimmed':
      return {
        text: t('publish.outTrimmed', { count: limits.tagsMax ?? 0 }),
        tone: 'warn',
      };
    case 'title_too_long':
      return {
        text: t('publish.outTooLong', { count: limits.titleMaxChars ?? 0 }),
        tone: 'bad',
      };
    case 'summary_too_long':
      return {
        text: t('publish.outTooLong', { count: limits.summaryMaxChars ?? 0 }),
        tone: 'bad',
      };
    case 'no_summary':
      return { text: t('publish.outNoSummary'), tone: 'bad' };
    case 'source_empty':
      return { text: t('publish.outSourceEmpty'), tone: 'bad' };
    // `kept_existing` (QC-161 G2) only comes with `mode`, which this dialog does not send.
    case 'same':
    case 'kept_existing':
      return { text: t('publish.outSame'), tone: 'muted' };
    case 'cover_recropped':
      return row.edge
        ? { text: t('publish.outCropEdge'), tone: 'warn' }
        : { text: t('publish.outOk'), tone: 'ok' };
    case null:
      if (field === 'title' && limits.titleMaxChars !== null && typeof row.value === 'string')
        return {
          text: t('publish.outFits', {
            count: charCount(row.value),
            limit: limits.titleMaxChars,
          }),
          tone: 'ok',
        };
      if (field === 'tags' && Array.isArray(row.value))
        return {
          text:
            limits.tagsMax === null
              ? t('publish.outNoLimit')
              : t('publish.outFits', { count: row.value.length, limit: limits.tagsMax }),
          tone: 'ok',
        };
      return { text: t('publish.outOk'), tone: 'ok' };
  }
}

/** A field's value as the apply and sync dialogs show it (QC-161 M4 reuses it). */
export function Value({ field, value }: { field: PublishField; value: unknown }) {
  if (value === null || value === undefined) return <span className="pd-apply__v faint">—</span>;
  if (field === 'tags' && Array.isArray(value))
    return <span className="pd-apply__v">{value.map((x) => `#${String(x)}`).join(' ')}</span>;
  const cover = field === 'cover' ? VariantCoverSchema.safeParse(value) : null;
  if (cover?.success === true && 'asset_id' in cover.data) {
    const v = cover.data;
    const c = v.crop;
    return (
      <span className="pd-apply__cover">
        <img src={thumbnailUrl(v.asset_id)} alt="" draggable={false} />
        {c !== undefined && (
          <i
            className="pd-apply__frame"
            style={{
              left: `${String(c.x * 100)}%`,
              top: `${String(c.y * 100)}%`,
              width: `${String(c.w * 100)}%`,
              height: `${String(c.h * 100)}%`,
            }}
          />
        )}
      </span>
    );
  }
  return <span className="pd-apply__v">{typeof value === 'string' ? value : ''}</span>;
}

export function ApplyDialog({
  client,
  work,
  field,
  from,
  platforms,
  states,
  sessions,
  valuesOf,
  workCoverAssetId,
  onClose,
  onNotice,
}: {
  client: CreatorHubClient;
  work: WorkDetail;
  field: PublishField;
  from: Platform;
  platforms: readonly Platform[];
  states: ReadonlyMap<Platform, OverrideState>;
  sessions: ReadonlyMap<Platform, OverrideSession>;
  valuesOf: (platform: Platform) => PublishValues | null;
  /** The work's own cover, which a platform without its own shows. */
  workCoverAssetId: string | null;
  onClose: () => void;
  onNotice: (text: string) => void;
}) {
  const values = valuesOf(from);
  const coverAsset =
    values?.cover != null && 'asset_id' in values.cover
      ? values.cover.asset_id
      : values?.cover === null
        ? workCoverAssetId
        : null;
  const [size, setSize] = useState<{ width: number; height: number } | null | 'loading'>(
    field === 'cover' ? 'loading' : null,
  );
  useEffect(() => {
    if (field !== 'cover') return;
    let alive = true;
    void pictureSize(coverAsset === null ? null : thumbnailUrl(coverAsset)).then((s) => {
      if (alive) setSize(s);
    });
    return () => {
      alive = false;
    };
  }, [field, coverAsset]);

  const source = useMemo((): ApplySource | null => {
    if (values === null) return null;
    const cover = values.cover ?? (coverAsset === null ? null : { asset_id: coverAsset });
    return {
      title: values.title,
      summary: values.summary,
      tags: values.tags,
      cover,
      coverSize: size === 'loading' ? null : size,
    };
  }, [values, coverAsset, size]);
  const rows = useMemo(
    () =>
      source === null
        ? []
        : applyRows(
            field,
            source,
            platforms
              .filter((p) => p !== from)
              .map((p) => ({ platform: p, marks: states.get(p)?.view.field_marks ?? {} })),
          ),
    [field, source, platforms, from, states],
  );
  const [picked, setPicked] = useState<ReadonlySet<Platform> | null>(null);
  const checked = picked ?? new Set(rows.filter((r) => r.checked).map((r) => r.platform));
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<readonly Result[] | null>(null);
  const [undone, setUndone] = useState<ReadonlySet<Platform>>(new Set());

  const send = async (only: readonly Platform[]) => {
    setBusy(true);
    try {
      // The service copies what is saved: anything still typed on the source goes first.
      await sessions.get(from)?.save();
      const res = await client.variants.apply(work.id, {
        from,
        fields: [field],
        targets: only.map((p) => ({
          platform: p,
          base_revision: states.get(p)?.view.revision ?? 0,
        })),
      });
      for (const item of res.items) void sessions.get(item.platform)?.refresh();
      setResults((prev) => {
        const keep = (prev ?? []).filter((r) => !only.includes(r.platform));
        return [...keep, ...res.items];
      });
    } catch (err) {
      onNotice(err instanceof ApiError ? t('library.actionFailed') : t('common.cannotConnect'));
    } finally {
      setBusy(false);
    }
  };

  const undo = async (item: Result) => {
    setBusy(true);
    try {
      const now = await client.variants.get(work.id, item.platform);
      await client.variants.revert(work.id, item.platform, {
        base_revision: now.revision,
        to_revision: item.before_revision,
        fields: [field],
      });
      void sessions.get(item.platform)?.refresh();
      setUndone((u) => new Set(u).add(item.platform));
    } catch (err) {
      onNotice(
        err instanceof ApiError && err.status === 409
          ? t('publish.revertConflict')
          : t('library.actionFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const name = fieldName(field, from);
  const count = [...checked].length;
  return (
    <Dialog
      title={t('publish.applyTitle', { field: name })}
      onClose={onClose}
      footer={
        results === null ? (
          <>
            <button type="button" className="btn" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || count === 0 || size === 'loading'}
              onClick={() => {
                void send([...checked]);
              }}
            >
              {t('publish.applyTo', { count })}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn--primary" data-autofocus onClick={onClose}>
            {t('common.close')}
          </button>
        )
      }
    >
      <p className="pd-apply__sub">{t('publish.applySub', { platform: platformName(from) })}</p>
      {results === null ? (
        <ul className="pd-applylist" aria-label={t('publish.applyTitle', { field: name })}>
          {rows.map((row) => {
            const reason = reasonText(row, field);
            const skipped = row.outcome.result === 'skipped';
            return (
              <li key={row.platform} className="pd-apply__row" data-skipped={skipped || undefined}>
                <label className="pd-apply__check">
                  <Checkbox
                    checked={checked.has(row.platform)}
                    disabled={skipped}
                    aria-label={platformName(row.platform)}
                    onCheckedChange={(next) => {
                      const set = new Set(checked);
                      if (next === true) set.add(row.platform);
                      else set.delete(row.platform);
                      setPicked(set);
                    }}
                  >
                    <CheckboxIndicator aria-hidden="true">
                      <Icon name="check" size={11} />
                    </CheckboxIndicator>
                  </Checkbox>
                  <b>
                    <PlatformName platform={row.platform} />
                  </b>
                </label>
                <span className="pd-apply__body">
                  <Value field={field} value={skipped ? valueOfSource(field, source) : row.value} />
                  <span className={`pd-apply__why pd-apply__why--${reason.tone}`}>
                    {reason.text}
                    {row.replacesUser &&
                      t('publish.outReplacesUser', {
                        platform: platformName(row.platform),
                        field: fieldName(field, row.platform),
                      })}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="pd-applylist" aria-label={t('publish.applyResults')}>
          {results.map((item) => (
            <ResultRow
              key={item.platform}
              item={item}
              field={field}
              busy={busy}
              undone={undone.has(item.platform)}
              onRetry={() => {
                void send([item.platform]);
              }}
              onUndo={() => {
                void undo(item);
              }}
            />
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function valueOfSource(field: PublishField, source: ApplySource | null): unknown {
  if (source === null) return null;
  if (field === 'cover') return source.cover;
  return source[field];
}

function outcomeLine(o: ApplyFieldOutcome): string {
  if (o.result === 'skipped') return t('publish.resSkipped');
  return o.result === 'adjusted' ? t('publish.resAdjusted') : t('publish.resApplied');
}

function ResultRow({
  item,
  field,
  busy,
  undone,
  onRetry,
  onUndo,
}: {
  item: Result;
  field: PublishField;
  busy: boolean;
  undone: boolean;
  onRetry: () => void;
  onUndo: () => void;
}) {
  const outcome = item.fields.find((f) => f.field === field);
  if (item.error === 'revision_conflict')
    return (
      <li className="pd-apply__row" role="alert">
        <b>
          <PlatformName platform={item.platform} />
        </b>
        <span className="pd-apply__why pd-apply__why--bad">{t('publish.resConflict')}</span>
        <button type="button" className="btn btn--small" disabled={busy} onClick={onRetry}>
          {t('common.retry')}
        </button>
      </li>
    );
  const written = outcome !== undefined && outcome.result !== 'skipped';
  return (
    <li className="pd-apply__row">
      <b>
        <PlatformName platform={item.platform} />
      </b>
      <span className={`pd-apply__why pd-apply__why--${written ? 'ok' : 'muted'}`}>
        {undone ? t('publish.undone') : outcome === undefined ? '' : outcomeLine(outcome)}
      </span>
      {written && !undone && (
        <button
          type="button"
          className="btn btn--ghost btn--small"
          disabled={busy}
          onClick={onUndo}
        >
          <Icon name="undo" size={13} />
          {t('publish.undo')}
        </button>
      )}
    </li>
  );
}
