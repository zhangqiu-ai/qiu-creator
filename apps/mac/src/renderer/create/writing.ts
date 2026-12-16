import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { AiModelChoice, AiProviderStatus, RewriteRequest } from '@qiu-creator/contracts';
import { interfaceLanguage } from '../ai-library.js';
import { pickService, serviceAgreed, type AiProviders } from '../ai-session.js';
import type { FillService } from '../publish/extract-session.js';

/** 起草's lengths, in characters: what the service aims for, not a limit. */
export const DRAFT_LENGTHS = { short: 300, medium: 800, long: 1500 } as const;
export type DraftLength = keyof typeof DRAFT_LENGTHS;
/** How much more 接著往下寫 asks for. */
export const GO_ON_CHARS = 500;

/** What an AI draft left for the person to fill in (「【待補充：…】」), in either script. */
export function gapsLeft(markdown: string): number {
  return markdown.match(/\u3010\u5f85[\u88dc\u8865]\u5145[^\u3011\n]*\u3011/g)?.length ?? 0;
}

/** What is asked of a rewrite, without who it goes to. */
export type WritingAsk = Omit<RewriteRequest, 'provider' | 'model' | 'interface_language'>;

/**
 * Who 創作's writing goes to, its notice and its cost (QC-268): as a fill's, for the rewrite model.
 * Nothing is sent to a service before its notice was agreed to.
 */
export class WritingService {
  constructor(
    private readonly client: CreatorHubClient,
    private readonly workId: string,
    private readonly providers: AiProviders,
  ) {}

  /** The service the chosen model is of; null: no key at all. Throws when the service is away. */
  async load(model: AiModelChoice | null, fresh = false): Promise<FillService | null> {
    if (fresh) this.providers.invalidate();
    const found = pickService(await this.providers.list(), model?.provider ?? null);
    return found === null
      ? null
      : {
          provider: found,
          model:
            model?.provider === found.provider && model.model !== ''
              ? model.model
              : found.text_model,
          agreed: found.ready,
        };
  }

  /** 同意: the notice as it was shown. */
  async agree(provider: AiProviderStatus): Promise<void> {
    const { version, credential_id: credential } = provider.notice;
    await this.client.ai.consent(provider.provider, version, credential);
    this.providers.invalidate();
    serviceAgreed();
  }

  /** The most `ask` can cost in US$; null when it cannot be told. */
  async cost(ask: WritingAsk, service: FillService): Promise<number | null> {
    try {
      const { estimate } = await this.client.ai.estimateRewrite(this.workId, {
        ...ask,
        provider: service.provider.provider,
        ...(service.model === '' ? {} : { model: service.model }),
        interface_language: interfaceLanguage(),
      });
      return estimate.max_cost_usd;
    } catch {
      return null;
    }
  }
}
