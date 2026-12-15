import { parseRange } from '@qiu-creator/domain';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { StreamTarget } from '../assets/asset-service.js';
import { errorBody } from './app-type.js';

/** `If-None-Match` compares weakly (RFC 9110 13.1.2). */
function matchesAny(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  if (header.trim() === '*') return true;
  return header.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag);
}

/**
 * Send an opened file with HTTP Range support (200 / 206 / 416). The stream is
 * always bounded to the stat'ed size: an unbounded stream kept keep-alive
 * connections busy after the body was sent (blocking `app.close()`), and the
 * bound keeps Content-Length truthful if the file grows while streaming.
 *
 * With `validate` the answer carries the file's `ETag`, `If-None-Match` may be
 * answered 304, and a `Range` whose `If-Range` names another content gets the
 * whole new file (200) instead of a piece that does not fit.
 */
export function sendRanged(
  req: FastifyRequest,
  reply: FastifyReply,
  target: StreamTarget,
  { validate = false }: { validate?: boolean } = {},
): FastifyReply {
  reply.header('accept-ranges', 'bytes').header('content-type', target.mimeType);
  let rangeHeader = req.headers.range;
  if (validate) {
    reply.header('etag', target.etag);
    if (matchesAny(req.headers['if-none-match'], target.etag)) {
      target.close();
      return reply.code(304).removeHeader('content-type').send();
    }
    // Strong comparison: a weak tag or a date never matches.
    const ifRange = req.headers['if-range'];
    if (ifRange !== undefined && ifRange !== target.etag) rangeHeader = undefined;
  }
  const range = parseRange(rangeHeader, target.size);
  if (range.kind === 'unsatisfiable') {
    target.close();
    return reply
      .code(416)
      .header('content-range', `bytes */${String(target.size)}`)
      .header('content-type', 'application/json; charset=utf-8')
      .send(errorBody('range_not_satisfiable', 'requested range is outside the file'));
  }
  if (range.kind === 'partial') {
    const { start, end } = range.range;
    return reply
      .code(206)
      .header('content-range', `bytes ${String(start)}-${String(end)}/${String(target.size)}`)
      .header('content-length', end - start + 1)
      .send(target.open(start, end));
  }
  if (target.size === 0) {
    target.close();
    return reply.code(200).header('content-length', 0).send(Buffer.alloc(0));
  }
  return reply
    .code(200)
    .header('content-length', target.size)
    .send(target.open(0, target.size - 1));
}
