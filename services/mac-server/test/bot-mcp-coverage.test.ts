import { describe, expect, it } from 'vitest';
import { TOOLS as MCP_TOOLS } from '../../../packages/agent-sdk/mcp/tools.js';
import { BOT_MCP_EXCLUDED, TOOLS as BOT_TOOLS } from '../src/bot/agent/tools.js';
import { schemaOf } from '../src/bot/agent/tool.js';

describe('Bot <-> MCP 51-tool parity (QC-287)', () => {
  const mcpNames = MCP_TOOLS.map((t) => t.name);
  const mcpSet = new Set(mcpNames);
  const coveredSet = new Set(BOT_TOOLS.flatMap((t) => t.covers));
  const excludedEntries = Object.entries(BOT_MCP_EXCLUDED);
  const excludedSet = new Set(excludedEntries.map(([name]) => name));

  it('covers or explicitly excludes every MCP tool in packages/agent-sdk/mcp/tools.ts', () => {
    expect(mcpNames.length).toBeGreaterThanOrEqual(51);
    const uncovered = mcpNames.filter((name) => !coveredSet.has(name) && !excludedSet.has(name));
    expect(uncovered).toEqual([]);
  });

  it('has no stale keys in BOT_MCP_EXCLUDED, no overlap with covers, and >= 10-char reasons', () => {
    const stale = excludedEntries.map(([name]) => name).filter((name) => !mcpSet.has(name));
    expect(stale).toEqual([]);

    const overlap = excludedEntries.map(([name]) => name).filter((name) => coveredSet.has(name));
    expect(overlap).toEqual([]);

    for (const [name, reason] of excludedEntries) {
      expect(reason.trim().length, `exclusion reason for ${name}`).toBeGreaterThanOrEqual(10);
    }
  });

  it('has no stale MCP names in any Bot tool covers array', () => {
    const staleCovers = [...coveredSet].filter((name) => !mcpSet.has(name));
    expect(staleCovers).toEqual([]);
  });

  it('registers unique Bot tool names with valid schemas', () => {
    const names = BOT_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of BOT_TOOLS) {
      const schema = schemaOf(t, (s) => s);
      expect(schema['type'], t.name).toBe('object');
    }
  });
});
