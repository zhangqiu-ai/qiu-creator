import {
  MemoryStateSchema,
  MemoryReviewsSchema,
  MemoryReviewSchema,
  MemoryReviewResultSchema,
  MemoryUsesSchema,
  type MemoryAction,
  type MemoryReviewAction,
  type MemoryReviewQuery,
} from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';
export function createMemoryApi(ctx: Ctx) {
  const url = '/api/v1/memory';
  const reviewUrl = (id: string) => url + '/reviews/' + encodeURIComponent(id);
  return {
    list: () => call(ctx, MemoryStateSchema, 'GET', url),
    apply: (input: MemoryAction) => call(ctx, MemoryStateSchema, 'POST', url, input),
    reviews: (query: MemoryReviewQuery = {}) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries<string | number | undefined>(query)) {
        if (value !== undefined) params.set(key, String(value));
      }
      return call(
        ctx,
        MemoryReviewsSchema,
        'GET',
        url + '/reviews' + (params.size ? '?' + params.toString() : ''),
      );
    },
    review: (id: string) => call(ctx, MemoryReviewSchema, 'GET', reviewUrl(id)),
    resolve: (id: string, input: MemoryReviewAction) =>
      call(ctx, MemoryReviewResultSchema, 'POST', reviewUrl(id) + '/resolve', input),
    uses: (turnId: string) =>
      call(ctx, MemoryUsesSchema, 'GET', url + '/uses/' + encodeURIComponent(turnId)),
  };
}
