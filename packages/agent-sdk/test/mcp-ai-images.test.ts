import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AssetRecord,
  ListAssetsResponse,
  SimilarAssetsResponse,
  WorkGeneratedImagesResponse,
} from '@qiu-creator/contracts';
import { buildServer, type CreatorHubServer } from '@qiu-creator/mac-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCreatorHubMcpServer } from '../mcp/index.js';

/** QC-139: agents see where AI-made images came from and a work's generated images. */

const OWNER = 'mcp-ai-images-owner-token-0123456789';
/** Two different 2×2 PNGs (the library dedupes by content). */
const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWMQVDIWVDJmgFAACq4BmbwhqwsAAAAASUVORK5CYII=',
  'base64',
);
const PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWNwCU1zCU1jgFAAG2oD/ST9ke8AAAAASUVORK5CYII=',
  'base64',
);

let home: string;
let server: CreatorHubServer;
let baseUrl: string;
let owner: CreatorHubClient;
const clients: Client[] = [];

beforeEach(async () => {
  // A throwaway CREATORHUB_HOME; never the user's data.
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorhub-mcp-ai-images-'));
  server = await buildServer({
    config: { home, token: OWNER },
    ffprobe: null,
    ffmpeg: null,
    backups: { schedule: false },
  });
  baseUrl = await server.app.listen({ host: '127.0.0.1', port: 0 });
  owner = createClient({ baseUrl, token: OWNER });
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await server.app.close();
  fs.rmSync(home, { recursive: true, force: true });
});

async function agent(): Promise<Client> {
  const token = server.tokens.create({ name: 'mcp agent', scopes: ['read'] });
  const mcp = createCreatorHubMcpServer({ client: createClient({ baseUrl, token: token.secret }) });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const c = new Client({ name: 'ai-images-agent', version: '1.0.0' });
  await c.connect(clientSide);
  clients.push(c);
  return c;
}

async function ok<T>(c: Client, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = (await c.callTool({ name, arguments: args })) as CallToolResult;
  const first = result.content[0];
  const text = first?.type === 'text' ? first.text : '';
  expect(result.isError === true, `${name}: ${text}`).toBe(false);
  return JSON.parse(text) as T;
}

describe('MCP: AI-generated images in the library (QC-139)', () => {
  it('filters AI images, shows their source, and lists a work’s generated images', async () => {
    const work = await owner.works.create({ title: '京都', markdown: '# 京都\n' });
    const made = (await owner.assets.upload({ filename: 'ai.png', data: PNG_A })).asset;
    await owner.assets.upload({ filename: 'mine.png', data: PNG_B });
    // As the image job records it when it finishes.
    server.assets.recordAiSource(made.id, {
      job_id: '00000000-0000-4000-8000-0000000000aa',
      candidate_index: 0,
      work_id: work.id,
      provider: 'new-api',
      model: 'gpt-image-1',
      prompt: '京都的秋天',
      purpose: 'cover',
      platform: 'xiaohongshu',
      aspect_ratio: '3:4',
      generated_at: new Date().toISOString(),
    });
    const c = await agent();
    const ai = await ok<ListAssetsResponse>(c, 'assets_search', { ai_generated: 'true' });
    expect(ai.items.map((a) => a.id)).toEqual([made.id]);
    expect(ai.items[0]?.ai_source).toMatchObject({
      purpose: 'cover',
      platform: 'xiaohongshu',
      model: 'gpt-image-1',
    });
    const rest = await ok<ListAssetsResponse>(c, 'assets_search', { ai_generated: 'false' });
    expect(rest.items.map((a) => a.ai_source)).toEqual([null]);
    const one = await ok<{ asset: AssetRecord }>(c, 'asset_get', { id: made.id });
    expect(one.asset.ai_source?.prompt).toBe('京都的秋天');
    const generated = await ok<WorkGeneratedImagesResponse>(c, 'work_generated_images', {
      id: work.id,
      purpose: 'cover',
      platform: 'xiaohongshu',
    });
    expect(generated.items.map((a) => a.id)).toEqual([made.id]);
    const none = await ok<WorkGeneratedImagesResponse>(c, 'work_generated_images', {
      id: work.id,
      purpose: 'image',
    });
    expect(none.items).toEqual([]);
    // QC-142: the prompt is searchable, and the hit says where it was found.
    await server.assets.search.drain();
    const found = await ok<ListAssetsResponse>(c, 'assets_search', {
      q: '秋天',
      ai_generated: 'true',
    });
    expect(found.items.map((a) => a.id)).toEqual([made.id]);
    expect(found.items[0]?.matches).toEqual([
      { field: 'ai_prompt', snippet: '京都的秋天', highlights: [{ start: 3, end: 5 }] },
    ]);
    expect(found.index).toMatchObject({ state: 'idle', pending: 0 });
    // QC-143: no model downloaded, so 語意相近 is empty and says why.
    expect(found.semantic).toEqual({ items: [], status: 'unavailable' });
    // QC-143 找相似 is a read tool; without the model it says so instead of failing.
    const similar = await ok<SimilarAssetsResponse>(c, 'asset_find_similar', {
      id: made.id,
      limit: 5,
    });
    expect(similar).toEqual({ asset_id: made.id, items: [], status: 'unavailable' });
  });
});
