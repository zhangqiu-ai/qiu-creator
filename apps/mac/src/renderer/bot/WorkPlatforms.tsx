import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  publishCopy,
  type Platform,
  type VariantView,
  type WorkDetail,
} from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Button } from '@ui-sdk/react/button';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n.js';
import { CopyButton } from '../publish/CopyButton.js';
import { fieldName, platformName } from '../publish/PublishData.js';
import { VIDEO_PLATFORMS } from '../video-work.js';

type Missing = 'title' | 'summary' | 'tags' | 'cover' | 'body' | 'images';
export interface PlatformTexts {
  platform: Platform;
  title: string;
  summary: string | null;
  tags: readonly string[];
  missing: readonly Missing[];
}

function missingName(field: Missing, platform: Platform): string {
  if (field === 'body') return t('botReply.fieldBody');
  if (field === 'images') return t('botReply.fieldImages');
  return fieldName(field, platform);
}

/** Something read when it is opened; a failure can be tried again. */
export function useLoaded<T>(read: () => Promise<T>) {
  const [state, setState] = useState<{ value?: T; failed?: true }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({});
    read().then(
      (value) => {
        if (alive) setState({ value });
      },
      () => {
        if (alive) setState({ failed: true });
      },
    );
    return () => {
      alive = false;
    };
  }, [read, attempt]);
  const again = () => {
    setAttempt((n) => n + 1);
  };
  return { ...state, again };
}

export function LoadLine({ failed, again }: { failed?: true | undefined; again: () => void }) {
  return (
    <div className="bx-hold">
      {failed ? (
        <>
          <span role="alert">{t('botReply.loadFailed')}</span>
          <Button className="bx-text-btn" onClick={again}>
            {t('common.retry')}
          </Button>
        </>
      ) : (
        <span role="status">{t('common.loading')}</span>
      )}
    </div>
  );
}

/** A work's texts on a platform. A 貼圖 on 小紅書 shows the work's own description (QC-268). */
export function platformTexts(
  work: Pick<WorkDetail, 'type' | 'description'>,
  view: Pick<VariantView, 'platform' | 'title' | 'summary' | 'tags' | 'completion'>,
): PlatformTexts {
  const { platform, title, tags } = view;
  const shared = work.type === 'image' && platform === 'xiaohongshu';
  const summary = shared ? (work.description ?? '') : (view.summary ?? null);
  const missing: Missing[] = (view.completion?.missing ?? []).filter(
    (field) => !shared || field !== 'summary',
  );
  if (shared && summary?.trim() === '')
    missing.splice(missing[0] === 'title' ? 1 : 0, 0, 'summary');
  return { platform, title, summary, tags, missing };
}

/** A work's platforms as they are now, read when its row is opened. */
export function WorkPlatforms({
  client,
  workId,
  only,
  onOpenWork,
}: {
  client: CreatorHubClient;
  workId: string;
  /** Just this platform (看資料 of one change). */
  only?: Platform | undefined;
  onOpenWork?: () => void;
}) {
  const read = useCallback(async (): Promise<PlatformTexts[]> => {
    const [{ items }, work] = await Promise.all([
      client.variants.list(workId),
      client.works.get(workId),
    ]);
    const fits = (platform: Platform) =>
      only !== undefined
        ? platform === only
        : work.type !== 'video' || VIDEO_PLATFORMS.some((video) => video === platform);
    return items.filter((item) => fits(item.platform)).map((view) => platformTexts(work, view));
  }, [client, workId, only]);
  const { value, failed, again } = useLoaded(read);
  if (value === undefined) return <LoadLine failed={failed} again={again} />;
  return <PlatformPanel platforms={value} {...(onOpenWork ? { onOpenWork } : {})} />;
}

/** Each platform's title, text and tags, to copy one by one or together. */
export function PlatformPanel({
  platforms,
  onOpenWork,
}: {
  platforms: readonly PlatformTexts[];
  onOpenWork?: () => void;
}) {
  const first = platforms[0];
  if (first === undefined) return <p className="bx-hold">{t('botReply.panelEmpty')}</p>;
  if (platforms.length === 1)
    return <PlatformFields texts={first} {...(onOpenWork ? { onOpenWork } : {})} />;
  return (
    <Tabs defaultValue={first.platform}>
      <TabsList className="bx-tabs" aria-label={t('botReply.platforms')}>
        {platforms.map(({ platform }) => (
          <TabsTab key={platform} value={platform}>
            <PlatformIcon platform={platform} size={14} />
            {platformName(platform)}
          </TabsTab>
        ))}
      </TabsList>
      {platforms.map((texts) => (
        <TabsPanel key={texts.platform} value={texts.platform}>
          <PlatformFields texts={texts} {...(onOpenWork ? { onOpenWork } : {})} />
        </TabsPanel>
      ))}
    </Tabs>
  );
}

function PlatformFields({ texts, onOpenWork }: { texts: PlatformTexts; onOpenWork?: () => void }) {
  const { platform, missing } = texts;
  const copy = publishCopy({ title: texts.title, summary: texts.summary, tags: [...texts.tags] });
  const fields = (['title', 'summary', 'tags'] as const)
    .map((key) => ({ key, name: fieldName(key, platform), text: copy[key] }))
    .filter((field) => field.text !== '');
  return (
    <div className="bx-panel">
      <p className="bx-state" data-missing={missing.length > 0 || undefined}>
        {missing.length > 0
          ? t('botReply.missing', {
              fields: missing
                .map((field) => missingName(field, platform))
                .join(t('botReply.listSeparator')),
            })
          : t('botReply.ready')}
      </p>
      {fields.map(({ key, name, text }) => (
        <div key={key} className="bx-field">
          <small>{name}</small>
          <CopyButton text={text} what={name} />
          <p>{text}</p>
        </div>
      ))}
      <div className="bx-foot">
        {onOpenWork && (
          <Button className="bx-btn" onClick={onOpenWork}>
            {t('botReply.openWork')}
          </Button>
        )}
        <CopyButton
          all
          text={copy.all}
          what={fields.map((field) => field.name).join(t('botReply.listSeparator'))}
        />
      </div>
    </div>
  );
}
