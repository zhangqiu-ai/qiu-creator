import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type { AiModelChoice, AiOutputLanguage, AiProviderStatus } from '@qiu-creator/contracts';
import { supportFromProbe } from './aiFill.ts';
import { AppState } from 'react-native';
import { useCallback, useEffect, useState } from 'react';

/**
 * Whether the Mac understands the new fill requests. A Mac from before QC-266
 * answers the estimate route with 404 and would rewrite fields the user wrote
 * (it ignores `targets` and `only_empty`), so the phone must not send to it.
 */
export type FillSupport = 'unknown' | 'yes' | 'no';

export interface AiFillSetup {
  loaded: boolean;
  support: FillSupport;
  choice: AiModelChoice | null;
  language: AiOutputLanguage | undefined;
  /** The chosen provider's status, with its notice and whether it was confirmed. */
  status: AiProviderStatus | null;
  /** Agree to the displayed notice; the phone can agree, never withdraw. */
  agree: () => Promise<boolean>;
  reload: () => Promise<void>;
}

/**
 * Which model the AI buttons use and whether its provider may be sent to yet
 * (QC-274). The model is the one last used for rewriting, else the default;
 * the notice is asked once per provider, never again once confirmed.
 */
export function useAiFillSetup(
  client: CreatorHubClient,
  enabled: boolean,
  workIdForProbe: string,
  online: boolean,
): AiFillSetup {
  const [loaded, setLoaded] = useState(false);
  const [choice, setChoice] = useState<AiModelChoice | null>(null);
  const [language, setLanguage] = useState<AiOutputLanguage | undefined>(undefined);
  const [status, setStatus] = useState<AiProviderStatus | null>(null);
  const [support, setSupport] = useState<FillSupport>('unknown');

  const reload = useCallback(async () => {
    try {
      const [models, prefs, providers] = await Promise.all([
        client.ai.models('chat'),
        client.ai.preferences(),
        client.ai.providers(),
      ]);
      const remembered = prefs.last_models.rewrite ?? prefs.last_models.suggestions ?? null;
      const fallback = models.items.find((m) => m.default) ?? models.items[0] ?? null;
      // Before the first consent no provider lists models yet: fall back to the
      // first one with a key, so its notice can be shown and agreed to.
      const keyed = providers.items.find((p) => p.key_configured) ?? null;
      const picked: AiModelChoice | null =
        remembered ??
        (fallback === null
          ? keyed === null
            ? null
            : { provider: keyed.provider, model: keyed.text_model }
          : { provider: fallback.provider, model: fallback.model });
      setChoice(picked);
      if (picked !== null) {
        try {
          await client.ai.estimateExtract(workIdForProbe, {
            platform: 'xiaohongshu',
            fields: ['title'],
            provider: picked.provider,
            model: picked.model,
          });
          setSupport(supportFromProbe({ ok: true }));
        } catch (err) {
          setSupport(
            supportFromProbe({
              ok: false,
              status: err instanceof ApiError ? err.status : null,
              message: err instanceof ApiError ? err.body?.error.message : undefined,
            }),
          );
        }
      }
      setLanguage(prefs.output_language);
      setStatus(providers.items.find((p) => p.provider === picked?.provider) ?? null);
    } catch {
      // Offline or not yet allowed: the buttons explain it when pressed.
    } finally {
      setLoaded(true);
    }
  }, [client, workIdForProbe]);

  // Asked again whenever the screen opens, the connection comes back or the app
  // returns to the foreground, so a Mac updated meanwhile is noticed.
  useEffect(() => {
    if (enabled && online) void reload();
  }, [enabled, online, reload]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && enabled) void reload();
    });
    return () => {
      sub.remove();
    };
  }, [enabled, reload]);

  const agree = useCallback(async (): Promise<boolean> => {
    if (status === null) return false;
    try {
      const next = await client.ai.consent(
        status.provider,
        status.notice.version,
        status.notice.credential_id,
      );
      setStatus(next);
      return true;
    } catch {
      return false;
    }
  }, [client, status]);

  return { loaded, support, choice, language, status, agree, reload };
}
