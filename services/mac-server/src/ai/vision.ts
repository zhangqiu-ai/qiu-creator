import type { AiProvider } from '@qiu-creator/contracts';

/**
 * Models known to take text only. Everything else is sent the pictures: the
 * current models of the three providers all see them, and a New API model
 * under an unknown name is the user's to judge (a refusal comes back as the
 * job's failure).
 */
const TEXT_ONLY: readonly RegExp[] = [
  /^deepseek-(?!vl|ocr)/,
  /^gpt-3\.5/,
  /^(o1-mini|o1-preview|o3-mini)/,
  /^qwen[\d.]*-?(turbo|long|max|coder|math)(?!.*(vl|omni))/,
  /^glm-[\d.]+(?!v)(-(flash|air|plus|airx|flashx))?$/,
  /^moonshot-v1-(?!.*vision)/,
  /^kimi-k2(?![.\d]*\.5)/,
  /^llama-?3(\.1|\.3)?-/,
  /^claude-(2|instant)/,
  /(^|-)(embedding|rerank|tts|whisper)/,
];

/** Whether pictures may be sent to this model (QC-266). */
export function canSeeImages(provider: AiProvider, model: string): boolean {
  // Relays prefix the vendor: `deepseek/deepseek-chat`.
  const name = (provider === 'new-api' ? (model.split('/').at(-1) ?? model) : model).toLowerCase();
  return !TEXT_ONLY.some((pattern) => pattern.test(name));
}
