import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { createClient } from '../../packages/api-client/src/index.js';
import { makeTempHome, startTestServer } from '../../services/mac-server/test/helpers.js';

test('還原舊備份不復活已撤銷手機、通知登記或已忘記的偏好', async () => {
  const home = makeTempHome();
  try {
    const original = await startTestServer({ home });
    const pair = async (device_name: string) => {
      const { code } = await original.client.devices.createPairCode();
      return createClient({ baseUrl: original.baseUrl, token: '' }).devices.pair({
        code,
        platform: 'ios',
        device_name,
      });
    };
    const { token, device_id } = await pair('舊手機');
    const active = await pair('保留的手機');
    try {
      const device = createClient({ baseUrl: original.baseUrl, token: active.token });
      const { items } = await device.memory.apply({
        op: 'remember',
        scope: 'personal',
        content: '標題先提天氣',
      });
      const pref = items[0];
      if (!pref) throw new Error('Missing preference');
      const registration = await device.reminders.apply({
        type: 'register_device',
        environment: 'sandbox',
        token: 'ab'.repeat(32),
      });
      expect(registration.device_registered).toBe(true);
      const backup = await original.client.backups.create();
      await device.memory.apply({ op: 'forget', id: pref.id, revision: pref.revision });
      await original.client.devices.revoke(device_id);
      await original.client.backups.restore(backup.id);
    } finally {
      await original.close();
    }
    const restored = await startTestServer({ home });
    try {
      const old = createClient({ baseUrl: restored.baseUrl, token });
      const current = createClient({ baseUrl: restored.baseUrl, token: active.token });
      await expect(old.memory.list()).rejects.toMatchObject({ status: 401 });
      await expect(
        old.reminders.apply({
          type: 'register_device',
          environment: 'sandbox',
          token: 'bc'.repeat(32),
        }),
      ).rejects.toMatchObject({ status: 401 });
      expect((await current.memory.list()).items).toEqual([]);
      expect((await current.reminders.list()).device_registered).toBe(false);
    } finally {
      await restored.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
