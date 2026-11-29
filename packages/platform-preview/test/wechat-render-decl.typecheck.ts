/**
 * QC-137: mac-server imports the 公眾號 renderer through a plain-JS
 * re-export with a hand-written declaration
 * (`services/mac-server/src/publishing/wechat-render.d.ts`), so highlight.js's
 * DOM types stay out of the server. This file is only type-checked (never
 * run): the declaration and the real export must be assignable both ways, so
 * a changed signature fails `pnpm typecheck` here.
 */
import type * as Declared from '../../../services/mac-server/src/publishing/wechat-render.js';
import { renderWechatArticle } from '../src/wechat/index.js';

declare const declared: typeof Declared.renderWechatArticle;

/** The real renderer satisfies the declaration… */
export const realAsDeclared: typeof Declared.renderWechatArticle = renderWechatArticle;
/** …and the declaration promises nothing the real one lacks. */
export const declaredAsReal: typeof renderWechatArticle = declared;
