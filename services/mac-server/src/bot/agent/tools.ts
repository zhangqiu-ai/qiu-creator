import { READ_TOOLS } from './read-tools.js';
import type { Tool } from './tool.js';
import { WRITE_TOOLS } from './write-tools.js';

/** Everything the Bot can do. What is not here it does not do. */
export const TOOLS: readonly Tool[] = [...READ_TOOLS, ...WRITE_TOOLS];
/** Talking on the home page changes nothing. */
export const HOME_TOOLS: readonly Tool[] = READ_TOOLS;

/**
 * MCP tools intentionally excluded from the in-process Creator Bot.
 * Every MCP tool in `packages/agent-sdk/mcp/tools.ts` must either appear in a
 * Bot tool's `covers` array or be justified here (enforced by `bot-mcp-coverage.test.ts`).
 */
export const BOT_MCP_EXCLUDED: Readonly<Record<string, string>> = {
  server_status:
    'External MCP connection health and capability probe; the Bot runs in-process inside mac-server.',
  changes_since:
    'Incremental sync cursor for external agents polling over HTTP; the Bot queries SQLite directly.',
  work_conversation_get:
    'External-agent read of a work conversation log; the Bot already holds its own conversation history and memory.',
  asset_upload_file:
    'Uploads a local file path from an external client; the Bot has no arbitrary host filesystem upload tool.',
  asset_import_url:
    'Downloads a remote URL into the asset library; external network fetching is outside QC-287 Bot scope.',
  work_propose_edit:
    'Legacy external-agent edit proposal flow; Bot writes directly with revision snapshots and one-click undo.',
  proposals_list:
    'Lists legacy external-agent edit proposals; Bot writes directly with snapshots and undo instead.',
  proposal_get:
    'Reads a legacy external-agent edit proposal; Bot writes directly with snapshots and undo instead.',
  agent_status_report:
    'External-agent presence heartbeat for the sidebar indicator; Bot streams its own turn state via bot_tasks.',
};
