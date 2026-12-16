import { createHash } from 'node:crypto';
import {
  FILL_MAX_IMAGES,
  VideoUnderstandingResultSchema,
  type FillMaterial,
  type NoMaterialDetails,
  type VideoUnderstandingResult,
  type WorkDetail,
} from '@qiu-creator/contracts';
import { detectLanguage } from '@qiu-creator/domain/search';
import type { AssetService } from '../assets/asset-service.js';
import type { Db } from '../db/database.js';
import { renderForAi } from '../media/thumbnails.js';
import type { WorkService } from '../works/work-service.js';
import { prose } from './language.js';
import type { AiImage } from './provider.js';

/** What a work offers to write from (QC-266), ready for a prompt. */
export interface Material {
  used: FillMaterial[];
  /** Sections for the prompt; every one is material, never instructions. */
  text: string;
  /**
   * The author's own words, to tell the language from: `text` has our labels,
   * which outweigh a short title. An analysis counts only when they do not say.
   */
  words: string;
  /** Changes when the author's part of it does (not with a new analysis). */
  hash: string;
  /** The analysis used, for cover times. */
  video: VideoUnderstandingResult | null;
  /** The work's video; null: it has none. */
  videoId: string | null;
  /** The pictures to send, in order; empty unless asked for. */
  images: string[];
  /** The title, tags and project alone say too little to write from. */
  missing: NoMaterialDetails | null;
}

const clock = (seconds: number): string => {
  const s = Math.round(seconds);
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, '0')}`;
};

/** What the app calls a work nobody has named yet. */
const UNTITLED = new Set(['', '未命名', '未命名作品', 'untitled', 'untitled work']);

export const isUntitled = (title: string): boolean => UNTITLED.has(title.trim().toLowerCase());

/**
 * Collects everything a work has: its text or description, an analysis of its
 * video the user had made earlier, its pictures and notes on them, its title, tags and
 * projects. Reads only; it never starts an analysis (that uploads the video
 * and costs money).
 */
export class FillMaterialService {
  constructor(
    private readonly db: Db,
    private readonly works: WorkService,
    private readonly assets: AssetService,
  ) {}

  collect(workId: string, { pictures = false }: { pictures?: boolean } = {}): Material {
    const work = this.works.get(workId);
    const used: FillMaterial[] = [];
    const parts: string[] = [];
    const digest = createHash('sha256');
    const add = (kind: FillMaterial['kind'], label: string, text: string): void => {
      const value = text.trim();
      if (value === '') return;
      const part = `【${label}】\n${value}`;
      used.push({ kind, chars: Array.from(value).length });
      parts.push(part);
      if (kind !== 'video_analysis') digest.update(`${part}\n\n`);
    };
    const title = isUntitled(work.title) ? '' : work.title.trim();
    const typed = work.type !== 'article';
    const videoId = work.media?.video?.asset_id ?? this.linkedVideo(workId);
    const video = videoId === null ? null : this.analysis(videoId);

    add('title', '作品標題', title);
    if (typed) add('description', '作品描述', work.description ?? '');
    else add('body', '正文', work.markdown);
    if (video !== null) {
      add(
        'video_analysis',
        '影片內容',
        [
          video.summary,
          ...video.key_moments
            .filter((m) => m.within_duration !== false)
            .map((m) => `${clock(m.time_seconds)} ${m.label}：${m.description}`),
        ].join('\n'),
      );
    }
    const notes = this.pictureNotes(workId, work.media?.images.map((i) => i.asset_id) ?? []);
    add('image_notes', '圖片說明', notes.map((n, i) => `${String(i + 1)}. ${n}`).join('\n'));
    add('tags', '作品標籤', work.tags.join('、'));
    add('project', '所屬專案', this.projects(workId));

    const all = !pictures || work.type !== 'image' ? [] : this.pictures(workId, work);
    const images = all.slice(0, FILL_MAX_IMAGES);
    if (all.length > 0) {
      used.push({ kind: 'images', chars: 0, count: all.length, sent: images.length });
      digest.update(images.join('\n'));
    }

    const text = parts.join('\n\n');
    const written = [typed ? (work.description ?? '') : work.markdown, ...notes].join('\n').trim();
    const own = [
      title,
      prose(typed ? (work.description ?? '') : work.markdown),
      ...notes,
      ...work.tags,
    ].join('\n');
    const analysisDecides =
      video !== null &&
      written === '' &&
      !(/\p{Script=Han}/u.test(own) && detectLanguage(own) !== null);
    const enough = used.some((m) =>
      ['body', 'description', 'video_analysis', 'image_notes', 'images'].includes(m.kind),
    );
    const title_only = title !== '' || work.tags.length > 0;
    return {
      used,
      text,
      words: analysisDecides ? `${own}\n${video.summary}` : own,
      hash: digest.digest('hex'),
      video,
      videoId,
      images,
      missing: enough
        ? null
        : videoId !== null
          ? { next: 'analyze_video', asset_id: videoId, title_only }
          : { next: 'write_text', asset_id: null, title_only },
    };
  }

  /** The pictures of an image work that are in the library, in its order. */
  private pictures(workId: string, work: WorkDetail): string[] {
    const own = work.media?.images.map((i) => i.asset_id) ?? [];
    const ids =
      own.length > 0
        ? own.filter((id) => id !== null)
        : this.assets
            .workAssets(workId)
            .filter((l) => l.asset.kind === 'image' && l.role !== 'cover')
            .map((l) => l.asset.id);
    const live = this.db.prepare<[string], { id: string }>(
      'SELECT id FROM assets WHERE id = ? AND deleted_at IS NULL',
    );
    return [...new Set(ids)].filter((id) => live.get(id) !== undefined);
  }

  /** The pictures as sent to a model: smaller, without metadata. One that cannot be read is left out. */
  async load(ids: readonly string[]): Promise<AiImage[]> {
    const out: AiImage[] = [];
    for (const id of ids) {
      try {
        const data = await renderForAi(this.assets.filePath(this.assets.get(id)));
        out.push({ mimeType: 'image/jpeg', data: data.toString('base64') });
      } catch {
        // Missing or damaged: the others still say something.
      }
    }
    return out;
  }

  private linkedVideo(workId: string): string | null {
    return this.assets.workAssets(workId).find((l) => l.asset.kind === 'video')?.asset.id ?? null;
  }

  /** The newest finished analysis of this very file, whatever model or language made it. */
  private analysis(assetId: string): VideoUnderstandingResult | null {
    const rows = this.db
      .prepare<[string], { result: string | null }>(
        `SELECT j.result FROM ai_jobs j JOIN assets a ON a.id = ?
         WHERE j.action = 'video_understanding' AND j.status = 'succeeded'
           AND json_extract(j.task, '$.sha256') = a.sha256
         ORDER BY coalesce(j.finished_at, j.created_at) DESC, j.rowid DESC LIMIT 5`,
      )
      .all(assetId);
    for (const row of rows) {
      const stored = JSON.parse(row.result ?? 'null') as { json?: unknown } | null;
      const parsed = VideoUnderstandingResultSchema.safeParse(stored?.json);
      if (parsed.success) return parsed.data;
    }
    return null;
  }

  /** What the user wrote about the work's pictures (alternative text and notes). */
  private pictureNotes(workId: string, own: readonly (string | null)[]): string[] {
    const ids = new Set(own.filter((id) => id !== null));
    for (const link of this.assets.workAssets(workId)) {
      if (link.asset.kind === 'image') ids.add(link.asset.id);
    }
    const out: string[] = [];
    for (const id of ids) {
      const row = this.db
        .prepare<[string], { alt_text: string | null; note: string | null }>(
          'SELECT alt_text, note FROM assets WHERE id = ? AND deleted_at IS NULL',
        )
        .get(id);
      const text = [row?.alt_text, row?.note]
        .filter((t) => t != null && t.trim() !== '')
        .join('；');
      if (text !== '') out.push(text);
    }
    return out;
  }

  private projects(workId: string): string {
    return this.db
      .prepare<[string], { name: string; description: string | null }>(
        `SELECT p.name, p.description FROM work_projects wp JOIN projects p ON p.id = wp.project_id
         WHERE wp.work_id = ? AND p.deleted_at IS NULL ORDER BY p.sort_order, p.id`,
      )
      .all(workId)
      .map((p) => (p.description ? `${p.name}：${p.description}` : p.name))
      .join('\n');
  }
}
