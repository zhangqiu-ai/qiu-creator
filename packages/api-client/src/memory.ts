import { MemoryStateSchema, type MemoryAction } from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';
export function createMemoryApi(ctx: Ctx) {
  const url = '/api/v1/memory';
  return {
    list: () => call(ctx, MemoryStateSchema, 'GET', url),
    apply: (input: MemoryAction) => call(ctx, MemoryStateSchema, 'POST', url, input),
  };
}
