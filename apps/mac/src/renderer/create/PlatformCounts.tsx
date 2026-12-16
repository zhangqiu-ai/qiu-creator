import type { Platform } from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { shortPlatform } from '../image-post.js';
import { platformName } from '../publish/PublishData.js';
import { t } from '../i18n.js';
import './create-v2.css';

export interface PlatformLimitCount {
  platform: Platform;
  actual: number;
  limit: number | null;
  over: boolean;
}

/**
 * 創作 (QC-268): how much of each platform's limit is used, quietly, one number per platform; a
 * click goes to that platform in 適配, where its own version is.
 */
export function PlatformCounts({
  counts,
  onOpen,
  label,
}: {
  counts: readonly PlatformLimitCount[];
  onOpen: (platform: Platform) => void;
  label?: string;
}) {
  if (counts.length === 0) return null;
  return (
    <span className="own-counts" role="group" aria-label={label}>
      {counts.map((c) => {
        const tip = t('create.countTip', {
          platform: platformName(c.platform),
          count: c.actual,
          limit: c.limit ?? '—',
        });
        return (
          <button
            key={c.platform}
            type="button"
            className={c.over ? 'own-count own-count--over num' : 'own-count num'}
            title={tip}
            // The name v1's chips have: 「視頻號 18/16」.
            aria-label={`${shortPlatform(c.platform)} ${String(c.actual)}${c.limit === null ? '' : `/${String(c.limit)}`}`}
            onClick={() => {
              onOpen(c.platform);
            }}
          >
            <PlatformIcon platform={c.platform} size={13} />
            {c.limit === null ? c.actual : `${String(c.actual)}/${String(c.limit)}`}
          </button>
        );
      })}
    </span>
  );
}
