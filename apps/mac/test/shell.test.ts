import { describe, expect, it } from 'vitest';
import { canSaveShell, isShellVersion, resolveShell } from '../src/main/shell.js';
import { devToolsShown } from '../src/renderer/shell.js';

/**
 * QC-161 M7: v2 is the default, packaged or not; the saved choice
 * (設定 › 關於 「使用舊版介面」) wins, then QC_SHELL, then v2.
 */
describe('shell choice (QC-161 M7)', () => {
  it('starts in v2, packaged or not', () => {
    expect(resolveShell(true, {}, null)).toEqual({ shell: 'v2', development: false });
    expect(resolveShell(false, {}, null)).toEqual({ shell: 'v2', development: true });
  });

  it('keeps the saved choice over QC_SHELL, in the packaged app too', () => {
    expect(resolveShell(true, {}, 'v1').shell).toBe('v1');
    expect(resolveShell(true, { QC_SHELL: 'v2' }, 'v1').shell).toBe('v1');
    expect(resolveShell(false, { QC_SHELL: 'v1' }, 'v2').shell).toBe('v2');
  });

  it('starts where QC_SHELL says when nothing is saved (the e2e lanes)', () => {
    expect(resolveShell(true, { QC_SHELL: 'v1' }, null).shell).toBe('v1');
    expect(resolveShell(false, { QC_SHELL: ' v1 ' }, null).shell).toBe('v1');
    // Anything else in QC_SHELL is ignored.
    expect(resolveShell(false, { QC_SHELL: 'new' }, null).shell).toBe('v2');
  });

  it('saves only v1 and v2', () => {
    expect(canSaveShell('v1')).toBe(true);
    expect(canSaveShell('v2')).toBe(true);
    expect(canSaveShell('v3')).toBe(false);
    expect(canSaveShell(null)).toBe(false);
  });

  it('only knows v1 and v2', () => {
    expect(isShellVersion('v1')).toBe(true);
    expect(isShellVersion('v2')).toBe(true);
    expect(isShellVersion('V2')).toBe(false);
    expect(isShellVersion(2)).toBe(false);
  });

  it('shows 元件總覽 and the token sample in development v2 only, never in the packaged app', () => {
    expect(devToolsShown(resolveShell(false, {}, null))).toBe(true);
    expect(devToolsShown(resolveShell(true, {}, null))).toBe(false);
    expect(devToolsShown(resolveShell(true, { QC_SHELL: 'v2' }, 'v2'))).toBe(false);
    expect(devToolsShown(resolveShell(false, {}, 'v1'))).toBe(false);
  });
});
