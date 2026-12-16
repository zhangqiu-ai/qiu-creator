import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { AiModelChoice, AiOutputLanguage, AiProviderStatus } from '@qiu-creator/contracts';
import { useCallback, useEffect, useState } from 'react';

export interface AiFillSetup {
  loaded: boolean;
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
export function useAiFillSetup(client: CreatorHubClient, enabled: boolean): AiFillSetup {
  const [loaded, setLoaded] = useState(false);
  const [choice, setChoice] = useState<AiModelChoice | null>(null);
  const [language, setLanguage] = useState<AiOutputLanguage | undefined>(undefined);
  const [status, setStatus] = useState<AiProviderStatus | null>(null);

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
      setLanguage(prefs.output_language);
      setStatus(providers.items.find((p) => p.provider === picked?.provider) ?? null);
    } catch {
      // Offline or not yet allowed: the buttons explain it when pressed.
    } finally {
      setLoaded(true);
    }
  }, [client]);

  useEffect(() => {
    if (enabled) void reload();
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

  return { loaded, choice, language, status, agree, reload };
}
