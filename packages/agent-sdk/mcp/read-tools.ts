import {
  ListAssetsQuerySchema,
  SimilarAssetsQuerySchema,
  ListChangesQuerySchema,
  ListWorksQuerySchema,
  PLATFORM_LIMITS,
  PlatformSchema,
  type Platform,
  WorkGeneratedImagesQuerySchema,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import { id, tool, ToolInputError, USER_DATA_NOTE, type McpToolDef } from './define.js';
import { unifiedDiff } from './diff.js';

/** Platform rules: reference limits (warnings only) and how the body is rendered. */
export function platformRules(platform?: Platform) {
  const rules = (p: Platform) => ({
    platform: p,
    ...PLATFORM_LIMITS[p],
    note: 'Reference values from public creator guidance, not verified against the platform; over-limit content is saved and only warned about. Lengths count Unicode code points.',
  });
  return platform === undefined ? PlatformSchema.options.map(rules) : rules(platform);
}

export const READ_TOOLS: readonly McpToolDef[] = [
  tool({
    name: 'server_status',
    group: 'core',
    access: 'any',
    routes: ['GET /api/v1/session'],
    description:
      'CreatorHub server version, this token (owner or agent, name, scopes: read / import / write), text_script (the Chinese script to write works in: the default and project overrides, with the rule), and the MCP tools enabled in this session with whether this token may use each. Call this first.',
    inputSchema: {},
    run: async (client) => {
      const [health, session] = await Promise.all([client.health(), client.session()]);
      return { server: health, token: session };
    },
  }),
  tool({
    name: 'changes_since',
    group: 'core',
    access: 'read',
    routes: ['GET /api/v1/changes'],
    description: `Change log entries (works, assets, projects, jobs) after a sequence number, oldest first. Start with since=0 or the latest_seq you saw; continue with next_since while has_more. Each event has only small hints; read the entity again for details. ${USER_DATA_NOTE}`,
    inputSchema: ListChangesQuerySchema.shape,
    run: (client, args) => client.changes(args),
  }),
  tool({
    name: 'works_search',
    group: 'works',
    access: 'read',
    routes: ['GET /api/v1/works'],
    description: `Find works (articles, image posts, videos). q matches title, tags and body, including Traditional/Simplified Chinese and pinyin; filter by type, status, tag, project_id; scope=trash lists works in 回收站. Returns one page; pass next_cursor as cursor for the next. ${USER_DATA_NOTE}`,
    inputSchema: ListWorksQuerySchema.omit({ ids: true }).shape,
    run: (client, args) => client.works.list(args),
  }),
  tool({
    name: 'work_get',
    group: 'works',
    access: 'read',
    routes: [
      'GET /api/v1/works/:id',
      'GET /api/v1/works/:id/assets',
      'GET /api/v1/works/:id/projects',
    ],
    description: `One work: metadata, its Markdown (front matter included), current_revision_id (needed later as base_revision for edits), linked assets (cover, body, video, in order) and its projects with who put it there (user by hand, an agent, or a rule with score and reasons); work.project_groups gives its group in each project and its episode in a series. ${USER_DATA_NOTE}`,
    inputSchema: {
      id: id('work'),
      include_markdown: z
        .boolean()
        .default(true)
        .describe('false to leave out the Markdown and save context'),
    },
    run: async (client, args) => {
      const [work, assets, projects] = await Promise.all([
        client.works.get(args.id),
        client.workAssets.list(args.id),
        client.projects.workMemberships(args.id),
      ]);
      return {
        // JSON leaves out the undefined Markdown.
        work: args.include_markdown ? work : { ...work, markdown: undefined },
        assets: assets.items,
        projects: projects.items,
      };
    },
  }),
  tool({
    name: 'work_revisions',
    group: 'works',
    access: 'read',
    routes: ['GET /api/v1/works/:id/revisions', 'GET /api/v1/works/:id/revisions/:rid'],
    description: `History of a work, newest first (who changed it: edit, restore, external editor, accepted AI). With revision_id, that one revision including its Markdown. ${USER_DATA_NOTE}`,
    inputSchema: {
      id: id('work'),
      revision_id: id('revision').optional(),
    },
    run: (client, args) =>
      args.revision_id === undefined
        ? client.works.revisions(args.id)
        : client.works.revision(args.id, args.revision_id),
  }),
  tool({
    name: 'work_conversation_get',
    group: 'works',
    access: 'read',
    routes: ['GET /api/v1/works/:id/conversation'],
    description: `The author's 頁間 conversation about a work (the assistant beside the editor), oldest to newest within a page of up to 200 messages; pass before (a seq) to page back while has_more. Each message has its target (a range of the body or a platform field), the command, status, and what a reply wrote (result) or could not write (conflict). Read only: to change the text use work_update_body. ${USER_DATA_NOTE}`,
    inputSchema: {
      id: id('work'),
      before: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    run: (client, args) =>
      client.conversation.list(args.id, {
        ...(args.before === undefined ? {} : { before: args.before }),
        ...(args.limit === undefined ? {} : { limit: args.limit }),
      }),
  }),
  tool({
    name: 'work_diff',
    group: 'works',
    access: 'read',
    routes: ['GET /api/v1/works/:id', 'GET /api/v1/works/:id/revisions/:rid'],
    description: `Unified line diff of a work's Markdown between two revisions (to_revision_id defaults to the current one). ${USER_DATA_NOTE}`,
    inputSchema: {
      id: id('work'),
      from_revision_id: id('revision'),
      to_revision_id: id('revision').optional(),
    },
    run: async (client, args) => {
      const from = await client.works.revision(args.id, args.from_revision_id);
      const to =
        args.to_revision_id === undefined
          ? await client.works.get(args.id).then((w) => ({
              revision_id: w.current_revision_id,
              markdown: w.markdown,
            }))
          : await client.works.revision(args.id, args.to_revision_id);
      const diff = unifiedDiff(from.markdown, to.markdown, {
        from: `revision ${from.revision_id}`,
        to: `revision ${to.revision_id}`,
      });
      return diff === ''
        ? `No differences between ${from.revision_id} and ${to.revision_id}.`
        : diff;
    },
  }),
  tool({
    name: 'assets_search',
    group: 'assets',
    access: 'read',
    routes: ['GET /api/v1/assets'],
    description: `Find assets (images, videos, audio, files) in the library. q searches names, paths, tags, notes, AI image prompts and models, titles of works using the asset, camera, text found in pictures (on-device OCR), video understanding summaries and Markdown text; 繁簡, full-width and case are folded, short fields also match as pinyin. With q, each item has matches (field, snippet, highlights) and the best matches come first; semantic lists up to semantic_limit more images and videos whose pictures are close to q (local model, score 0–1, status unavailable when the user has not downloaded it); index tells how many assets are still waiting to be indexed. Filters: kind, tag, project_id, ai_generated (true: images AI made, with ai_source), referenced (used by a work or platform version), created_from/created_to and taken_from/taken_to (EXIF capture time; dates or timestamps), scope=trash for 回收站; sort=relevance or newest. Paged with limit and offset. ${USER_DATA_NOTE}`,
    inputSchema: ListAssetsQuerySchema.shape,
    run: (client, args) => client.assets.list(args),
  }),
  tool({
    name: 'asset_find_similar',
    group: 'assets',
    access: 'read',
    routes: ['GET /api/v1/assets/:id/similar'],
    description: `Find images and videos whose pictures look like this asset's (找相似), best first, using the local semantic model on the user's Mac (nothing is sent anywhere, nothing is charged). score is a 0–1 similarity for ordering only. Same filters as assets_search (kind, tag, project_id, ai_generated, referenced, created_*, taken_*); 回收站 is never included. status unavailable means the user has not downloaded the model (they do that in the app); indexing means vectors are still being built. ${USER_DATA_NOTE}`,
    inputSchema: { id: id('asset'), ...SimilarAssetsQuerySchema.shape },
    run: (client, { id: assetId, ...query }) => client.assets.similar(assetId, query),
  }),
  tool({
    name: 'asset_get',
    group: 'assets',
    access: 'read',
    routes: [
      'GET /api/v1/assets/:id',
      'GET /api/v1/assets/:id/references',
      'GET /api/v1/assets/:id/works',
    ],
    description: `One asset: metadata (kind, size, dimensions, duration, tags, notes, EXIF capture time and camera, text recognized in a picture: ocr_text and ocr_status), where an AI-made image came from (ai_source), and where it is used (works and platform versions). No file content. ${USER_DATA_NOTE}`,
    inputSchema: { id: id('asset') },
    run: async (client, args) => {
      const [asset, references, works] = await Promise.all([
        client.assets.get(args.id),
        client.assets.references(args.id),
        client.assets.works(args.id),
      ]);
      return { asset, references, works: works.items };
    },
  }),
  tool({
    name: 'work_generated_images',
    group: 'assets',
    access: 'read',
    routes: ['GET /api/v1/works/:id/generated-images'],
    description: `Images AI made for a work (illustrations and covers, per platform), newest first, each with ai_source (model, prompt, purpose, platform, time). Every AI image is kept in the library; scope=trash shows discarded ones. Filter by purpose (image, cover) and platform. ${USER_DATA_NOTE}`,
    inputSchema: { id: id('work'), ...WorkGeneratedImagesQuerySchema.shape },
    run: (client, { id: workId, ...query }) => client.works.generatedImages(workId, query),
  }),
  tool({
    name: 'projects_list',
    group: 'projects',
    access: 'read',
    routes: ['GET /api/v1/projects'],
    description: `All projects in sidebar order, with how many works each has. Projects group works without moving their files; a work can be in several. ${USER_DATA_NOTE}`,
    inputSchema: {},
    run: (client) => client.projects.list(),
  }),
  tool({
    name: 'project_get',
    group: 'projects',
    access: 'read',
    routes: ['GET /api/v1/projects/:id', 'GET /api/v1/projects/:id/summary'],
    description: `One project and its summary (counts by type and status, recent works), with its groups (project.groups: name, ordered for a series, revision, created_by, work_ids in order; works in no group are 未分組). Use works_search with project_id to list its works; each work's project_groups gives its group and episode. ${USER_DATA_NOTE}`,
    inputSchema: { id: id('project') },
    run: async (client, args) => {
      const [project, summary] = await Promise.all([
        client.projects.get(args.id),
        client.projects.summary(args.id),
      ]);
      return { project, summary };
    },
  }),
  tool({
    name: 'variant_checklist',
    group: 'platforms',
    access: 'read',
    routes: ['GET /api/v1/works/:id/variants/:platform/checklist'],
    description: `發布檢查 for one platform of a work, as the user sees it before delivering: one item per field (title, summary, cover, tags, body, images) and, for 公眾號 articles, whether a draft account is connected. level is ok, suggestion (a reference value or an optional field: the user may go on), unverified (a limit with no known source: never present it as the platform's rule) or blocking (a delivery refuses it; blocks lists which, e.g. wechat_draft for 傳到草稿箱). actions lists the platform's deliveries and what blocks each; empty means the platform only has a preview. An item with placeholders still has that many 【待補充：…】 gaps a draft left for the author: only the user knows what goes there, so ask, never fill them in yourself. Fix any other blocking item with variant_update before the user delivers. ${USER_DATA_NOTE}`,
    inputSchema: { id: id('work'), platform: PlatformSchema },
    run: (client, args) => client.variants.checklist(args.id, args.platform),
  }),
  tool({
    name: 'variant_get',
    group: 'platforms',
    access: 'read',
    routes: [
      'GET /api/v1/works/:id/variants',
      'GET /api/v1/works/:id/variants/:platform',
      'GET /api/v1/works/:id/variants/:platform/revisions',
      'GET /api/v1/works/:id/variants/:platform/revisions/:revision',
    ],
    description: `How a work publishes on 小紅書 (xiaohongshu), 公眾號 (wechat_mp), 抖音 (douyin) and 視頻號 (wechat_channels). Title, cover, images and tags follow the work unless overridden (*_source: work or override); the body is always derived from the work (plain text, or Markdown for 公眾號) and is never truncated: warnings say where the platform would cut (body_too_long cut_at, source_offset). revision is the base_revision for variant_update (0 before the first override). completion is n/m 已填 (a title following the work and the work's cover count as filled; over lists fields over the reference limit). field_marks says who set each field: ai, user or agent. For 公眾號, layout_theme_effective is the layout theme the article renders with (layout_theme is its own, or null when it follows the user's last pick; layout_theme_source says which). Without platform, all four. With platform and history=true, the override history; with revision, one past revision. ${USER_DATA_NOTE}`,
    inputSchema: {
      id: id('work'),
      platform: PlatformSchema.optional(),
      history: z.boolean().default(false),
      revision: z.number().int().positive().optional(),
    },
    run: async (client, args) => {
      const platform = args.platform;
      if (platform === undefined) {
        if (args.history || args.revision !== undefined) {
          throw new ToolInputError('history and revision need a platform');
        }
        return client.variants.list(args.id);
      }
      if (args.revision !== undefined) {
        return client.variants.revision(args.id, platform, args.revision);
      }
      const current = await client.variants.get(args.id, platform);
      return args.history
        ? { current, history: (await client.variants.revisions(args.id, platform)).items }
        : current;
    },
  }),
  tool({
    name: 'platform_rules',
    group: 'platforms',
    access: 'any',
    routes: [],
    description:
      'Reference limits per platform (title, body, images, tags) and whether the body is plain text or Markdown. Without platform, all four.',
    inputSchema: { platform: PlatformSchema.optional() },
    run: (_client, args) => Promise.resolve(platformRules(args.platform)),
  }),
];
