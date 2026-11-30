import {
  AssetIdParamsSchema,
  ErrorResponseSchema,
  SemanticModelStatusSchema,
  SimilarAssetsQuerySchema,
  SimilarAssetsResponseSchema,
} from '@qiu-creator/contracts';
import type { AssetService } from '../assets/asset-service.js';
import type { SemanticModelStore } from '../assets/semantic/model-store.js';
import type { App } from '../http/app-type.js';

const errorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
  409: ErrorResponseSchema,
} as const;

/**
 * 語意搜尋 (QC-143): 找相似 and the local model. The model is downloaded,
 * paused and deleted only by the owner (the user, in the app); reading its
 * status and finding similar assets is `read`.
 */
export function registerSemanticRoutes(
  app: App,
  assets: AssetService,
  model: SemanticModelStore,
): void {
  app.get(
    '/api/v1/assets/:id/similar',
    {
      schema: {
        params: AssetIdParamsSchema,
        querystring: SimilarAssetsQuerySchema,
        response: { 200: SimilarAssetsResponseSchema, ...errorResponses },
      },
    },
    (req) => assets.similar(req.params.id, req.query),
  );

  app.get(
    '/api/v1/assets/semantic-model',
    { schema: { response: { 200: SemanticModelStatusSchema, ...errorResponses } } },
    async () => {
      // The consent sheet says whether the download will go through a proxy.
      await model.refreshNetwork();
      return model.status();
    },
  );
  app.post(
    '/api/v1/assets/semantic-model/download',
    { schema: { response: { 202: SemanticModelStatusSchema, ...errorResponses } } },
    async (_req, reply) => {
      await model.refreshNetwork();
      reply.code(202);
      return model.download();
    },
  );
  app.post(
    '/api/v1/assets/semantic-model/pause',
    { schema: { response: { 200: SemanticModelStatusSchema, ...errorResponses } } },
    () => model.pause(),
  );
  app.delete(
    '/api/v1/assets/semantic-model',
    { schema: { response: { 200: SemanticModelStatusSchema, ...errorResponses } } },
    () => model.remove(),
  );
}
