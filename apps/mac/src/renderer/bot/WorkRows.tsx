import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { BotWork, WorkListItem, WorkType } from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useCallback, useContext, useState, type ReactNode } from 'react';
import { workThumbnailUrl } from '../../shared/bridge.js';
import { WORK_STATUS, WORK_TYPE } from '../format.js';
import { Icon } from '../Icon.js';
import { t } from '../i18n.js';
import { clock } from './when.js';
import { ProjectsContext } from '../ProjectTags.js';
import { LoadLine, useLoaded, WorkPlatforms } from './WorkPlatforms.js';

/** What a card needs from the window it is in. */
export interface BotHost {
  client: CreatorHubClient;
  openWork: (id: string) => void;
  openHistory: (id: string) => void;
  openBriefSettings?: () => void;
}

/** A longer list starts with this many. */
const FEW = 5;

export function workTitle(work: { title: string }): string {
  return work.title || t('memory.fallback');
}

export function WorkCover({
  work,
}: {
  work: { id: string; type: WorkType; cover: BotWork['cover'] };
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const version = work.cover?.version;
  return (
    <span className="bx-cover">
      {version !== undefined && broken !== version ? (
        <img
          src={workThumbnailUrl(work.id, version)}
          alt=""
          draggable={false}
          onError={() => {
            setBroken(version);
          }}
        />
      ) : (
        <Icon name={WORK_TYPE[work.type].icon} size={18} />
      )}
    </span>
  );
}

/** Title, what it is, and when: only what the library knows. */
export function WorkAbout({ work, show }: { work: BotWork; show: 'published' | 'status' }) {
  return (
    <span className="bx-what">
      <b>{workTitle(work)}</b>
      <small>{[WORK_TYPE[work.type].label, work.project?.name].filter(Boolean).join(' · ')}</small>
      <small>
        {show === 'published' && work.published_at !== null
          ? t('botReply.publishedAt', { when: clock(work.published_at) })
          : `${WORK_STATUS[work.status].label} · ${t('botReply.edited', { when: clock(work.updated_at) })}`}
      </small>
    </span>
  );
}

/** A work; pressing it shows its platform texts where it is. */
export function WorkRow({
  work,
  show,
  host,
  open,
  onOpenChange,
  large = false,
  after,
}: {
  work: BotWork;
  show: 'published' | 'status';
  host: BotHost;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  large?: boolean;
  after?: ReactNode;
}) {
  const about = (
    <>
      <WorkAbout work={work} show={show} />
      <Icon name="chevronDown" size={14} />
    </>
  );
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className={large ? 'bx-big' : 'bx-row'}>
        <WorkCover work={work} />
        {large ? <span className="bx-row">{about}</span> : about}
      </CollapsibleTrigger>
      {after}
      <CollapsiblePanel className="bx-inline">
        <WorkPlatforms
          client={host.client}
          workId={work.id}
          onOpenWork={() => {
            host.openWork(work.id);
          }}
        />
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function WorkList({
  works,
  total = works.length,
  show,
  host,
  after,
}: {
  works: readonly BotWork[];
  /** How many there are when the list carries only some. */
  total?: number;
  show: 'published' | 'status';
  host: BotHost;
  after?: (work: BotWork) => ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const shown = all ? works : works.slice(0, FEW);
  return (
    <>
      <ul aria-label={t('botReply.works')}>
        {shown.map((work) => (
          <li key={work.id}>
            <WorkRow
              work={work}
              show={show}
              host={host}
              open={open === work.id}
              onOpenChange={(next) => {
                setOpen(next ? work.id : null);
              }}
              after={after?.(work)}
            />
          </li>
        ))}
      </ul>
      {all && total > works.length && (
        <p className="bx-hold">{t('botReply.shownOf', { shown: works.length, total })}</p>
      )}
      {works.length > FEW && (
        <Button
          className="bx-row bx-more"
          aria-expanded={all}
          onClick={() => {
            setAll(!all);
          }}
        >
          {all ? t('botReply.showLess') : t('botReply.seeAll', { count: total })}
        </Button>
      )}
    </>
  );
}

function listed(item: WorkListItem, project: BotWork['project']): BotWork {
  return {
    id: item.id,
    title: item.title,
    type: item.type,
    status: item.status,
    cover: item.card_image ? { version: item.card_image.version } : null,
    project,
    published_at: null,
    updated_at: item.updated_at,
  };
}

/** The works behind a group or a project, read when it is opened. */
export function WorksById({
  ids,
  total,
  host,
}: {
  ids: readonly string[];
  total: number;
  host: BotHost;
}) {
  const projects = useContext(ProjectsContext);
  const key = ids.join(',');
  const read = useCallback(async () => {
    if (key === '') return [];
    const page = await host.client.works.list({ ids: key.split(',') });
    const named = projects?.getSnapshot().projects ?? [];
    return page.items.map((item) => {
      const project = named.find((entry) => item.project_ids?.includes(entry.id));
      return listed(item, project ? { id: project.id, name: project.name } : null);
    });
  }, [host.client, key, projects]);
  const { value, failed, again } = useLoaded(read);
  if (value === undefined) return <LoadLine failed={failed} again={again} />;
  if (value.length === 0) return <p className="bx-hold">{t('botReply.never')}</p>;
  return <WorkList works={value} total={total} show="status" host={host} />;
}
