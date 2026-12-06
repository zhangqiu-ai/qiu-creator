import type { AiOutputLanguage, AiProvider } from '@qiu-creator/contracts';
import { useId } from 'react';

export type AiVendor =
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'deepseek'
  | 'qwen'
  | 'kimi'
  | 'zhipu'
  | 'xai'
  | 'doubao'
  | 'meta'
  | 'mistral'
  | 'new-api';

/** Infer the model's real vendor from its model id (crucial for New API relays), falling back to provider. */
export function vendorOf(provider: AiProvider, model?: string): AiVendor {
  const m = (model ?? '').toLowerCase();
  if (m !== '') {
    if (m.includes('gemini') || m.includes('gemma') || m.includes('imagen') || m.includes('veo'))
      return 'gemini';
    if (m.includes('claude')) return 'anthropic';
    if (
      m.includes('gpt') ||
      m.includes('chatgpt') ||
      m.includes('dall-e') ||
      /(?:^|\/|-)o[134](?:-|$)/.test(m)
    )
      return 'openai';
    if (m.includes('deepseek')) return 'deepseek';
    if (m.includes('qwen') || m.includes('qwq')) return 'qwen';
    if (m.includes('kimi') || m.includes('moonshot')) return 'kimi';
    if (m.includes('glm')) return 'zhipu';
    if (m.includes('grok')) return 'xai';
    if (m.includes('doubao') || m.includes('seed')) return 'doubao';
    if (m.includes('llama')) return 'meta';
    if (m.includes('mistral') || m.includes('mixtral') || m.includes('codestral')) return 'mistral';
  }
  return provider;
}

/** Authentic brand mark for AI providers and individual models (QC-220). */
export function AiBrandIcon({
  provider,
  model,
  size = 16,
}: {
  provider: AiProvider;
  model?: string;
  size?: number;
}) {
  const gid = useId();
  const vendor = vendorOf(provider, model);

  switch (vendor) {
    case 'gemini':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gid} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1BA1E3" />
              <stop offset="45%" stopColor="#5489D6" />
              <stop offset="78%" stopColor="#9B72CB" />
              <stop offset="100%" stopColor="#D96570" />
            </linearGradient>
          </defs>
          <path
            d="M12 1.5C12.3 7.3 16.7 11.7 22.5 12C16.7 12.3 12.3 16.7 12 22.5C11.7 16.7 7.3 12.3 1.5 12C7.3 11.7 11.7 7.3 12 1.5Z"
            fill={`url(#${gid})`}
          />
        </svg>
      );

    case 'anthropic':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <g stroke="#D97757" strokeWidth="2.1" strokeLinecap="round">
            <line x1="12" y1="2.5" x2="12" y2="21.5" />
            <line x1="2.5" y1="12" x2="21.5" y2="12" />
            <line x1="5.3" y1="5.3" x2="18.7" y2="18.7" />
            <line x1="18.7" y1="5.3" x2="5.3" y2="18.7" />
            <line x1="7.2" y1="3.4" x2="16.8" y2="20.6" />
            <line x1="20.6" y1="7.2" x2="3.4" y2="16.8" />
          </g>
          <circle cx="12" cy="12" r="2.2" fill="#D97757" />
        </svg>
      );

    case 'openai':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <rect width="24" height="24" rx="6" fill="#10A37F" />
          <path
            d="M12 5.4a3.3 3.3 0 0 1 3.1 2.2 3.3 3.3 0 0 1 2.6 4.7 3.3 3.3 0 0 1-1.4 4.5 3.3 3.3 0 0 1-4.3 1.8 3.3 3.3 0 0 1-4.3-1.8 3.3 3.3 0 0 1-1.4-4.5 3.3 3.3 0 0 1 2.6-4.7A3.3 3.3 0 0 1 12 5.4Z"
            stroke="#fff"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <polygon
            points="12,8.8 14.8,10.4 14.8,13.6 12,15.2 9.2,13.6 9.2,10.4"
            stroke="#fff"
            strokeWidth="1.35"
            fill="none"
          />
        </svg>
      );

    case 'deepseek':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gid} x1="2" y1="4" x2="22" y2="20" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4D6BFE" />
              <stop offset="100%" stopColor="#2E4AE8" />
            </linearGradient>
          </defs>
          <path
            d="M20.6 9.4c-.6-2.4-2.8-3.8-5.1-3.3-.9.2-1.7.7-2.4 1.3-.7-.2-1.5-.3-2.3-.2-3.4.3-6.1 2.8-6.6 6-.3 1.7.2 3.4 1.2 4.7 1.4 1.7 3.7 2.6 6.2 2.4 3.8-.3 6.9-2.8 7.8-6.3.3-1.1.4-2.2 1.2-3.1.4-.4.2-1.1 0-1.5Z"
            fill={`url(#${gid})`}
          />
          <path
            d="M4.2 12.2c-1-.7-1.9-1.7-2.2-2.9.9.2 1.9.6 2.7 1.2"
            stroke="#4D6BFE"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="15.4" cy="11.6" r="1.25" fill="#fff" />
        </svg>
      );

    case 'qwen':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gid} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#615CED" />
              <stop offset="100%" stopColor="#3B82F6" />
            </linearGradient>
          </defs>
          <path
            d="M12 2.5 15.2 8.8 21.5 12 15.2 15.2 12 21.5 8.8 15.2 2.5 12 8.8 8.8Z"
            fill={`url(#${gid})`}
          />
          <circle cx="12" cy="12" r="2.8" fill="#fff" />
        </svg>
      );

    case 'kimi':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <rect width="24" height="24" rx="6" fill="#18181B" />
          <path d="M15.8 15.6A6 6 0 0 1 8.4 8.2a6 6 0 1 0 7.4 7.4Z" fill="#fff" />
          <circle cx="16.4" cy="7.6" r="1.5" fill="#60A5FA" />
        </svg>
      );

    case 'zhipu':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <rect width="24" height="24" rx="6" fill="#3859FF" />
          <path
            d="M7 8h10l-10 8h10"
            stroke="#fff"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'xai':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <rect width="24" height="24" rx="6" fill="#111827" />
          <path
            d="M7 17 17 7M8 7l3.2 4.2M12.8 12.8 16 17"
            stroke="#fff"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'doubao':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" fill="#3370FF" />
          <circle cx="9.2" cy="11" r="1.5" fill="#fff" />
          <circle cx="14.8" cy="11" r="1.5" fill="#fff" />
          <path
            d="M9.5 15c1.5 1.2 3.5 1.2 5 0"
            stroke="#fff"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'meta':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4 15.5C4 11 6.5 7 9.2 7c2 0 3.2 2 4.8 5 1.6 3 2.8 5 4.8 5 1.7 0 2.7-1.4 2.7-3.5C21.5 9.8 19.3 7 16.8 7c-2 0-3.3 1.9-4.8 4.8"
            stroke="#0668E1"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'mistral':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="4" height="4" fill="#FACC15" />
          <rect x="17" y="5" width="4" height="4" fill="#FACC15" />
          <rect x="3" y="9" width="8" height="4" fill="#FB923C" />
          <rect x="13" y="9" width="8" height="4" fill="#FB923C" />
          <rect x="3" y="13" width="18" height="4" fill="#F97316" />
          <rect x="3" y="17" width="4" height="3" fill="#EF4444" />
          <rect x="10" y="17" width="4" height="3" fill="#EF4444" />
          <rect x="17" y="17" width="4" height="3" fill="#EF4444" />
        </svg>
      );

    case 'new-api':
      return (
        <svg
          className="ai-brand"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gid} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#6366F1" />
              <stop offset="100%" stopColor="#8B5CF6" />
            </linearGradient>
          </defs>
          <rect width="24" height="24" rx="6" fill={`url(#${gid})`} />
          <circle cx="12" cy="7.5" r="2" fill="#fff" />
          <circle cx="7.5" cy="15.5" r="2" fill="#fff" />
          <circle cx="16.5" cy="15.5" r="2" fill="#fff" />
          <path
            d="M12 9.5v2.5m0 0-3.2 2.4m3.2-2.4 3.2 2.4"
            stroke="#fff"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

/** Crisp visual icon for each output language option (QC-220). */
export function LanguageIcon({ lang, size = 16 }: { lang: AiOutputLanguage; size?: number }) {
  if (lang === 'follow') {
    return (
      <svg
        className="ai-lang-ico"
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <rect width="20" height="20" rx="5" fill="color-mix(in srgb, #6366F1 14%, transparent)" />
        <path
          d="M10 3.5c.3 3.4 2.1 5.2 5.5 5.5-3.4.3-5.2 2.1-5.5 5.5-.3-3.4-2.1-5.2-5.5-5.5 3.4-.3 5.2-2.1 5.5-5.5Z"
          fill="#6366F1"
        />
      </svg>
    );
  }
  const spec =
    lang === 'zh-Hans'
      ? { glyph: '\u7B80', fg: '#E11D48', bg: 'color-mix(in srgb, #E11D48 12%, transparent)' }
      : lang === 'zh-Hant'
        ? { glyph: '\u7E41', fg: '#D97706', bg: 'color-mix(in srgb, #D97706 13%, transparent)' }
        : { glyph: 'En', fg: '#2563EB', bg: 'color-mix(in srgb, #2563EB 12%, transparent)' };
  return (
    <span
      className="ai-lang-badge"
      style={{ width: size, height: size, color: spec.fg, background: spec.bg }}
      aria-hidden="true"
    >
      {spec.glyph}
    </span>
  );
}
