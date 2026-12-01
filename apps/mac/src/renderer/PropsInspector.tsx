import type { WorkStatus, WorkType } from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select';
import type { ReactNode } from 'react';
import { WORK_STATUS } from './format.js';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import type { ExternalSource } from './mounts.js';

/*
 * 屬性 inspector (QC-161 M3, PT-20261130-003 檢查器 board): what v1 shows in
 * the editor's header row, one per line — 項目 (several), 狀態, 作品標籤 —
 * then 版本 (with the way to 歷史), 類型 and, for a work kept in an outside
 * folder, where it is. Work tags are not the platforms' publishing tags; the
 * note at the foot says so. Changing anything saves as v1 does.
 */

export const STATUS_ORDER: readonly WorkStatus[] = ['drafting', 'in_review', 'ready', 'published'];

const KIND_LABEL: Record<WorkType, Parameters<typeof t>[0]> = {
  article: 'format.typeArticle',
  image: 'format.typeImage',
  video: 'format.typeVideo',
  mixed: 'format.typeMixed',
};

function Row({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div className="v2-props__row">
      <dt className="v2-props__label">
        <Icon name={icon} size={14} />
        {label}
      </dt>
      <dd className="v2-props__value">{children}</dd>
    </div>
  );
}

export function PropsInspector({
  projects,
  status,
  onStatus,
  tags,
  readOnly,
  revision,
  savedAt,
  onHistory,
  kind,
  source,
}: {
  /** The work's projects (ProjectTags: several, searchable, a new one by name). */
  projects: ReactNode;
  status: WorkStatus;
  onStatus: (status: WorkStatus) => void;
  /** The work's own tags (TagEditor). */
  tags: ReactNode;
  readOnly: boolean;
  revision: number | undefined;
  savedAt: string | undefined;
  onHistory: () => void;
  kind: WorkType;
  source: ExternalSource | null;
}) {
  return (
    <aside className="panel v2-props" aria-label={t('workV2.props')}>
      <dl className="v2-props__list">
        <Row icon="folder" label={t('workV2.propsProjects')}>
          {projects}
        </Row>
        <Row icon="circleDashed" label={t('workV2.propsStatus')}>
          <Select
            value={status}
            disabled={readOnly}
            onValueChange={(next) => {
              const s = STATUS_ORDER.find((x) => x === next);
              if (s !== undefined && s !== status) onStatus(s);
            }}
          >
            <SelectTrigger
              className="ui-btn ui-btn--secondary ui-btn--sm v2-props__status"
              aria-label={t('workV2.propsStatus')}
            >
              <SelectValue />
              <Icon name="chevronDown" size={14} />
            </SelectTrigger>
            <SelectContent className="pop" side="bottom" align="start" sideOffset={4}>
              {STATUS_ORDER.map((s) => (
                <SelectItem key={s} value={s} label={WORK_STATUS[s].label} className="pop__item">
                  {WORK_STATUS[s].label}
                  <SelectItemIndicator className="v2-edtb__check">
                    <Icon name="check" size={14} />
                  </SelectItemIndicator>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <Row icon="tag" label={t('workV2.propsTags')}>
          {tags}
        </Row>
        <Row icon="history" label={t('workV2.propsVersion')}>
          <span className="v2-props__version">
            {revision !== undefined && <span className="num">r{revision}</span>}
            {savedAt !== undefined && <span className="num">{savedAt}</span>}
            <Button className="v2-props__link" onClick={onHistory}>
              {t('workV2.propsSeeHistory')}
            </Button>
          </span>
        </Row>
        <Row icon="doc" label={t('workV2.propsKind')}>
          {t(KIND_LABEL[kind])}
        </Row>
        {source !== null && (
          <Row icon="folder" label={t('workV2.propsSource')}>
            <span className="v2-props__source" title={source.file ?? undefined}>
              {source.label}
              {source.folder !== null && <span className="mono">{source.folder}</span>}
            </span>
          </Row>
        )}
      </dl>
      <p className="v2-props__note">{t('workV2.propsTagsNote')}</p>
    </aside>
  );
}
