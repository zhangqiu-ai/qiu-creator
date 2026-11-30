import { describe, expect, it } from 'vitest';
import { canSaveShell, isShellVersion, resolveShell } from '../src/main/shell.js';

/**
 * QC-161 M2: the v1／v2 shell switch. The packaged app is always v1 and has
 * no switch at all — not through QC_SHELL, not through a saved preference,
 * and the main process refuses to save one — until the 開發總監 makes v2 the
 * default. Development runs read QC_SHELL, then the saved switch, then v1.
 */
describe('shell switch (QC-161 M2)', () => {
  it('is always v1, with no switch, in the packaged app', () => {
    for (const env of [{}, { QC_SHELL: 'v2' }, { QC_SHELL: 'v1' }])
      for (const saved of [null, 'v1', 'v2'] as const)
        expect(resolveShell(true, env, saved)).toEqual({ shell: 'v1', switchable: false });
  });

  it('refuses to save a shell in the packaged app', () => {
    expect(canSaveShell(true, 'v2')).toBe(false);
    expect(canSaveShell(true, 'v1')).toBe(false);
    expect(canSaveShell(false, 'v2')).toBe(true);
    expect(canSaveShell(false, 'v3')).toBe(false);
    expect(canSaveShell(false, null)).toBe(false);
  });

  it('starts development runs in v1, then follows QC_SHELL over the saved switch', () => {
    expect(resolveShell(false, {}, null)).toEqual({ shell: 'v1', switchable: true });
    expect(resolveShell(false, {}, 'v2')).toEqual({ shell: 'v2', switchable: true });
    expect(resolveShell(false, { QC_SHELL: 'v2' }, null)).toEqual({
      shell: 'v2',
      switchable: true,
    });
    expect(resolveShell(false, { QC_SHELL: ' v1 ' }, 'v2')).toEqual({
      shell: 'v1',
      switchable: true,
    });
    // Anything else in QC_SHELL is ignored.
    expect(resolveShell(false, { QC_SHELL: 'new' }, null).shell).toBe('v1');
  });

  it('only knows v1 and v2', () => {
    expect(isShellVersion('v1')).toBe(true);
    expect(isShellVersion('v2')).toBe(true);
    expect(isShellVersion('V2')).toBe(false);
    expect(isShellVersion(2)).toBe(false);
  });
});
