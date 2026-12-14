import type { ColorScheme } from '@qiu-creator/design-tokens';

/**
 * The conversation pages' colours (Home and Bot), measured from the iOS
 * reference screens in docs/design/mobile/bot-parity/ref: a pure white or
 * black page, grey assistant bubbles, a bright blue author bubble in both
 * modes, and white or dark glass for the floating controls.
 */
export interface ChatPalette {
  canvas: string;
  assistantBubble: string;
  assistantText: string;
  authorBubble: string;
  authorText: string;
  timestamp: string;
  /** Floating glass controls: header buttons, the composer, the return-to-latest button. */
  glass: string;
  glassBorder: string;
  glassShadowOpacity: number;
  /** The composer's send button once there is text (black in light, white in dark). */
  send: string;
  sendIcon: string;
  placeholder: string;
  icon: string;
}

export const CHAT_PALETTES: Readonly<Record<ColorScheme, ChatPalette>> = {
  light: {
    canvas: '#FFFFFF',
    assistantBubble: '#F4F4F4',
    assistantText: '#0D0D0D',
    authorBubble: '#02A8FF',
    authorText: '#FFFFFF',
    timestamp: '#8E8E93',
    glass: 'rgba(255, 255, 255, 0.82)',
    glassBorder: 'rgba(0, 0, 0, 0.08)',
    glassShadowOpacity: 0.08,
    send: '#0D0D0D',
    sendIcon: '#FFFFFF',
    placeholder: '#8E8E93',
    icon: '#0D0D0D',
  },
  dark: {
    canvas: '#000000',
    assistantBubble: '#212121',
    assistantText: '#FFFFFF',
    authorBubble: '#02A6FC',
    authorText: '#FFFFFF',
    timestamp: '#98989F',
    glass: 'rgba(40, 40, 40, 0.7)',
    glassBorder: 'rgba(255, 255, 255, 0.1)',
    glassShadowOpacity: 0.32,
    send: '#FFFFFF',
    sendIcon: '#0D0D0D',
    placeholder: '#98989F',
    icon: '#FFFFFF',
  },
};

export function chatPalette(isDark: boolean): ChatPalette {
  return CHAT_PALETTES[isDark ? 'dark' : 'light'];
}

/** Sizes shared by the conversation pages (points). */
export const CHAT_METRICS = {
  headerButton: 46,
  /** The header's Bot (the spec's 72pt, made compact on feedback: about 56pt). */
  heroAvatar: 56,
  /** Measured from the reference (the spec's 「約 58」 does not match it). */
  composerHeight: 48,
  composerSideInset: 16,
  returnToLatest: 40,
  /** The return-to-latest button floats this far above the composer. */
  returnToLatestGap: 12,
  bubbleRadius: 28,
  bubbleMaxWidth: '80%',
  bodySize: 19,
  bodyLineHeight: 27,
  timestampSize: 15,
  /** The tab bar's selected pill, measured from the reference. */
  tabPillWidth: 66,
  tabPillHeight: 42,
} as const;
