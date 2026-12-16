import type { CreatorHubClient } from '@qiu-creator/api-client';
import { useEffect, useRef, useState } from 'react';
import { ImageGenSession } from '../ai-images.js';
import { AiProviders, FAILURE_LABEL } from '../ai-session.js';
import { Icon } from '../Icon.js';
import { t } from '../i18n.js';
import type { WorkSession } from '../work-session.js';
import { insertedIndex, PicturePopover, usePictureJob } from './Picture.js';
import { WritingService } from './writing.js';

/** 貼圖's 「AI 生成…」 (QC-268): a picture from words, added after the last one. */
export function PostPicture({
  client,
  workId,
  session,
  offline,
  onAdd,
  onOpenSettings,
}: {
  client: CreatorHubClient;
  workId: string;
  session: WorkSession;
  offline: boolean;
  onAdd: (assetId: string) => void;
  onOpenSettings: () => void;
}) {
  const [made, setMade] = useState<{ images: ImageGenSession; writing: WritingService } | null>(
    null,
  );
  useEffect(() => {
    const providers = new AiProviders(client);
    const images = new ImageGenSession(client, session, providers);
    setMade({ images, writing: new WritingService(client, workId, providers) });
    return () => {
      images.dispose();
    };
  }, [client, session, workId]);
  const [lost, setLost] = useState(false);
  const picture = usePictureJob(made?.images ?? null, (job) => {
    const index = insertedIndex(job);
    const id = job.candidates.find((c) => c.index === index)?.assetId ?? null;
    if (id === null) setLost(true);
    else onAdd(id);
  });
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { job } = picture;
  if (job?.phase === 'generating')
    return (
      <span className="post__drawing" role="status">
        <span className="spin fill-spin" aria-hidden="true" />
        {t('create.postDrawing')}
        <button
          type="button"
          className="link-btn"
          onClick={() => {
            void made?.images.stop(job.key);
          }}
        >
          {t('publish.stop')}
        </button>
      </span>
    );
  const failure =
    job?.phase === 'failed'
      ? job.failure?.code == null
        ? (job.failure?.message ?? t('ai.generateFailed'))
        : FAILURE_LABEL[job.failure.code]
      : lost
        ? t('library.actionFailed')
        : null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn btn--small"
        disabled={offline || made === null}
        onClick={() => {
          setLost(false);
          setOpen(true);
        }}
      >
        <Icon name="spark" size={14} />
        {t('create.postGenerate')}
      </button>
      {failure !== null && (
        <span className="fill-bad" role="alert">
          {t('create.drawFailed', { reason: failure })}
        </span>
      )}
      {open && made !== null && button.current !== null && (
        <PicturePopover
          anchor={button.current}
          images={made.images}
          title={t('create.pictureTitlePost')}
          place={t('create.picturePlacePost')}
          ratio="3:4"
          agree={async () => {
            const p = made.images.snapshot.provider;
            if (p !== null) await made.writing.agree(p);
            await made.images.load();
          }}
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
          onOpenSettings={() => {
            setOpen(false);
            onOpenSettings();
          }}
          onGo={(request) => {
            setOpen(false);
            picture.start(request);
          }}
        />
      )}
    </>
  );
}
