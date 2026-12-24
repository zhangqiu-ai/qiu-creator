import { setTimeout as delay } from 'node:timers/promises';
import type { WebContents } from 'electron';
import type { DraftPhase } from '../shared/draft-browser.js';
import type { DraftMaterial } from './draft-material.js';

export interface DraftDriver {
  readonly testOrigin?: string;
  run<T, A = undefined>(fn: (arg: A) => T, arg?: A): Promise<T>;
  files(selector: string, paths: string[]): Promise<void>;
  insert(selector: string, text: string): Promise<void>;
  hover(selector: string): Promise<void>;
  wait(fn: () => Promise<boolean>, timeoutMs?: number): Promise<boolean>;
  progress(phase: Extract<DraftPhase, 'uploading' | 'filling' | 'saving' | 'checking'>): void;
  beforeSave(): Promise<void>;
  cdp<T>(method: string, params: Record<string, unknown>): Promise<T>;
}

// These callbacks are application code, never supplied by the renderer or guest.
export async function isolated<T, A = undefined>(
  web: WebContents,
  fn: (arg: A) => T,
  arg?: A,
): Promise<T> {
  const code =
    '(' + fn.toString() + ')(' + (arg === undefined ? 'undefined' : JSON.stringify(arg)) + ')';
  return web.executeJavaScriptInIsolatedWorld(1001, [{ code }]) as Promise<T>;
}

const methods = new Set([
  'DOM.getDocument',
  'DOM.querySelectorAll',
  'DOM.describeNode',
  'DOM.resolveNode',
  'Runtime.callFunctionOn',
  'Runtime.releaseObject',
  'Page.getFrameTree',
  'Page.createIsolatedWorld',
]);

export function makeDriver(
  web: WebContents,
  material: DraftMaterial,
  guard: () => void,
  progress: DraftDriver['progress'],
  commit: () => Promise<void>,
  testOrigin?: string,
): DraftDriver {
  const allowed = new Set([...material.images, material.cover].filter((s): s is string => !!s));
  const checked = async <T>(task: () => Promise<T>) => {
    guard();
    const value = await task();
    guard();
    return value;
  };
  function send<T>(method: string, params: Record<string, unknown>) {
    return checked(() => web.debugger.sendCommand(method, params) as Promise<T>);
  }
  const driver: DraftDriver = {
    testOrigin,
    run: (fn, arg) => checked(() => isolated(web, fn, arg)),
    cdp(method, params) {
      if (!methods.has(method)) throw Error('editor');
      return send(method, params);
    },
    async files(selector, paths) {
      if (!paths.length || !paths.every((p) => allowed.has(p))) throw Error('material');
      await checked(() => material.verify());
      const { root } = await send<{ root: { nodeId: number } }>('DOM.getDocument', { depth: 0 });
      const { nodeIds } = await send<{ nodeIds: number[] }>('DOM.querySelectorAll', {
        nodeId: root.nodeId,
        selector,
      });
      if (
        nodeIds.length !== 1 ||
        !(await driver.run(
          ({ selector, size }) => {
            const f = document.querySelector(selector);
            return (
              f instanceof HTMLInputElement &&
              f.type === 'file' &&
              !f.disabled &&
              (size === 1 || f.multiple)
            );
          },
          { selector, size: paths.length },
        ))
      )
        throw Error('editor');
      await send('DOM.setFileInputFiles', { nodeId: nodeIds[0], files: paths });
    },
    async insert(selector, text) {
      if (!text) return;
      const focused = await driver.run((sel) => {
        const list = document.querySelectorAll(sel);
        const el = list[0];
        if (list.length !== 1 || !(el instanceof HTMLElement) || !el.getClientRects().length)
          return false;
        el.focus();
        if (document.activeElement !== el) return false;
        if (el.isContentEditable) {
          const s = document.getSelection();
          if (!s) return false;
          s.selectAllChildren(el);
          s.collapseToEnd();
        } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          if (el.readOnly || el.disabled || el.value) return false;
          el.setSelectionRange(el.value.length, el.value.length);
        } else return false;
        return true;
      }, selector);
      if (!focused) throw Error('editor');
      await checked(() => web.insertText(text));
    },
    async hover(selector) {
      const point = await driver.run((sel) => {
        const candidates = Array.from(document.querySelectorAll(sel)).filter(
          (e) => e.getClientRects().length > 0,
        );
        const el = candidates[0];
        if (!el || candidates.length !== 1) return null;
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        const x = Math.round(r.left + r.width / 2),
          y = Math.round(r.top + r.height / 2);
        return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
      }, selector);
      if (!point) throw Error('cover');
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    },
    async wait(fn, ms = 8000) {
      const end = Date.now() + ms;
      do {
        guard();
        if (await fn()) return true;
        await delay(130);
      } while (Date.now() < end);
      return false;
    },
    progress(phase) {
      guard();
      progress(phase);
    },
    async beforeSave() {
      await checked(() => material.verify());
      await checked(commit);
    },
  };
  return driver;
}
