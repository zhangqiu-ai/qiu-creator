import { mt } from '../i18n/memory';
import { ApiError } from '@qiu-creator/api-client';
import {
  VideoUnderstandingResultSchema,
  type AiModelChoice,
  type AiOutputLanguage,
  type AssetRecord,
  type BotTask,
  type ConversationCommandName,
  type ConversationMessage,
  type ConversationTarget,
  type ConversationVariantField,
  type ConversationWriteResult,
  type Platform as CreatorPlatform,
  type WorkDetail,
  type WorkListItem,
} from '@qiu-creator/contracts';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  ActionSheetIOS,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { parseMarkdownParagraphs } from '../components/AiCompanion';
import { AiImageStudioModal } from '../components/AiImageStudioModal';
import {
  AiModelPickerSheet,
  resolveModelBrand,
  type AiModelError,
  type AiModelItem,
} from '../components/AiModelPickerSheet';
import { BotMascotAvatar } from '../components/BotMascotAvatar';
import { ChatMarkdownText } from '../components/ChatMarkdownText';
import { FloatingGlassButton } from '../components/FloatingGlassButton';
import { InsertAssetModal } from '../components/InsertAssetModal';
import { TAB_BAR_CLEARANCE, tabClearance } from '../components/LiquidGlassTabBar';
import {
  canUseNativeLiquidGlass,
  LiquidGlassView,
  useReduceTransparency,
} from '../components/LiquidGlassView';
import { ProgressiveBlurOverlay } from '../components/ProgressiveBlurOverlay';
import { HomeWelcome } from '../components/HomeWelcome';
import { ChatMemoryControls, Sources, useChatMemory } from '../components/ChatMemoryControls';
import { homeRequest, runHomeRequest, MissingHomeTask } from '../lib/homeChat';
import { BotAction, BotNotices, SharedBotConversation } from '../components/SharedBotConversation';
import { useBotCleanup } from '../components/useBotCleanup';
import { useSharedBot } from '../components/useSharedBot';
import {
  ensureMobileRemindersOnDevice,
  syncLocalRemindersOnDevice,
} from '../lib/mobileReminderRuntime';
import { activeTask, delivery, readTarget, removedMessage } from '../lib/sharedBot';
import { SymbolIcon } from '../components/SymbolIcon';
import { formatWhen, t, useLocale } from '../i18n';
import {
  DEFAULT_COMPOSER_HEIGHT,
  KEYBOARD_COMPOSER_GAP,
  computeKeyboardLift,
  useChatViewport,
} from '../components/useChatViewport';
import { assistantIntent, countArticles, readingStates, type LocalReply } from '../lib/assistant';
import { trashConfirmed, trashDescription, trashFailed } from '../lib/workTrash';
import { requestArticles } from '../lib/articleFilter';
import { loadRecentWorkId, saveRecentWorkId } from '../lib/storage';
import { imageMarkdown } from '../lib/markdown';
import { formatApiError } from '../lib/client';
import { createIdempotencyKey, PLATFORM_ORDER, workStatusLabel } from '../lib/format';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { composerTextAlign, composerTrailing } from '../lib/composerTrailing';
import { useReducedMotion } from '../lib/useReducedMotion';
import { BotWaitBubble } from '../components/BotWaitBubble';
import { useSession } from '../state/session';
import { CHAT_METRICS, chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';
import { type FocusSignal, whileFocused } from '../lib/focusSignal';
import { useFocusSignal } from '../components/useFocusSignal';
import { awaitsConfirmation } from '../lib/botCards';
import { GlassHeaderMenu, type GlassMenuAnchor } from '../components/GlassHeaderMenu';
import {
  headerMenuItems,
  nextHeaderMenu,
  type HeaderMenuAction,
  type HeaderMenuEvent,
} from '../lib/headerMenu';

/** The header row starts this far below the top inset (the Bot sits close to it). */
const HEADER_TOP = 4;
/** The name pill, in proportion to the 56pt Bot. */
const HERO_TAG_HEIGHT = 24;
/** Space kept between the name pill and the first message when the list is unscrolled. */
const HEADER_VEIL_EXTRA = 12;
/**
 * The header's blur is gone this far below the name pill's top edge (inside the pill, above
 * its midline): text beside and under the pill is sharp.
 */
const HEADER_BLUR_END = 6;
/** After a menu item, the sheet opens once the menu's modal has closed. */
const MENU_HANDOFF_MS = 220;
/** The Bot (72pt) and its name tag, pressed over its lower quarter. */
const HERO_HEIGHT = CHAT_METRICS.heroAvatar * 0.75 + HERO_TAG_HEIGHT;

/** `prev` when `next` holds the same data, so a refetch that changed nothing renders nothing. */
function keepIfSame<T>(prev: T, next: T): T {
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}

export interface AiBotScreenProps {
  mode: 'assistant' | 'shared';
  /** iPad's split shell: whether this page is in front. */
  focused?: boolean;
  /** Tabs: focus as a signal, so a tab switch does not re-render the page. Wins over `focused`. */
  focusSignal?: FocusSignal;
  onArticles?: (projectId?: string) => void;
  onOpenWork?: (workId: string) => void;
  /** Optional handler to jump to Mac Connection settings when disconnected. */
  onOpenConnect?: () => void;
  /** Extra bottom clearance when rendered above iPhone's floating NativeTabs bar. */
  floatingTabClearance?: number;
  /**
   * The page runs under the status bar (iPhone tabs): the header and content add the top
   * inset themselves, and content blurs under the status bar as it scrolls up.
   */
  edgeToEdgeTop?: boolean;
}

type ExtractPlatformStatus = 'pending' | 'running' | 'succeeded' | 'failed';

interface ExtractProgressState {
  running: boolean;
  platforms: Record<CreatorPlatform, ExtractPlatformStatus>;
  error: string | null;
}

interface AutoCreatedWorkNotice {
  id: string;
  title: string;
}

function pickCopy(locale: string, copy: { zhHant: string; zhHans: string; en: string }): string {
  if (locale.startsWith('en')) return copy.en;
  if (locale.toLowerCase().includes('hans') || locale === 'zh-CN') return copy.zhHans;
  return copy.zhHant;
}

function authorTextForDisplay(text: string): string {
  const prefix = t('mobile.botDraftRequest') + '\n';
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

const VARIANT_FIELDS: readonly ConversationVariantField[] = ['title', 'summary', 'tags'];

function platformShortName(platform: CreatorPlatform): string {
  switch (platform) {
    case 'xiaohongshu':
      return t('mobile.platformXiaohongshu');
    case 'wechat_mp':
      return t('mobile.platformWechatMpShort');
    case 'douyin':
      return t('mobile.platformDouyin');
    case 'wechat_channels':
      return t('mobile.platformWechatChannelsShort');
  }
}

function variantFieldName(field: ConversationVariantField): string {
  switch (field) {
    case 'title':
      return t('mobile.botFieldTitle');
    case 'summary':
      return t('mobile.botFieldSummary');
    case 'tags':
      return t('mobile.botFieldTags');
  }
}

function deriveTitleFromPrompt(prompt: string): string {
  const cleaned = prompt
    .replace(/^[\s#>*\-•]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '') return t('mobile.untitledArticle');
  const firstSentence = cleaned.split(/[。！？.!?\n]/)[0]?.trim() ?? cleaned;
  const candidate = firstSentence !== '' ? firstSentence : cleaned;
  return candidate.length > 36 ? `${candidate.slice(0, 36)}…` : candidate;
}

function formatVideoMarkdown(
  assetName: string,
  parsed: ReturnType<typeof VideoUnderstandingResultSchema.parse>,
): string {
  const lines: string[] = [];
  if (parsed.summary.trim() !== '') {
    lines.push(parsed.summary.trim(), '');
  }
  if (parsed.key_moments.length > 0) {
    lines.push('## Key Moments', '');
    for (const m of parsed.key_moments) {
      const mins = Math.floor(m.time_seconds / 60);
      const secs = Math.floor(m.time_seconds % 60);
      const stamp = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      lines.push(`- **${stamp} ${m.label}**: ${m.description}`);
    }
    lines.push('');
  }
  if (parsed.description_suggestions.length > 0) {
    lines.push('## Draft Notes', '');
    for (const desc of parsed.description_suggestions) {
      lines.push(desc, '');
    }
  }
  if (lines.length === 0) {
    lines.push(assetName);
  }
  return lines.join('\n').trim();
}

export function AiBotScreen(props: AiBotScreenProps): React.JSX.Element {
  const { client } = useSession();
  return <AssistantSession key={String(readingStates(client).id) + props.mode} {...props} />;
}

function AssistantSession({
  mode,
  focused = true,
  focusSignal,
  onArticles,
  onOpenWork,
  onOpenConnect,
  floatingTabClearance = TAB_BAR_CLEARANCE,
  edgeToEdgeTop = false,
}: AiBotScreenProps): React.JSX.Element {
  const locale = useLocale();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { client, status, token, changeEpoch, endpointEpoch, lastEvent, refreshHealth } =
    useSession();
  const isConnected = status === 'online' || (status === 'reconnecting' && token.trim() !== '');

  const shared = mode === 'shared';
  const focus = useFocusSignal(focusSignal, focused);
  const { bot, state: feed } = useSharedBot(client, shared && isConnected, endpointEpoch, focus);
  useEffect(() => {
    // Coming back into focus, polling starts again and reads the list.
    if (!shared || !focus.current || !isConnected) return;
    if (lastEvent?.action === 'bot.changed') {
      const removed = removedMessage(lastEvent.data);
      if (removed) bot.removedElsewhere(removed.taskId, removed.part);
      void bot.refresh();
    }
  }, [shared, focus, isConnected, lastEvent, bot]);
  useEffect(() => {
    if (!shared || !isConnected) return;
    const outcome = bot.consumeReminderCompletion();
    if (outcome === 'scheduled') {
      void ensureMobileRemindersOnDevice(client.reminders, { interactive: true });
    } else if (outcome === 'mutated') {
      void syncLocalRemindersOnDevice(client.reminders);
    }
  }, [shared, isConnected, feed.tasks, bot, client]);
  const [checking, setChecking] = useState(false);
  const { theme } = useTheme();
  const { colors, v2, isDark, hairline } = theme;
  const reduceTransparency = useReduceTransparency();
  const reducedMotion = useReducedMotion();
  const modalTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const states = readingStates(client);
  const [boundWork, setBoundWork] = useState<WorkDetail | null>(null);
  const currentId = useRef<string | null>(null);
  const reading = useMemo(() => {
    const key = boundWork?.id ?? '';
    let state = states.get(key);
    if (!state) {
      state = { draft: '' };
      states.set(key, state);
    }
    return state;
  }, [states, boundWork?.id]);
  const [recent, setRecent] = useState<{
    id: string;
    title: string;
    date: string;
    preview: string;
  } | null>(null);
  const [drafting, setDrafting] = useState(false);
  const memory = useChatMemory(
    shared ? 'bot:' + (feed.target?.id ?? '') : (boundWork?.id ?? (drafting ? 'draft' : 'home')),
  );
  const [homeExpanded, setHomeExpanded] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [local, showReply] = useState<LocalReply | null>(reading.reply ?? null);
  const setLocal = (value: LocalReply | null) => {
    reading.reply = value;
    showReply(value);
  };
  const [continuation, setContinuation] = useState(false);
  const composer = useRef<React.ComponentRef<typeof TextInput>>(null);
  const busy = useRef(false);
  const threadSequence = useRef(0);
  const bindingSequence = useRef(0);

  const chat = chatPalette(isDark);
  const canvas = chat.canvas;
  const subtle = isDark ? '#17171A' : '#F0F0F0';
  const userBubbleBg = chat.authorBubble;
  const aiBubbleBg = chat.assistantBubble;
  // Reduce Transparency: the same controls on a solid surface.
  const glassSurface = reduceTransparency ? (isDark ? '#282828' : '#FFFFFF') : chat.glass;
  const composerSurfaceBg = glassSurface;
  const composerBorderColor = chat.glassBorder;
  const composerPlaceholderColor = chat.placeholder;
  const composerPlusColor = chat.icon;
  const heroTagSurfaceBg = glassSurface;
  const heroTagBorderColor = chat.glassBorder;
  const sendActiveBg = chat.send;
  const sendActiveFg = chat.sendIcon;
  const topInset = edgeToEdgeTop ? insets.top : 0;
  const realGlass = !reduceTransparency && canUseNativeLiquidGlass();
  const closedComposerMargin =
    floatingTabClearance >= TAB_BAR_CLEARANCE
      ? tabClearance(insets.bottom) + 8
      : Math.max(floatingTabClearance, 12);
  const screenBottomOffset = floatingTabClearance === 0 ? insets.bottom : 0;
  const chatScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [homeJob, setHomeJob] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [pendingHome, setPendingHome] = useState(reading.pending);
  const [turns, setTurns] = useState(reading.turns ?? []);
  const hasHomeConversationRef = useRef(false);
  hasHomeConversationRef.current =
    !shared && boundWork === null && (turns.length > 0 || question !== '' || local !== null);
  const handleKeyboardOpen = useCallback(() => {
    if (hasHomeConversationRef.current) {
      chatScroll.current?.scrollToEnd({ animated: true });
    }
  }, []);
  const viewport = useChatViewport(shared ? bot.reading : reading, {
    closedBottomInset: closedComposerMargin,
    screenBottomOffset,
    keyboardGap: KEYBOARD_COMPOSER_GAP,
    onKeyboardOpen: handleKeyboardOpen,
  });
  const { listRef, scrollToBottom } = viewport;
  const keyboardVisible = viewport.keyboardVisible;
  const sharedContentAnimatedStyle = useAnimatedStyle(() => {
    const kbHeight = Math.max(0, -viewport.keyboardTranslateY.value);
    const lift = computeKeyboardLift(
      kbHeight,
      screenBottomOffset,
      closedComposerMargin,
      KEYBOARD_COMPOSER_GAP,
    );
    const extraLift = Math.max(0, lift - closedComposerMargin);
    return {
      marginBottom: extraLift,
    };
  });

  const isHomeCardWallExpanded =
    !shared &&
    boundWork === null &&
    !drafting &&
    turns.length === 0 &&
    question === '' &&
    local === null &&
    homeExpanded;

  // Header menu (the Bot, or Home's centre pill, opens it).
  const menuAnchorRef = useRef<React.ComponentRef<typeof Pressable>>(null);
  const cleanupHeaderRef = useRef<React.ComponentRef<typeof View>>(null);
  const cleanupStageRef = useRef<React.ComponentRef<typeof View>>(null);
  const window = useWindowDimensions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<GlassMenuAnchor | null>(null);
  const menuRun = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (menuRun.current !== null) clearTimeout(menuRun.current);
    },
    [],
  );
  const runMenuAction = (action: HeaderMenuAction) => {
    if (action === 'pickWork') setWorkPickerOpen(true);
    else if (action === 'modelMemory') setModelSheetOpen(true);
    else if (action === 'collapseCards') setHomeExpanded(false);
    else setContextSheetOpen(true);
  };
  // The Bot's own name (as in the spec and on the Mac), not the longer page title.
  const headerName = shared ? 'Bot' : t('mobile.homeMenuName');
  const menuEvent = (event: HeaderMenuEvent) => {
    const next = nextHeaderMenu(menuOpen, event);
    setMenuOpen(next.open);
    const action = next.run;
    if (action === null) return;
    // A sheet can only be presented once the menu's modal has gone.
    if (menuRun.current !== null) clearTimeout(menuRun.current);
    menuRun.current = setTimeout(() => {
      menuRun.current = null;
      runMenuAction(action);
    }, MENU_HANDOFF_MS);
  };
  const openHeaderMenu = () => {
    Keyboard.dismiss();
    menuAnchorRef.current?.measureInWindow((x, y, width, height) => {
      setMenuAnchor({ x, y, width, height });
      menuEvent({ type: 'anchorPress' });
    });
  };

  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendingLabel, setSendingLabel] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const [draft, setDraftState] = useState(reading.pending?.text ?? reading.draft);
  const setDraft = (text: string) => {
    reading.draft = text;
    setDraftState(text);
  };
  const [autoCreatedWork, setAutoCreatedWork] = useState<AutoCreatedWorkNotice | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Unified Context Sheet
  const [contextSheetOpen, setContextSheetOpen] = useState(false);

  // Target scope (Body full / Body paragraph / Platform variant field)
  const [selectedParagraphIdx, setSelectedParagraphIdx] = useState<number | null>(null);
  const [selectedVariantTarget, setSelectedVariantTarget] = useState<{
    platform: CreatorPlatform;
    field: ConversationVariantField;
  } | null>(null);
  const [scopePickerOpen, setScopePickerOpen] = useState(false);

  // Model & language preferences (synced with Mac)
  const [models, setModels] = useState<AiModelItem[]>([]);
  const [modelErrors, setModelErrors] = useState<AiModelError[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const modelsShownRef = useRef(false);
  const [selectedModel, setSelectedModel] = useState<AiModelChoice | null>(null);
  const [outputLanguage, setOutputLanguage] = useState<AiOutputLanguage>('follow');
  const [savingPref, setSavingPref] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);

  // Work picker & video picker modals
  const [workPickerOpen, setWorkPickerOpen] = useState(false);
  const [workSearch, setWorkSearch] = useState('');
  const [workList, setWorkList] = useState<WorkListItem[]>([]);
  const [workListLoading, setWorkListLoading] = useState(false);

  const [videoPickerOpen, setVideoPickerOpen] = useState(false);
  const [videoList, setVideoList] = useState<AssetRecord[]>([]);
  const [videoListLoading, setVideoListLoading] = useState(false);
  const [analyzingVideo, setAnalyzingVideo] = useState(false);

  // Sub-modals for AI Image Studio & Insert Asset
  const [imageStudioOpen, setImageStudioOpen] = useState(false);
  const [insertAssetOpen, setInsertAssetOpen] = useState(false);

  // 4-platform extraction state
  const [extractState, setExtractState] = useState<ExtractProgressState | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (modalTransitionTimerRef.current !== null) {
        clearTimeout(modalTransitionTimerRef.current);
      }
    };
  }, []);

  const transitionFromContextSheet = useCallback((action: () => void) => {
    setContextSheetOpen(false);
    if (modalTransitionTimerRef.current !== null) {
      clearTimeout(modalTransitionTimerRef.current);
    }
    modalTransitionTimerRef.current = setTimeout(() => {
      modalTransitionTimerRef.current = null;
      if (mountedRef.current) action();
    }, 240);
  }, []);

  const paragraphs = useMemo(
    () => parseMarkdownParagraphs(boundWork?.markdown ?? ''),
    [boundWork?.markdown],
  );

  const activeParagraph = useMemo(() => {
    if (selectedParagraphIdx === null) return null;
    return paragraphs.find((p) => p.index === selectedParagraphIdx) ?? null;
  }, [paragraphs, selectedParagraphIdx]);

  useEffect(() => {
    if (selectedParagraphIdx !== null && activeParagraph === null) {
      setSelectedParagraphIdx(null);
    }
  }, [selectedParagraphIdx, activeParagraph]);

  const fetchModelsAndPreferences = useCallback(async () => {
    if (!isConnected) return;
    // A refetch on focus with models already shown is quiet: no spinner, and no state change
    // (so no page render) unless something did change.
    if (!modelsShownRef.current) setModelsLoading(true);
    try {
      const [modelsRes, prefs] = await Promise.all([
        client.ai.models('chat'),
        client.ai.preferences(),
      ]);
      if (!mountedRef.current) return;
      modelsShownRef.current = modelsRes.items.length > 0;
      setModels((prev) => keepIfSame(prev, modelsRes.items));
      setModelErrors((prev) => keepIfSame(prev, modelsRes.errors));
      setOutputLanguage(prefs.output_language);

      const remembered = prefs.last_models.rewrite ?? prefs.last_models.suggestions ?? null;
      if (
        remembered !== null &&
        modelsRes.items.some(
          (i) => i.provider === remembered.provider && i.model === remembered.model,
        )
      ) {
        setSelectedModel((prev) => keepIfSame(prev, remembered));
      } else {
        const def = modelsRes.items.find((i) => i.default) ?? modelsRes.items[0] ?? null;
        if (def !== null) {
          setSelectedModel((prev) =>
            keepIfSame(prev, { provider: def.provider, model: def.model }),
          );
        }
      }
    } catch {
      // Non-fatal
    } finally {
      if (mountedRef.current) setModelsLoading(false);
    }
  }, [client, isConnected]);

  useEffect(() => {
    if (shared || !isConnected || boundWork !== null) return;
    const controller = new AbortController();
    const active = () => !controller.signal.aborted;
    void (async () => {
      const id = await loadRecentWorkId();
      if (!id || !active()) return;
      try {
        const detail = await client.works.get(id);
        if (!active()) return;
        if (detail.deleted_at) {
          setRecent(null);
          void saveRecentWorkId(null);
          return;
        }
        const page = await client.conversation.list(id, { limit: 2 });
        const lastAuthor = authorTextForDisplay(
          page.items.find((m) => m.role === 'author')?.text ?? '',
        );
        const lastReply = page.items.find((m) => m.role === 'assistant')?.text ?? '';
        if (active())
          setRecent({
            id,
            title: detail.title,
            date: detail.updated_at,
            preview:
              states.get(id)?.draft ||
              states.get(id)?.reply?.query ||
              (lastAuthor === detail.title ? lastReply : lastAuthor),
          });
      } catch (err) {
        if (active() && err instanceof ApiError && [403, 404, 410].includes(err.status)) {
          setRecent(null);
          void saveRecentWorkId(null);
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [client, isConnected, boundWork, states, shared]);

  const refreshBoundWork = useCallback(
    async (workId: string) => {
      try {
        const detail = await client.works.get(workId);
        if (mountedRef.current && currentId.current === workId) setBoundWork(detail);
      } catch {
        // Keep previous work snapshot if offline
      }
    },
    [client],
  );

  const fetchThread = useCallback(
    async (workId: string) => {
      const seq = ++threadSequence.current;
      setLoadingThread(true);
      try {
        const page = await client.conversation.list(workId, { limit: 60 });
        if (!mountedRef.current || currentId.current !== workId || seq !== threadSequence.current)
          return;
        setMessages(page.items);
        if (page.items.at(-1)?.result) void refreshBoundWork(workId);
      } catch (err) {
        if (mountedRef.current && currentId.current === workId && seq === threadSequence.current)
          setError(formatApiError(err));
      } finally {
        if (mountedRef.current && seq === threadSequence.current) setLoadingThread(false);
      }
    },
    [client, refreshBoundWork],
  );

  useEffect(() => {
    return whileFocused(focus, () => {
      void fetchModelsAndPreferences();
      return undefined;
    });
  }, [fetchModelsAndPreferences, focus]);

  useEffect(() => {
    if (shared || !boundWork?.id || !isConnected || sending) return;
    void fetchThread(boundWork.id);
    void refreshBoundWork(boundWork.id);
  }, [boundWork?.id, isConnected, changeEpoch, fetchThread, refreshBoundWork, sending, shared]);

  const streaming = messages.some((m) => m.status === 'streaming');
  useEffect(() => {
    if (shared || !boundWork?.id || !isConnected || !streaming) return;
    const workId = boundWork.id;
    let pending = false;
    const timer = setInterval(() => {
      if (!pending) {
        pending = true;
        void fetchThread(workId).finally(() => {
          pending = false;
        });
      }
    }, 1500);
    return () => {
      clearInterval(timer);
    };
  }, [boundWork?.id, isConnected, streaming, fetchThread, shared]);

  const handleSelectModel = async (choice: AiModelChoice) => {
    setSelectedModel(choice);
    setSavingPref(true);
    try {
      await client.ai.patchPreferences({
        last_models: { rewrite: choice, suggestions: choice },
      });
      hapticSuccess();
    } catch (err) {
      hapticError();
      setError(formatApiError(err));
    } finally {
      setSavingPref(false);
    }
  };

  const handleSelectLanguage = async (lang: AiOutputLanguage) => {
    setOutputLanguage(lang);
    setSavingPref(true);
    try {
      await client.ai.patchPreferences({ output_language: lang });
      hapticSuccess();
    } catch (err) {
      hapticError();
      setError(formatApiError(err));
    } finally {
      setSavingPref(false);
    }
  };

  const loadWorksForPicker = useCallback(
    async (query: string) => {
      setWorkListLoading(true);
      try {
        const res = await client.works.list({
          q: query.trim() !== '' ? query.trim() : undefined,
          limit: 40,
        });
        if (mountedRef.current) setWorkList(res.items);
      } catch (err) {
        if (mountedRef.current) setError(formatApiError(err));
      } finally {
        if (mountedRef.current) setWorkListLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    if (!workPickerOpen) return;
    const timer = setTimeout(() => {
      void loadWorksForPicker(workSearch);
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [workPickerOpen, workSearch, loadWorksForPicker]);

  const openVideoPicker = async () => {
    hapticLight();
    setVideoPickerOpen(true);
    setVideoListLoading(true);
    try {
      const res = await client.assets.list({ kind: 'video', limit: 30 });
      if (mountedRef.current) setVideoList(res.items);
    } catch (err) {
      if (mountedRef.current) setError(formatApiError(err));
    } finally {
      if (mountedRef.current) setVideoListLoading(false);
    }
  };

  const selectWork = (work: WorkDetail | null) => {
    const id = work?.id ?? null;
    currentId.current = id;
    bindingSequence.current++;
    threadSequence.current++;
    setLoadingThread(work !== null);
    setMessages([]);
    setBoundWork(work);
    setPendingHome(states.get(id ?? '')?.pending);
    setDraftState(states.get(id ?? '')?.pending?.text ?? states.get(id ?? '')?.draft ?? '');
    viewport.reset(states.get(id ?? '')?.offset);
    setSelectedParagraphIdx(null);
    setSelectedVariantTarget(null);
    setExtractState(null);
    setAutoCreatedWork(null);
    setError(null);
    showReply(states.get(id ?? '')?.reply ?? null);
    setDrafting(false);
    setHomeExpanded(false);
    setContinuation(states.get(id ?? '')?.continuation ?? false);
    setRecent(null);
    if (id) void saveRecentWorkId(id);
  };

  const checkBotTarget = async (workId: string | null, failed?: BotTask) => {
    if (checking || feed.sending) return;
    setChecking(true);
    setError(null);
    setWorkPickerOpen(false);
    const seq = ++bindingSequence.current;
    try {
      const target = workId ? await readTarget((id) => client.works.get(id), workId) : null;
      if (!mountedRef.current || seq !== bindingSequence.current) return;
      if (workId && !target) {
        setError(t('mobile.botInvalidWork'));
        return;
      }
      if (!failed) {
        bot.setTarget(target);
        return;
      }
      const description = target
        ? (target.title || t('mobile.untitledWork')) +
          ' · #' +
          target.id.slice(-8) +
          ' · ' +
          t('bot.version', { revision: target.current_revision_id.slice(-8) })
        : t('bot.none');
      Alert.alert(t('bot.retryTitle'), description + '\n\n' + failed.text, [
        { text: t('common.cancel') },
        {
          text: t('bot.confirmRetry'),
          onPress: () => {
            if (!mountedRef.current || seq !== bindingSequence.current) return;
            scrollToBottom();
            void bot.send(
              delivery(
                failed.text,
                target,
                selectedModel,
                outputLanguage,
                false,
                target?.id === feed.target?.id
                  ? memory.value
                  : { ...memory.value, project_id: undefined },
              ),
            );
          },
        },
      ]);
    } catch (err) {
      if (mountedRef.current && seq === bindingSequence.current) setError(formatApiError(err));
    } finally {
      if (mountedRef.current) setChecking(false);
    }
  };

  const bindWorkById = async (workId: string) => {
    if (busy.current) return;
    hapticSelection();
    setWorkPickerOpen(false);
    const seq = ++bindingSequence.current;
    try {
      const detail = await client.works.get(workId);
      if (!mountedRef.current || seq !== bindingSequence.current) return;
      if (detail.deleted_at) {
        setError(t('mobile.botInvalidWork'));
        setRecent(null);
        return;
      }
      if (currentId.current !== workId) selectWork(detail);
    } catch (err) {
      if (!mountedRef.current || seq !== bindingSequence.current) return;
      if (
        err instanceof ApiError &&
        [403, 404, 410].includes(err.status) &&
        recent?.id === workId
      ) {
        setRecent(null);
        void saveRecentWorkId(null);
      }
      hapticError();
      setError(formatApiError(err));
    }
  };

  const handleAnalyzeVideoToDraft = async (asset: AssetRecord) => {
    if (analyzingVideo || busy.current) return;
    setVideoPickerOpen(false);
    setAnalyzingVideo(true);
    setSendingLabel(t('mobile.botAnalyzingVideo'));
    setError(null);
    hapticLight();

    const isMounted = (): boolean => mountedRef.current;
    try {
      const res = await client.ai.analyzeVideo(asset.id, { language: outputLanguage });
      let job = res.job;
      let attempts = 0;
      while (
        (job.status === 'queued' || job.status === 'running') &&
        attempts < 60 &&
        isMounted()
      ) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1500);
        });
        if (!isMounted()) return;
        job = await client.ai.job(job.id);
        attempts += 1;
      }

      if (!isMounted()) return;
      if (job.status !== 'succeeded') {
        hapticError();
        setError(
          t('mobile.botCallFailed', {
            reason: job.error_detail ?? t('mobile.botCallFailedFallback'),
          }),
        );
        return;
      }

      const parsed = VideoUnderstandingResultSchema.safeParse(job.result);
      const assetName = asset.original_name ?? '';
      const title =
        (parsed.success && parsed.data.title_suggestions[0]) ||
        assetName.replace(/\.[^.]+$/, '') ||
        t('mobile.untitledArticle');
      const markdown = parsed.success ? formatVideoMarkdown(assetName, parsed.data) : assetName;

      const created = await client.works.create({
        title,
        type: 'article',
        source: 'ios-app',
        markdown,
      });

      if (!isMounted()) return;
      hapticSuccess();
      selectWork(created);
      setAutoCreatedWork({ id: created.id, title: created.title });
    } catch (err) {
      hapticError();
      if (mountedRef.current) setError(formatApiError(err));
    } finally {
      if (mountedRef.current) {
        setAnalyzingVideo(false);
        setSendingLabel(null);
      }
    }
  };

  const buildTarget = (command?: ConversationCommandName): ConversationTarget => {
    if (command === 'check_publish') {
      return { kind: 'body', scope: 'full', label: t('mobile.botTargetFull') };
    }
    if (selectedVariantTarget !== null) {
      return {
        kind: 'variant',
        platform: selectedVariantTarget.platform,
        field: selectedVariantTarget.field,
      };
    }
    if (activeParagraph !== null) {
      return {
        kind: 'body',
        scope: 'range',
        range: { start: activeParagraph.start, end: activeParagraph.end },
        label: t('mobile.botTargetParagraph', { n: activeParagraph.index }),
      };
    }
    return { kind: 'body', scope: 'full', label: t('mobile.botTargetFull') };
  };

  const sendMessage = async (
    text: string,
    command?: ConversationCommandName,
    overrideTarget?: ConversationTarget,
  ) => {
    const cleanText = text.trim();
    if (cleanText === '' && command === undefined) return;
    if (!isConnected || busy.current || analyzingVideo || deletingDraft) return;
    const intent =
      command || overrideTarget ? 'edit' : assistantIntent(cleanText, boundWork !== null, drafting);
    setError(null);
    hapticLight();
    scrollToBottom();
    if (intent === 'greeting') {
      bindingSequence.current++;
      setDraft('');
      setLocal({
        query: cleanText,
        reply: t('mobile.botHi'),
      });
      return;
    }
    busy.current = true;
    bindingSequence.current++;
    setSending(true);
    setLocal(null);
    const generating =
      intent === 'draft' || (continuation && command === undefined && overrideTarget === undefined);
    try {
      if (intent === 'chat') {
        if (!selectedModel && !reading.pending) {
          setError(t('mobile.botCallFailedFallback'));
          setModelSheetOpen(true);
          return;
        }
        if (reading.pending && reading.pending.text !== cleanText) {
          setError(t('bot.uncertain'));
          return;
        }
        const request =
          reading.pending ??
          (selectedModel &&
            homeRequest(
              cleanText,
              memory.value,
              selectedModel,
              outputLanguage,
              createIdempotencyKey('home'),
            ));
        if (!request) return;
        reading.pending = request;
        const live = () => mountedRef.current;
        setQuestion(cleanText);
        setPendingHome(undefined);
        setDraft('');
        try {
          const job = await runHomeRequest(client.bot, request, live, setHomeJob);
          if (!job) return;
          delete reading.pending;
          if (job.status === 'cancelled') {
            setDraft(cleanText);
            return;
          }
          if (job.status !== 'succeeded' || !job.reply.trim()) {
            setDraft(cleanText);
            setError(
              t('mobile.botCallFailed', { reason: job.reply || t('mobile.botCallFailedFallback') }),
            );
            return;
          }
          const next = [
            ...turns,
            {
              query: cleanText,
              reply: job.reply.trim(),
              memory_used: job.memory_used,
              memory_sent: job.memory_sent,
              memory_omitted: job.memory_omitted,
            },
          ];
          reading.turns = next;
          setTurns(next);
        } catch (err) {
          if (!live()) return;
          if (err instanceof ApiError && err.status >= 400 && err.status < 500 && !request.task)
            delete reading.pending;
          setDraft(cleanText);
          setPendingHome(reading.pending);
          setError(
            (reading.pending ? t('bot.uncertain') + ' · ' : '') +
              (err instanceof MissingHomeTask ? mt('chatMissing') : formatApiError(err)),
          );
        } finally {
          if (mountedRef.current) {
            setQuestion('');
            setHomeJob(null);
          }
        }
        return;
      }
      if (intent === 'library') {
        try {
          const result = await countArticles(client, cleanText);
          if (!mountedRef.current) return;
          if (cleanText === draft.trim()) setDraft('');
          if (!result) {
            setLocal({ query: cleanText, reply: t('mobile.botProjectUnknown') });
            return;
          }
          setLocal({
            query: cleanText,
            reply: t('mobile.botCountResult', {
              scope: result.project?.name ?? t('mobile.headerWorks'),
              total: result.total,
            }),
            summary: result,
          });
        } catch {
          if (mountedRef.current)
            setLocal({ query: cleanText, reply: t('mobile.botLibraryFailed'), retry: true });
        }
        return;
      }
      let targetWork = boundWork;
      let workMemory = memory.value;
      if (targetWork === null) {
        if (intent !== 'draft') return;
        setSendingLabel(t('mobile.botDraftingNewWork'));
        if (!reading.creation || reading.creation.text !== cleanText)
          reading.creation = { text: cleanText, key: createIdempotencyKey('draft') };
        targetWork = await client.works.create(
          {
            title: deriveTitleFromPrompt(cleanText),
            type: 'article',
            source: 'ios-app',
            markdown: '',
          },
          { idempotencyKey: reading.creation.key },
        );
        if (!mountedRef.current) return;
        delete reading.creation;
        reading.draft = '';
        states.set(targetWork.id, { draft: cleanText, continuation: true });
        workMemory = memory.startWork(targetWork.id);
        selectWork(targetWork);
        setContinuation(true);
        setAutoCreatedWork({ id: targetWork.id, title: targetWork.title });
      } else {
        setSendingLabel(t('mobile.botThinking'));
      }

      const target = overrideTarget ?? buildTarget(command);
      let variantRevision: number | undefined;
      if (target.kind === 'variant') {
        const variantView = await client.variants.get(targetWork.id, target.platform);
        if (!mountedRef.current) return;
        variantRevision = variantView.revision;
      }

      const prompt = generating ? t('mobile.botDraftRequest') + '\n' + cleanText : cleanText;
      const targetState = states.get(targetWork.id) ?? reading;
      const signature = JSON.stringify([
        prompt,
        target,
        command,
        variantRevision,
        selectedModel,
        outputLanguage,
        targetWork.current_revision_id,
        workMemory,
      ]);
      if (
        !targetState.sendKey ||
        targetState.sendKey.text !== signature ||
        targetState.sendKey.id !== targetWork.id
      )
        targetState.sendKey = {
          text: signature,
          id: targetWork.id,
          key: createIdempotencyKey('aibot'),
        };
      const response = await client.conversation.send(targetWork.id, {
        ...workMemory,
        text: prompt,
        target,
        variant_revision: variantRevision,
        command: command !== undefined ? { name: command } : undefined,
        base_revision: targetWork.current_revision_id,
        idempotency_key: targetState.sendKey.key,
        language: outputLanguage,
        provider: selectedModel?.provider,
        model: selectedModel?.model,
      });

      if (!mountedRef.current) return;
      targetState.sendKey = null;
      targetState.continuation = false;
      setContinuation(false);
      if (overrideTarget === undefined && !command) {
        const saved = states.get(targetWork.id);
        if (saved) saved.draft = '';
        setDraftState('');
      }
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== response.author.id && m.id !== response.assistant.id),
        response.author,
        response.assistant,
      ]);
      if (response.assistant.result !== null) {
        void refreshBoundWork(targetWork.id);
      }
      scrollToBottom();
    } catch (err) {
      hapticError();
      if (mountedRef.current) setError(formatApiError(err));
    } finally {
      if (mountedRef.current) {
        busy.current = false;
        setSending(false);
        setSendingLabel(null);
      }
    }
  };

  const handleRetryMessage = async (failedItem: ConversationMessage) => {
    if (sending || !isConnected) return;
    const authorMsg =
      (failedItem.reply_to !== null
        ? messages.find((m) => m.id === failedItem.reply_to)
        : undefined) ??
      (() => {
        const idx = messages.findIndex((m) => m.id === failedItem.id);
        for (let i = idx - 1; i >= 0; i -= 1) {
          const candidate = messages[i];
          if (candidate?.role === 'author') return candidate;
        }
        return undefined;
      })();

    const retryText = authorMsg?.text ?? '';
    const retryCommand = authorMsg?.command?.name ?? failedItem.command?.name;
    const retryTarget = authorMsg?.target ?? failedItem.target;
    if (retryText.trim() === '' && retryCommand === undefined) return;

    setRetryingId(failedItem.id);
    try {
      await sendMessage(retryText, retryCommand, retryTarget);
    } finally {
      if (mountedRef.current) setRetryingId(null);
    }
  };

  const resetToFreeCreation = () => {
    if (busy.current) return;
    if (!boundWork) {
      setDraft('');
      delete reading.creation;
      reading.reply = null;
      delete reading.pending;
      delete reading.turns;
      memory.reset();
      setPendingHome(undefined);
      setTurns([]);
    }
    selectWork(null);
  };

  const executeDeleteBoundWork = async (work: WorkDetail) => {
    setDeletingDraft(true);
    try {
      const result = await trashConfirmed(client.works, work.id, work.current_revision_id);
      if (result === 'busy') return;
      if (result === 'conflict') {
        await refreshBoundWork(work.id);
        if (mountedRef.current)
          Alert.alert(t('mobile.botTrashChanged'), work.title, [
            { text: t('common.cancel') },
            { text: t('mobile.botOpenEditor'), onPress: openEditorForBoundWork },
          ]);
        return;
      }
      states.delete(work.id);
      await saveRecentWorkId(null);
      if (!mountedRef.current) return;
      hapticSuccess();
      resetToFreeCreation();
    } catch (err) {
      hapticError();
      if (mountedRef.current) {
        Alert.alert(trashFailed(locale), formatApiError(err));
      }
    } finally {
      if (mountedRef.current) setDeletingDraft(false);
    }
  };

  const confirmDeleteBoundWork = () => {
    if (boundWork === null || deletingDraft) return;
    const workToTrash = boundWork;

    Alert.alert(
      t('mobile.botTrashWork'),
      trashDescription(locale, workToTrash, [
        workStatusLabel(workToTrash.status),
        formatWhen(workToTrash.updated_at),
        workToTrash.markdown.trim().slice(0, 90),
      ]),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('mobile.botTrashWork'),
          style: 'destructive',
          onPress: () => {
            void executeDeleteBoundWork(workToTrash);
          },
        },
      ],
    );
  };

  const handleExtractAllPlatforms = async () => {
    if (boundWork === null || extractState?.running) return;
    const activeChoice =
      selectedModel ??
      (models[0] !== undefined ? { provider: models[0].provider, model: models[0].model } : null);

    if (activeChoice === null) {
      hapticError();
      setError(t('mobile.botNoModelConfigured'));
      return;
    }

    hapticSelection();
    setError(null);
    const workId = boundWork.id;
    const initialMap: Record<CreatorPlatform, ExtractPlatformStatus> = {
      xiaohongshu: 'running',
      wechat_mp: 'running',
      douyin: 'running',
      wechat_channels: 'running',
    };
    setExtractState({ running: true, platforms: initialMap, error: null });
    scrollToBottom();

    const jobByPlatform = new Map<CreatorPlatform, string>();
    const nextStatuses: Record<CreatorPlatform, ExtractPlatformStatus> = { ...initialMap };

    const settled = await Promise.allSettled(
      PLATFORM_ORDER.map(async (platform) => {
        const res = await client.ai.extract(
          workId,
          {
            platform,
            provider: activeChoice.provider,
            model: activeChoice.model,
            language: outputLanguage,
          },
          { idempotencyKey: createIdempotencyKey(`ext-${platform}`) },
        );
        return { platform, jobId: res.job.id, status: res.job.status };
      }),
    );

    let firstErr: string | null = null;
    for (let i = 0; i < PLATFORM_ORDER.length; i += 1) {
      const platform = PLATFORM_ORDER[i];
      const item = settled[i];
      if (platform === undefined || item === undefined) continue;
      if (item.status === 'fulfilled') {
        if (item.value.status === 'succeeded') {
          nextStatuses[platform] = 'succeeded';
        } else if (item.value.status === 'failed' || item.value.status === 'cancelled') {
          nextStatuses[platform] = 'failed';
        } else {
          jobByPlatform.set(platform, item.value.jobId);
          nextStatuses[platform] = 'running';
        }
      } else {
        nextStatuses[platform] = 'failed';
        if (firstErr === null) firstErr = formatApiError(item.reason);
      }
    }

    const isMounted = (): boolean => mountedRef.current;
    if (!isMounted()) return;
    setExtractState({
      running: jobByPlatform.size > 0,
      platforms: { ...nextStatuses },
      error: firstErr,
    });

    let attempts = 0;
    while (jobByPlatform.size > 0 && attempts < 45 && isMounted()) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 1200);
      });
      if (!isMounted()) return;
      attempts += 1;

      const entries = Array.from(jobByPlatform.entries());
      await Promise.allSettled(
        entries.map(async ([platform, jobId]) => {
          const job = await client.ai.job(jobId);
          if (job.status === 'succeeded') {
            nextStatuses[platform] = 'succeeded';
            jobByPlatform.delete(platform);
          } else if (job.status === 'failed' || job.status === 'cancelled') {
            nextStatuses[platform] = 'failed';
            jobByPlatform.delete(platform);
          }
        }),
      );

      if (!isMounted()) return;
      setExtractState({
        running: jobByPlatform.size > 0,
        platforms: { ...nextStatuses },
        error: firstErr,
      });
    }

    if (!isMounted()) return;
    const anySucceeded = PLATFORM_ORDER.some((p) => nextStatuses[p] === 'succeeded');
    setExtractState({
      running: false,
      platforms: { ...nextStatuses },
      error: anySucceeded ? null : (firstErr ?? t('mobile.botExtractAllFailed')),
    });
    if (anySucceeded) {
      hapticSuccess();
      void refreshBoundWork(workId);
    } else {
      hapticError();
    }
    scrollToBottom();
  };

  const handleUndo = async (messageId: string, result: ConversationWriteResult) => {
    if (boundWork === null) return;
    setUndoingId(messageId);
    try {
      if (result.kind === 'body') {
        await client.works.restore(boundWork.id, result.before_revision, {
          base_revision: boundWork.current_revision_id,
        });
      } else {
        await client.variants.undo(boundWork.id, {
          changes: [
            {
              platform: result.platform,
              base_revision: result.kind === 'variant' ? result.revision : result.before_revision,
              ai_job_id: result.ai_job_id,
            },
          ],
        });
      }
      hapticSuccess();
      await refreshBoundWork(boundWork.id);
      await fetchThread(boundWork.id);
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.botUndoFailed'), formatApiError(err));
    } finally {
      if (mountedRef.current) setUndoingId(null);
    }
  };

  const handleInsertAssetIntoWork = async (asset: AssetRecord) => {
    if (boundWork === null) return;
    const alt = asset.display_name ?? asset.original_name ?? t('mobile.defaultImageLabel');
    const { src } = await client.works.attachMedia(boundWork.id, asset.id);
    const nextMarkdown = imageMarkdown(boundWork.markdown, alt, src);
    const updated = await client.works.patch(
      boundWork.id,
      {
        base_revision: boundWork.current_revision_id,
        markdown: nextMarkdown,
      },
      { ifMatch: boundWork.current_revision_id },
    );
    if (mountedRef.current) {
      setBoundWork(updated);
      setLocal({ query: '', reply: t('mobile.botInserted', { title: updated.title }), open: true });
      scrollToBottom();
      hapticSuccess();
    }
  };

  const handleClearChat = () => {
    if (boundWork === null) return;
    const workId = boundWork.id;
    Alert.alert(t('mobile.botClearTitle'), t('mobile.botClearMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mobile.botClearConfirm'),
        style: 'destructive',
        onPress: () => {
          void client.conversation
            .clear(workId)
            .then(() => {
              hapticSuccess();
              if (mountedRef.current && currentId.current === workId) {
                memory.reset();
                threadSequence.current++;
                setLocal(null);
                setMessages([]);
              }
            })
            .catch((err: unknown) => {
              Alert.alert(t('mobile.botClearFailed'), formatApiError(err));
            });
        },
      },
    ]);
  };

  const openEditor = (id: string) => {
    hapticLight();
    if (onOpenWork !== undefined) {
      onOpenWork(id);
    } else {
      router.push(`/work/${id}`);
    }
  };

  const openEditorForBoundWork = () => {
    if (boundWork !== null) openEditor(boundWork.id);
  };

  const handleGoConnect = () => {
    hapticLight();
    if (onOpenConnect !== undefined) {
      onOpenConnect();
    } else {
      router.navigate('/settings/connection');
    }
  };

  const activeTargetLabel =
    selectedVariantTarget !== null
      ? t('mobile.botTargetVariant', {
          platform: platformShortName(selectedVariantTarget.platform),
          field: variantFieldName(selectedVariantTarget.field),
        })
      : activeParagraph !== null
        ? t('mobile.botTargetParagraph', { n: activeParagraph.index })
        : t('mobile.botTargetFull');

  const activeBrand =
    selectedModel !== null ? resolveModelBrand(selectedModel.provider, selectedModel.model) : null;

  const composerPlaceholder =
    boundWork === null
      ? t(drafting ? 'mobile.botDraftHint' : 'mobile.homePlaceholder')
      : activeParagraph !== null
        ? t('mobile.botPlaceholderParagraph', {
            label: t('mobile.botTargetParagraphShort', { n: activeParagraph.index }),
          })
        : t('mobile.botPlaceholderBound');

  const renderMessage = ({ item, index }: { item: ConversationMessage; index: number }) => {
    const isAuthor = item.role === 'author';
    const isStreaming = item.status === 'streaming';
    const isFailed = item.status === 'failed';
    const isConflict = item.status === 'conflict';

    const authorBg = userBubbleBg;
    const authorText = '#FFFFFF';
    const isRetrying = retryingId === item.id;
    const parent = messages[index - 1];
    const unwritten =
      !isAuthor &&
      item.status === 'done' &&
      item.result === null &&
      !boundWork?.markdown.trim() &&
      index === messages.length - 1 &&
      parent?.role === 'author' &&
      parent.id === item.reply_to &&
      parent.text.startsWith(t('mobile.botDraftRequest') + '\n');

    // Waiting for the first word: the Bot's own face where the answer will appear.
    if (isStreaming && item.text === '' && !isAuthor) {
      const since = Date.parse(item.created_at);
      return (
        <View style={[styles.msgRow, styles.msgRowLeft]}>
          <BotWaitBubble {...(Number.isNaN(since) ? {} : { since })} />
        </View>
      );
    }

    return (
      <View style={[styles.msgRow, isAuthor ? styles.msgRowRight : styles.msgRowLeft]}>
        <View
          style={[
            styles.bubble,
            isAuthor
              ? [styles.userBubble, { backgroundColor: authorBg }]
              : [
                  styles.aiBubble,
                  {
                    backgroundColor: aiBubbleBg,
                  },
                ],
          ]}
        >
          {!isAuthor && (
            <View style={styles.assistantHeader}>
              <SymbolIcon name="sparkles" size={12} color={v2.accentAi} />
              <Text style={[styles.assistantLabel, { color: v2.accentAi }]} numberOfLines={1}>
                {t('mobile.headerAiBot')}
                {item.model && index >= 2 && messages[index - 2]?.model !== item.model
                  ? ` · ${item.model}`
                  : ''}
              </Text>
              {isStreaming && <ActivityIndicator size="small" color={v2.accentAi} />}
            </View>
          )}

          {isAuthor &&
            item.target.kind === 'body' &&
            item.target.scope !== 'full' &&
            item.target.label !== undefined && (
              <View style={styles.authorTargetBadge}>
                <Text style={[styles.authorTargetText, { color: authorText }]}>
                  {item.target.label}
                </Text>
              </View>
            )}

          {isAuthor && item.target.kind === 'variant' && (
            <View style={styles.authorTargetBadge}>
              <Text style={[styles.authorTargetText, { color: authorText }]}>
                {t('mobile.botTargetVariant', {
                  platform: platformShortName(item.target.platform),
                  field: variantFieldName(item.target.field),
                })}
              </Text>
            </View>
          )}

          {item.text !== '' &&
            (isAuthor ? (
              <Text style={[styles.userBubbleText, { color: authorText }]}>
                {authorTextForDisplay(item.text)}
              </Text>
            ) : (
              <ChatMarkdownText text={item.text} color={colors.ink} />
            ))}

          {!isAuthor && (
            <Sources
              uses={item.memory_used}
              sent={item.memory_sent}
              omitted={item.memory_omitted}
            />
          )}

          {unwritten && (
            <View style={{ gap: 8, alignItems: 'flex-start' }}>
              <Text style={[styles.statusNote, { color: colors.ink2 }]}>
                {t('mobile.botDraftEmpty')}
              </Text>
              {action(t('mobile.botResumeDraft'), () => void handleRetryMessage(item))}
            </View>
          )}

          {isFailed && (
            <View
              style={[
                styles.failedBox,
                {
                  backgroundColor: colors.badSoft,
                  borderColor: colors.bad,
                  borderWidth: hairline,
                },
              ]}
            >
              <Text style={[styles.statusNote, { color: colors.bad }]}>
                {t('mobile.botCallFailed', {
                  reason: item.error_detail ?? item.error_code ?? t('mobile.botCallFailedFallback'),
                })}
              </Text>
              <Pressable
                onPress={() => {
                  void handleRetryMessage(item);
                }}
                disabled={sending || isRetrying}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={t('common.retry')}
                style={({ pressed }) => [
                  styles.retryBtn,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.bad,
                    borderWidth: hairline,
                    opacity: pressed || sending ? 0.65 : 1,
                  },
                ]}
              >
                {isRetrying ? (
                  <ActivityIndicator size="small" color={colors.bad} />
                ) : (
                  <SymbolIcon name="arrow.clockwise" size={12} color={colors.bad} />
                )}
                <Text style={[styles.retryBtnText, { color: colors.bad }]}>
                  {t('common.retry')}
                </Text>
              </Pressable>
            </View>
          )}

          {isConflict && item.conflict !== null && (
            <View
              style={[
                styles.resultCard,
                {
                  backgroundColor: colors.warnSoft,
                  borderColor: colors.warn,
                  borderWidth: hairline,
                },
              ]}
            >
              <Text style={[styles.resultTitle, { color: colors.warn }]}>
                {t('mobile.botConflictNotApplied')}
              </Text>
              <Text style={[styles.resultSub, { color: colors.ink2 }]} numberOfLines={4}>
                {item.conflict.candidate}
              </Text>
            </View>
          )}

          {item.result !== null && (
            <View
              style={[
                styles.resultCard,
                {
                  backgroundColor: colors.okSoft,
                  borderColor: colors.ok,
                  borderWidth: hairline,
                },
              ]}
            >
              <View style={styles.resultTop}>
                <View style={styles.resultInfo}>
                  <SymbolIcon name="checkmark.circle.fill" size={14} color={colors.ok} />
                  <Text style={[styles.resultTitle, { color: colors.ok }]} numberOfLines={1}>
                    {item.result.kind === 'body'
                      ? t('mobile.botAppliedBody')
                      : t('mobile.botAppliedVariant')}
                  </Text>
                </View>

                {item.result.kind !== 'extract' && (
                  <Text
                    style={[
                      styles.resultChars,
                      { color: colors.ink2, fontVariant: ['tabular-nums'] },
                    ]}
                  >
                    {t('mobile.botCharDiff', {
                      before: item.result.before_chars,
                      after: item.result.after_chars,
                    })}
                  </Text>
                )}
              </View>

              {item.result.restorable && (
                <View style={[styles.resultActions, { borderTopColor: colors.line }]}>
                  <Pressable
                    onPress={openEditorForBoundWork}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.resultActionBtn,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    <Text style={[styles.resultActionText, { color: colors.ink }]}>
                      {t('mobile.botOpenEditor')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      if (item.result !== null) {
                        void handleUndo(item.id, item.result);
                      }
                    }}
                    disabled={undoingId === item.id}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.resultActionBtn,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    {undoingId === item.id ? (
                      <ActivityIndicator size="small" color={colors.ok} />
                    ) : (
                      <Text style={[styles.resultActionText, { color: colors.ok }]}>
                        {t('mobile.botUndo')}
                      </Text>
                    )}
                  </Pressable>
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    );
  };

  // The reply being worked on: the composer's right end becomes Stop for it.
  const sharedRunning = shared
    ? feed.tasks.findLast(
        (task) => activeTask(task) && !task.confirmation && !awaitsConfirmation(task),
      )
    : undefined;
  // Words typed while it works are one more wish for the same reply (the stop button turns into send).
  const joinable = shared && !homeJob && sharedRunning !== undefined;
  // The composer's microphone and send button cross-fade (scale and fade, 160 ms).
  const showsMic =
    composerTrailing({
      text: shared ? feed.draft : draft,
      stoppable: Boolean(homeJob) || sharedRunning !== undefined,
      joinable: joinable,
      sending: shared ? feed.sending : sending,
      labelled: !shared && (drafting || continuation),
      disabled: false,
    }).kind === 'mic';
  const micShown = useSharedValue(showsMic ? 1 : 0);
  useEffect(() => {
    micShown.value = reducedMotion
      ? showsMic
        ? 1
        : 0
      : withTiming(showsMic ? 1 : 0, { duration: 160 });
  }, [micShown, reducedMotion, showsMic]);
  const micLayerStyle = useAnimatedStyle(() => ({
    opacity: micShown.value,
    transform: [{ scale: interpolate(micShown.value, [0, 1], [0.6, 1]) }],
  }));
  const sendLayerStyle = useAnimatedStyle(() => ({
    opacity: 1 - micShown.value,
    transform: [{ scale: interpolate(micShown.value, [0, 1], [1, 0.6]) }],
  }));

  const cleanup = useBotCleanup({
    bot,
    reducedMotion,
    isDark,
    headerRef: cleanupHeaderRef,
    stageRef: cleanupStageRef,
    visibleArea: () => {
      const top = topInset + HEADER_TOP + HERO_HEIGHT + HEADER_VEIL_EXTRA;
      return {
        x: 0,
        y: top,
        w: window.width,
        h: window.height - top - (closedComposerMargin + DEFAULT_COMPOSER_HEIGHT + 24),
      };
    },
  });

  if (!isConnected && (!shared || !token.trim() || status === 'unconfigured')) {
    return (
      <View
        style={[
          styles.root,
          styles.disconnectedWrap,
          { backgroundColor: canvas, paddingBottom: closedComposerMargin },
        ]}
      >
        <View style={styles.disconnectedCard}>
          <View style={[styles.disconnectedIcon, { backgroundColor: subtle }]}>
            <SymbolIcon name="laptopcomputer.and.iphone" size={26} color={colors.ink} />
          </View>
          <Text style={[styles.disconnectedTitle, { color: colors.ink }]}>
            {t('mobile.botNotConnectedTitle')}
          </Text>
          <Text style={[styles.disconnectedDesc, { color: colors.ink2 }]}>
            {t('mobile.botNotConnectedDesc')}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={handleGoConnect}
            style={({ pressed }) => [
              styles.disconnectedCta,
              {
                backgroundColor: colors.ink,
                transform: [{ scale: pressed ? 0.98 : 1 }],
              },
            ]}
          >
            <Text style={[styles.disconnectedCtaText, { color: canvas }]}>
              {t('mobile.worksGoConnect')}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const action = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      disabled={sending}
      onPress={onPress}
      style={({ pressed }) => [
        styles.starterChip,
        { backgroundColor: pressed ? colors.fill : colors.accentSoft },
      ]}
    >
      <Text style={[styles.starterChipText, { color: colors.accent }]}>{label}</Text>
    </Pressable>
  );
  const replyCard = local && (
    <View style={[styles.localCard, { backgroundColor: colors.surface }]}>
      {local.query !== '' && (
        <Text numberOfLines={2} style={{ color: colors.ink2 }}>
          {local.query}
        </Text>
      )}
      <Text
        style={[styles.msgText, { color: colors.ink, fontWeight: local.summary ? '600' : '400' }]}
      >
        {local.reply}
      </Text>
      {local.summary && (
        <>
          <Text style={{ color: colors.ink }}>
            {local.summary.counts
              .map(([key, n]) => workStatusLabel(key) + ' ' + String(n))
              .join('  ·  ')}
          </Text>
          <Text style={{ color: colors.ink2, fontSize: 13 }}>{t('mobile.botCountNote')}</Text>
          {action(t('mobile.botShowArticles'), () => {
            const projectId = local.summary?.project?.id;
            requestArticles(projectId);
            if (onArticles) onArticles(projectId);
            else router.navigate('/works');
          })}
        </>
      )}
      {local.retry && action(t('common.retry'), () => void sendMessage(local.query))}
      {local.open && action(t('mobile.botOpenEditor'), openEditorForBoundWork)}
    </View>
  );
  const currentWork = shared ? feed.target : boundWork;
  const input = shared ? feed.draft : draft;
  const inputHint = shared ? t('bot.placeholder') : composerPlaceholder;
  const sendingNow = shared ? feed.sending : sending;
  const disabled = shared
    ? !isConnected || feed.unsupported || checking || feed.sending || !!feed.unconfirmed
    : sending || deletingDraft || analyzingVideo || Boolean(!boundWork && pendingHome);
  const creating = !shared && (drafting || continuation);
  const sendLabel = continuation
    ? t('mobile.botResumeDraft')
    : drafting
      ? t('mobile.botDraftAction')
      : t('mobile.botSendA11y');
  const canAppend = boundWork?.type === 'article' && boundWork.storage_mode === 'managed';
  const beginDraft = (idea?: string) => {
    if (busy.current || analyzingVideo) return;
    hapticSelection();
    setHomeExpanded(false);
    setDrafting(true);
    setLocal(null);
    if (idea && !draft.trim()) setDraft(idea.slice(0, 4000));
    composer.current?.focus();
  };
  const showActions = () => {
    Keyboard.dismiss();
    if (shared) {
      setWorkPickerOpen(true);
      return;
    }
    if (!boundWork) {
      const options = [
        t('mobile.botSelectWork'),
        t('mobile.botCardDraftTitle'),
        t('mobile.botVideoToDraft'),
        t('mobile.botAskCount'),
        t('common.cancel'),
      ];
      ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: 4 }, (index) => {
        if (index === 0) setWorkPickerOpen(true);
        if (index === 1) beginDraft();
        if (index === 2) void openVideoPicker();
        if (index === 3) void sendMessage(t('mobile.botCountQuery'));
      });
      return;
    }
    const choose = t('mobile.botSwitchWork');
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [choose, t('mobile.botAppendImage'), t('common.cancel')],
        disabledButtonIndices: canAppend ? [] : [1],
        cancelButtonIndex: 2,
        title: boundWork.title || t('mobile.botNoWorkAttached'),
      },
      (index) => {
        if (index === 0) setWorkPickerOpen(true);
        if (index === 1) setInsertAssetOpen(true);
      },
    );
  };
  const hasTopBanner =
    (!shared && !boundWork && Boolean(pendingHome) && !sending) ||
    (shared && feed.unsupported) ||
    error !== null ||
    (shared &&
      (!isConnected ||
        Boolean(feed.unconfirmed) ||
        Boolean(feed.actionError) ||
        Boolean(feed.syncError) ||
        Boolean(feed.removalNotice)));
  // The 72pt Bot and its name tag (Home and Bot alike).
  // Down to the name pill's lower edge.
  const topHeaderClearance = topInset + HEADER_TOP + HERO_HEIGHT;
  const bottomBlurHeight = closedComposerMargin + DEFAULT_COMPOSER_HEIGHT + 34;
  const sharedContentInsetBottom = closedComposerMargin + DEFAULT_COMPOSER_HEIGHT + 24;
  // The return-to-latest button floats 12pt above the composer (its dock adds 4pt on top).
  const sharedScrollButtonBottom =
    closedComposerMargin + CHAT_METRICS.composerHeight + 4 + CHAT_METRICS.returnToLatestGap;
  const trailing = composerTrailing({
    text: input,
    stoppable: Boolean(homeJob) || sharedRunning !== undefined,
    joinable: joinable,
    sending: sendingNow,
    labelled: creating,
    disabled,
  });
  const composerSendEnabled =
    trailing.kind === 'stop' ||
    ((trailing.kind === 'send' || trailing.kind === 'label') && trailing.enabled);

  return (
    <View style={[styles.root, { backgroundColor: canvas }]}>
      {/* Main Content Stage: full-bleed in shared Bot mode so bubbles dissolve behind composer & tab bar */}
      <Animated.View
        style={[
          styles.contentStage,
          shared ? sharedContentAnimatedStyle : viewport.contentAnimatedStyle,
        ]}
      >
        {hasTopBanner && (
          <View style={[styles.bannerStack, { paddingTop: topHeaderClearance }]}>
            {!shared && !boundWork && pendingHome && !sending && (
              <View style={[styles.banner, { backgroundColor: colors.fill }]}>
                <Text numberOfLines={2} style={[styles.bannerText, { color: colors.ink }]}>
                  {t('bot.uncertain')} · {pendingHome.text}
                </Text>
                {action(t('common.retry'), () => {
                  void sendMessage(pendingHome.text);
                })}
                {action(t('common.cancel'), () => {
                  delete reading.pending;
                  setPendingHome(undefined);
                  setError(null);
                  setDraftState(pendingHome.text);
                })}
              </View>
            )}
            {shared && feed.unsupported && (
              <View style={[styles.banner, { backgroundColor: colors.fill }]}>
                <Text style={[styles.bannerText, { color: colors.ink2 }]}>
                  {pickCopy(locale, {
                    zhHant: '請更新 Mac 服務以使用共用 Bot。',
                    zhHans: '请更新 Mac 服务以使用共用 Bot。',
                    en: 'Update the Mac service to use Shared Bot.',
                  })}
                </Text>
                <BotAction label={t('common.recheck')} onPress={() => void bot.refresh()} />
              </View>
            )}
            {shared ? (
              <BotNotices
                feed={feed}
                bot={bot}
                connected={isConnected}
                reconnect={() => void refreshHealth()}
                onConnect={handleGoConnect}
              />
            ) : null}

            {/* Dismissible Top-Level Error Banner (only for non-bubble errors) */}
            {error !== null && (
              <View style={[styles.banner, { backgroundColor: colors.badSoft }]}>
                <Text style={[styles.bannerText, { color: colors.bad }]} numberOfLines={3}>
                  {error}
                </Text>
                <Pressable
                  onPress={() => {
                    setError(null);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('common.close')}
                >
                  <SymbolIcon name="xmark" size={12} color={colors.bad} />
                </Pressable>
              </View>
            )}
          </View>
        )}

        {/* Main Message Canvas */}
        {shared ? (
          <SharedBotConversation
            bot={bot}
            memory={memory.value}
            state={feed}
            model={selectedModel}
            outputLanguage={outputLanguage}
            // Unscrolled, the first message sits fully below the header's veil.
            contentInsetTop={hasTopBanner ? 12 : topHeaderClearance + HEADER_VEIL_EXTRA + 4}
            contentInsetBottom={sharedContentInsetBottom}
            scrollButtonBottom={sharedScrollButtonBottom}
            viewport={viewport}
            online={isConnected && !feed.unsupported}
            onOpen={openEditor}
            onRetry={(task) => void checkBotTarget(task.work_id, task)}
            onSend={(text) => {
              hapticLight();
              scrollToBottom();
              void bot.send(
                delivery(text, feed.target, selectedModel, outputLanguage, false, memory.value),
              );
            }}
            onPickWork={(id) => {
              void checkBotTarget(id);
              composer.current?.focus();
            }}
            onPrompt={(text) => {
              bot.setDraft(text);
              composer.current?.focus();
            }}
            cleanup={cleanup.api}
          />
        ) : boundWork === null ? (
          <ScrollView
            ref={chatScroll}
            contentContainerStyle={[
              styles.welcomeScroll,
              { paddingTop: hasTopBanner ? 12 : topHeaderClearance + 8 },
              (turns.length > 0 || question || local) && !drafting
                ? { justifyContent: 'flex-start' }
                : null,
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onContentSizeChange={() => {
              if (question || turns.length || local)
                chatScroll.current?.scrollToEnd({ animated: false });
            }}
          >
            {drafting ? (
              <View style={styles.welcomeEditorial}>
                <Text style={[styles.welcomeTitle, { color: colors.ink }]}>
                  {t('mobile.botCardDraftTitle')}
                </Text>
                <Text style={[styles.welcomeLead, { color: colors.ink2, textAlign: 'center' }]}>
                  {t('mobile.botDraftInfo')}
                </Text>
                {replyCard}
                {action(t('common.cancel'), () => {
                  setDrafting(false);
                })}
              </View>
            ) : turns.length || question || local ? (
              <View style={{ gap: 20 }}>
                {turns.map((turn, i) => (
                  <View key={String(i)} style={{ gap: 12 }}>
                    <View style={[styles.homeBubble, { backgroundColor: userBubbleBg }]}>
                      <Text selectable style={[styles.userBubbleText, { color: '#FFFFFF' }]}>
                        {turn.query}
                      </Text>
                    </View>
                    <View style={[styles.homeAiBubble, { backgroundColor: aiBubbleBg }]}>
                      <ChatMarkdownText text={turn.reply} color={colors.ink} />
                      <Sources
                        uses={turn.memory_used}
                        sent={turn.memory_sent}
                        omitted={turn.memory_omitted}
                      />
                    </View>
                  </View>
                ))}
                {question !== '' && (
                  <View style={{ gap: 12 }}>
                    <View style={[styles.homeBubble, { backgroundColor: userBubbleBg }]}>
                      <Text style={[styles.userBubbleText, { color: '#FFFFFF' }]}>{question}</Text>
                    </View>
                    <BotWaitBubble />
                  </View>
                )}
                {replyCard}
                {!sending && !keyboardVisible && (
                  <View style={styles.starterChipList}>
                    {turns.length > 0 &&
                      !local &&
                      action(t('mobile.botDraftFromText'), () => {
                        beginDraft(turns.at(-1)?.reply);
                      })}
                    {action(t('mobile.botNewSession'), resetToFreeCreation)}
                  </View>
                )}
              </View>
            ) : (
              <HomeWelcome
                recent={recent}
                busy={disabled}
                expanded={homeExpanded}
                onExpandedChange={setHomeExpanded}
                resume={() => {
                  if (recent) void bindWorkById(recent.id);
                }}
                count={() => void sendMessage(t('mobile.botCountQuery'))}
                create={() => {
                  beginDraft();
                }}
                pick={() => {
                  setWorkPickerOpen(true);
                }}
                video={() => void openVideoPicker()}
              />
            )}
          </ScrollView>
        ) : loadingThread && messages.length === 0 ? (
          <View style={styles.centerLoading}>
            <ActivityIndicator color={v2.accentAi} />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            {...viewport.listProps}
            keyboardDismissMode="interactive"
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            contentContainerStyle={[
              styles.messagesList,
              { paddingTop: hasTopBanner ? 12 : topHeaderClearance },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              autoCreatedWork !== null && boundWork.id === autoCreatedWork.id ? (
                <View
                  style={[
                    styles.inlineSystemCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.line,
                      borderWidth: hairline,
                    },
                  ]}
                >
                  <View style={styles.inlineCardHeader}>
                    <View style={styles.inlineCardTitleRow}>
                      <SymbolIcon name="checkmark.circle.fill" size={15} color={colors.ok} />
                      <Text
                        style={[styles.inlineCardTitle, { color: colors.ink }]}
                        numberOfLines={2}
                      >
                        {t('mobile.botAutoCreatedWork', { title: autoCreatedWork.title })}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => {
                        setAutoCreatedWork(null);
                      }}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t('common.close')}
                    >
                      <SymbolIcon name="xmark" size={12} color={colors.ink3} />
                    </Pressable>
                  </View>

                  <View style={styles.inlineCardActions}>
                    <Pressable
                      onPress={openEditorForBoundWork}
                      style={({ pressed }) => [
                        styles.inlineActionPill,
                        {
                          backgroundColor: colors.accentSoft,
                          opacity: pressed ? 0.72 : 1,
                        },
                      ]}
                    >
                      <SymbolIcon name="square.and.pencil" size={12} color={colors.accent} />
                      <Text style={[styles.inlineActionPillText, { color: colors.accent }]}>
                        {pickCopy(locale, {
                          zhHant: '打開作品',
                          zhHans: '打开作品',
                          en: 'Open Work',
                        })}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : undefined
            }
            ListFooterComponent={
              <>
                {extractState !== null ? (
                  <View
                    style={[
                      styles.inlineSystemCard,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.line,
                        borderWidth: hairline,
                      },
                    ]}
                  >
                    <View style={styles.inlineCardHeader}>
                      <View style={styles.inlineCardTitleRow}>
                        {extractState.running ? (
                          <ActivityIndicator size="small" color={v2.accentAi} />
                        ) : (
                          <SymbolIcon
                            name={
                              extractState.error !== null
                                ? 'exclamationmark.circle'
                                : 'checkmark.circle.fill'
                            }
                            size={15}
                            color={extractState.error !== null ? colors.bad : colors.ok}
                          />
                        )}
                        <Text
                          style={[styles.inlineCardTitle, { color: colors.ink }]}
                          numberOfLines={2}
                        >
                          {extractState.running
                            ? t('mobile.botExtractingAll')
                            : extractState.error !== null
                              ? extractState.error
                              : t('mobile.botExtractedAllDone')}
                        </Text>
                      </View>
                      {!extractState.running && (
                        <Pressable
                          onPress={() => {
                            setExtractState(null);
                          }}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={t('mobile.botCloseExtractA11y')}
                        >
                          <SymbolIcon name="xmark" size={12} color={colors.ink3} />
                        </Pressable>
                      )}
                    </View>

                    <View style={styles.extractPills}>
                      {PLATFORM_ORDER.map((platform) => {
                        const st = extractState.platforms[platform];
                        const color =
                          st === 'succeeded'
                            ? colors.ok
                            : st === 'failed'
                              ? colors.bad
                              : v2.accentAi;
                        return (
                          <View
                            key={platform}
                            style={[styles.extractPill, { backgroundColor: colors.sunken }]}
                          >
                            {st === 'running' ? (
                              <ActivityIndicator size="small" color={v2.accentAi} />
                            ) : (
                              <SymbolIcon
                                name={
                                  st === 'succeeded'
                                    ? 'checkmark.circle.fill'
                                    : 'exclamationmark.circle'
                                }
                                size={11}
                                color={color}
                              />
                            )}
                            <Text style={[styles.extractPillText, { color: colors.ink }]}>
                              {platformShortName(platform)}
                            </Text>
                          </View>
                        );
                      })}
                    </View>

                    {!extractState.running &&
                      PLATFORM_ORDER.some((p) => extractState.platforms[p] === 'succeeded') && (
                        <View style={styles.inlineCardActions}>
                          <Pressable
                            onPress={openEditorForBoundWork}
                            style={({ pressed }) => [
                              styles.inlineActionPill,
                              {
                                backgroundColor: colors.accentSoft,
                                opacity: pressed ? 0.72 : 1,
                              },
                            ]}
                          >
                            <Text style={[styles.inlineActionPillText, { color: colors.accent }]}>
                              {pickCopy(locale, {
                                zhHant: '查看四平台預覽 →',
                                zhHans: '查看四平台预览 →',
                                en: 'Preview 4 Platforms →',
                              })}
                            </Text>
                          </Pressable>
                        </View>
                      )}
                  </View>
                ) : null}
                {replyCard}
              </>
            }
            ListEmptyComponent={
              local ? undefined : (
                <View style={styles.boundEmpty}>
                  <Text style={[styles.welcomeTitle, { color: colors.ink }]}>
                    {t('mobile.botWelcomeBoundTitle')}
                  </Text>
                  <Text style={[styles.welcomeLead, { color: colors.ink2 }]}>
                    {t('mobile.botWelcomeBoundLead')}
                  </Text>
                </View>
              )
            }
          />
        )}
      </Animated.View>

      {/* Top Progressive Blur Veil: scrolling messages dissolve softly behind floating glass header */}
      <ProgressiveBlurOverlay
        edge="top"
        canvasColor={canvas}
        height={topHeaderClearance - HERO_TAG_HEIGHT + HEADER_BLUR_END}
        // Strongest behind the status bar, easing to none by the name pill's top edge; the
        // page-colour haze stays within the status bar's range (just keeps the clock legible).
        hold={(topInset * 0.5) / (topHeaderClearance - HERO_TAG_HEIGHT + HEADER_BLUR_END)}
        hazeEnd={topInset / (topHeaderClearance - HERO_TAG_HEIGHT + HEADER_BLUR_END)}
        style={styles.topBlurOverlay}
      />

      {/*
       * Header: no side buttons. The Bot (Home: its centre pill) opens a glass menu with what
       * they did; a tap squashes the Bot and gives the one haptic, then the menu grows out of it.
       */}
      <View
        pointerEvents="box-none"
        style={[
          styles.floatingHeaderRow,
          styles.floatingHeaderRowHero,
          { top: topInset + HEADER_TOP },
        ]}
      >
        <View pointerEvents="box-none" style={styles.floatingHeaderCenter}>
          {/*
           * The same header on Home and Bot: the Bot is for play (tap, stroke), the name pill
           * under it is the menu button.
           */}
          <View pointerEvents="box-none" style={styles.heroMascotStack}>
            <View
              ref={cleanupHeaderRef}
              collapsable={false}
              pointerEvents="box-none"
              // While the Bot is out cleaning up a message, it is on the overlay instead.
              style={[styles.heroMascotOrb, cleanup.botAway && styles.cleanupAway]}
            >
              <BotMascotAvatar
                size={CHAT_METRICS.heroAvatar}
                dimensional
                pettable
                accessibilityLabel={t('mobile.botAvatarA11y', { name: headerName })}
                petActionLabel={t('mobile.botPetAction', { name: headerName })}
                testID="bot-header-avatar"
                busy={
                  shared
                    ? feed.sending ||
                      feed.tasks.some(
                        (task) => task.status === 'queued' || task.status === 'running',
                      )
                    : sending
                }
              />
            </View>
            <Pressable
              ref={menuAnchorRef}
              collapsable={false}
              accessibilityRole="button"
              accessibilityLabel={t('mobile.headerMenuOpen', { name: headerName })}
              accessibilityState={{ expanded: menuOpen }}
              testID="bot-header-menu-button"
              hitSlop={8}
              onPress={() => {
                hapticLight();
                openHeaderMenu();
              }}
              style={({ pressed }) => [
                styles.heroTagShadow,
                {
                  shadowOpacity: isDark ? 0.28 : 0.08,
                  transform: [{ scale: pressed ? 0.95 : 1 }],
                },
              ]}
            >
              {/* System glass like the composer (nothing painted over it); else a blur. */}
              <LiquidGlassView
                radius={HERO_TAG_HEIGHT / 2}
                elevated={false}
                tintColor={realGlass ? undefined : heroTagSurfaceBg}
                contentStyle={[
                  styles.heroTagPill,
                  realGlass
                    ? null
                    : {
                        backgroundColor: heroTagSurfaceBg,
                        borderColor: heroTagBorderColor,
                        borderWidth: StyleSheet.hairlineWidth,
                      },
                ]}
              >
                <Text numberOfLines={1} style={[styles.heroTagText, { color: colors.ink }]}>
                  {headerName}
                </Text>
              </LiquidGlassView>
            </Pressable>
          </View>
        </View>
      </View>
      <GlassHeaderMenu
        open={menuOpen}
        anchor={menuAnchor}
        title={headerName}
        items={headerMenuItems(shared ? 'shared' : 'assistant', {
          cardsExpanded: isHomeCardWallExpanded,
        }).map((item) => ({
          key: item.action,
          icon: item.icon,
          label:
            item.action === 'pickWork'
              ? t('mobile.botSelectWork')
              : item.action === 'chatSettings'
                ? boundWork
                  ? boundWork.title || t('mobile.untitledWork')
                  : t('mobile.headerMenuChatSettings')
                : item.action === 'collapseCards'
                  ? t('mobile.homeCollapse')
                  : t('mobile.headerMenuModel'),
          onPress: () => {
            menuEvent({ type: 'pick', action: item.action });
          },
        }))}
        onDismiss={() => {
          menuEvent({ type: 'dismiss' });
        }}
      />

      {/* Bottom Progressive Blur Veil: dissolves messages behind composer & tab bar */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.bottomBlurWrap,
          { height: bottomBlurHeight },
          viewport.bottomVeilAnimatedStyle,
        ]}
      >
        <ProgressiveBlurOverlay edge="bottom" canvasColor={canvas} height={bottomBlurHeight} />
      </Animated.View>

      {/* Floating Composer Dock + Centered ↓ Glass Button (100% UI-thread 60fps translateY lockstep) */}
      <Animated.View
        pointerEvents="box-none"
        style={[styles.composerDockOverlay, viewport.composerAnimatedStyle]}
      >
        {!shared && boundWork && viewport.away && (
          <View pointerEvents="box-none" style={styles.scrollToBottomRow}>
            <FloatingGlassButton
              size={CHAT_METRICS.returnToLatest}
              accessibilityLabel={t('mobile.botReturnLatest')}
              onPress={() => {
                hapticLight();
                scrollToBottom(true);
              }}
            >
              <SymbolIcon name="arrow.down" size={18} color={chat.icon} weight="semibold" />
            </FloatingGlassButton>
          </View>
        )}

        <View onLayout={viewport.onComposerLayout} style={styles.composerDock}>
          {shared && feed.target && (
            <View
              style={[
                styles.targetRow,
                {
                  backgroundColor: composerSurfaceBg,
                  borderColor: composerBorderColor,
                  borderWidth: 0.5,
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('mobile.botSwitchWork') + ' · ' + feed.target.title}
                style={styles.targetButton}
                onPress={showActions}
                disabled={disabled}
              >
                <SymbolIcon name="doc.text.fill" size={15} color={colors.accent} />
                <Text
                  numberOfLines={1}
                  style={[styles.contextPillTitle, { flex: 1, color: colors.ink }]}
                >
                  {feed.target.title || t('mobile.untitledWork')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('bot.clear')}
                style={styles.modelButton}
                disabled={feed.sending || checking}
                onPress={() => {
                  bot.setTarget(null);
                }}
              >
                <SymbolIcon name="xmark" size={14} color={colors.ink2} />
              </Pressable>
            </View>
          )}
          {!shared && boundWork !== null && !keyboardVisible && (
            <View style={styles.quickChipsContainer}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickChipsRow}
                keyboardShouldPersistTaps="handled"
              >
                <Pressable
                  onPress={() => {
                    void sendMessage(t('mobile.botPromptPolish'), 'polish');
                  }}
                  disabled={sending}
                  style={({ pressed }) => [
                    styles.quickChip,
                    {
                      backgroundColor: pressed ? colors.fill : colors.surface,
                    },
                  ]}
                >
                  <SymbolIcon name="sparkles" size={11} color={v2.accentAi} />
                  <Text style={[styles.quickChipText, { color: colors.ink }]}>
                    {activeParagraph !== null
                      ? t('mobile.botChipPolishPara')
                      : t('mobile.botChipPolish')}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    void sendMessage(t('mobile.botPromptShorten'), 'shorten');
                  }}
                  disabled={sending}
                  style={({ pressed }) => [
                    styles.quickChip,
                    {
                      backgroundColor: pressed ? colors.fill : colors.surface,
                    },
                  ]}
                >
                  <Text style={[styles.quickChipText, { color: colors.ink }]}>
                    {t('mobile.botChipShorten')}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    void sendMessage(t('mobile.botPromptExpand'), 'expand');
                  }}
                  disabled={sending}
                  style={({ pressed }) => [
                    styles.quickChip,
                    {
                      backgroundColor: pressed ? colors.fill : colors.surface,
                    },
                  ]}
                >
                  <Text style={[styles.quickChipText, { color: colors.ink }]}>
                    {t('mobile.botChipExpand')}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    void handleExtractAllPlatforms();
                  }}
                  disabled={extractState?.running === true}
                  style={({ pressed }) => [
                    styles.quickChip,
                    {
                      backgroundColor: pressed ? colors.fill : colors.surface,
                    },
                  ]}
                >
                  <Text style={[styles.quickChipText, { color: colors.ink }]}>
                    {t('mobile.botChipExtractAll')}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    void sendMessage(t('mobile.botPromptPublishCheck'), 'check_publish');
                  }}
                  disabled={sending}
                  style={({ pressed }) => [
                    styles.quickChip,
                    {
                      backgroundColor: pressed ? colors.fill : colors.surface,
                    },
                  ]}
                >
                  <Text style={[styles.quickChipText, { color: colors.ink }]}>
                    {t('mobile.botChipPublishCheck')}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    hapticLight();
                    setImageStudioOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.quickChip,
                    {
                      backgroundColor: pressed ? colors.fill : colors.surface,
                    },
                  ]}
                >
                  <SymbolIcon name="wand.and.stars" size={11} color={v2.accentAi} />
                  <Text style={[styles.quickChipText, { color: colors.ink }]}>
                    {t('mobile.botChipAiImage')}
                  </Text>
                </Pressable>

                {canAppend && (
                  <Pressable
                    disabled={sending || analyzingVideo || deletingDraft}
                    accessibilityRole="button"
                    onPress={() => {
                      hapticLight();
                      setInsertAssetOpen(true);
                    }}
                    style={({ pressed }) => [
                      styles.quickChip,
                      {
                        backgroundColor: pressed ? colors.fill : colors.surface,
                      },
                    ]}
                  >
                    <SymbolIcon name="photo" size={11} color={colors.ink2} />
                    <Text style={[styles.quickChipText, { color: colors.ink }]}>
                      {t('mobile.botAppendImage')}
                    </Text>
                  </Pressable>
                )}
                {messages.length > 0 && (
                  <Pressable
                    onPress={handleClearChat}
                    style={({ pressed }) => [
                      styles.quickChip,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.line,
                        borderWidth: hairline,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.quickChipText, { color: colors.ink3 }]}>
                      {t('mobile.botChipClearChat')}
                    </Text>
                  </Pressable>
                )}
              </ScrollView>
              {/* Subtle right-edge fade hint so rightmost chip never harshly clips */}
              <View pointerEvents="none" style={styles.quickChipsFade}>
                <View style={[styles.fadeStep, { backgroundColor: canvas, opacity: 0.14 }]} />
                <View style={[styles.fadeStep, { backgroundColor: canvas, opacity: 0.34 }]} />
                <View style={[styles.fadeStep, { backgroundColor: canvas, opacity: 0.62 }]} />
                <View style={[styles.fadeStep, { backgroundColor: canvas, opacity: 0.86 }]} />
                <View style={[styles.fadeStep, { backgroundColor: canvas, opacity: 1 }]} />
              </View>
            </View>
          )}

          {/*
           * The composer is system glass (UIGlassEffect, regular): the messages behind it
           * refract through and its rim catches the light. No tint or fill on top, which
           * would turn it into a white panel. Not interactive, so typing never redraws it.
           * Without system glass (older iOS) it is a blur with a translucent white and a
           * hairline; with Reduce Transparency, solid.
           */}
          <View
            style={[
              styles.composerShadowShell,
              { shadowOpacity: realGlass ? (isDark ? 0.3 : 0.06) : isDark ? 0.34 : 0.08 },
            ]}
          >
            <LiquidGlassView
              radius={CHAT_METRICS.composerHeight / 2}
              elevated={false}
              tintColor={realGlass ? undefined : composerSurfaceBg}
              contentStyle={[
                styles.composerInner,
                realGlass
                  ? null
                  : {
                      backgroundColor: composerSurfaceBg,
                      borderColor: composerBorderColor,
                      borderWidth: StyleSheet.hairlineWidth,
                    },
              ]}
            >
              <Pressable
                onPress={showActions}
                disabled={disabled || analyzingVideo}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={
                  !shared && !boundWork
                    ? t('mobile.homeSuggestions')
                    : shared && feed.target
                      ? t('mobile.botSwitchWork')
                      : boundWork && !shared
                        ? t('mobile.botSwitchWork') + ' / ' + t('mobile.botAppendImage')
                        : t('mobile.botSelectWork')
                }
                style={({ pressed }) => [
                  styles.composerCircleBtn,
                  {
                    backgroundColor: 'transparent',
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <SymbolIcon name="plus" size={23} color={composerPlusColor} weight="regular" />
              </Pressable>

              <TextInput
                ref={composer}
                value={input}
                editable={shared || !disabled}
                accessibilityLabel={inputHint}
                accessibilityHint={
                  !shared && !boundWork && !drafting ? t('mobile.homeScope') : undefined
                }
                onFocus={() => {
                  setComposerFocused(true);
                }}
                onBlur={() => {
                  setComposerFocused(false);
                }}
                onChangeText={shared ? bot.setDraft : setDraft}
                placeholder={shared ? inputHint : (sendingLabel ?? inputHint)}
                placeholderTextColor={composerPlaceholderColor}
                // The bar has a fixed height: past this the hint and the text overflow it.
                maxFontSizeMultiplier={1.3}
                multiline
                maxLength={shared ? 16000 : 4000}
                style={[
                  styles.composerInput,
                  {
                    color: colors.ink,
                    textAlign: composerTextAlign({
                      focused: composerFocused,
                      text: input,
                      labelled: creating,
                    }),
                  },
                ]}
              />

              <View
                style={[
                  styles.composerTrailingSlot,
                  trailing.kind === 'label' && styles.composerTrailingSlotWide,
                ]}
              >
                {/*
                 * Both stay mounted and cross-fade (layout animations left the leaving one
                 * on top, where it took the taps); only the shown one is touchable.
                 */}
                <Animated.View
                  pointerEvents={trailing.kind === 'mic' ? 'auto' : 'none'}
                  accessibilityElementsHidden={trailing.kind !== 'mic'}
                  importantForAccessibility={
                    trailing.kind === 'mic' ? 'auto' : 'no-hide-descendants'
                  }
                  style={[styles.composerTrailingLayer, micLayerStyle]}
                >
                  <Pressable
                    // Dictation is the keyboard's microphone: open the keyboard with it.
                    onPress={() => {
                      hapticLight();
                      composer.current?.focus();
                    }}
                    disabled={disabled}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile.botDictate')}
                    style={({ pressed }) => [
                      styles.composerCircleBtn,
                      { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 },
                    ]}
                  >
                    <SymbolIcon name="mic" size={22} color={chat.icon} weight="regular" />
                  </Pressable>
                </Animated.View>
                <Animated.View
                  pointerEvents={trailing.kind === 'mic' ? 'none' : 'auto'}
                  accessibilityElementsHidden={trailing.kind === 'mic'}
                  importantForAccessibility={
                    trailing.kind === 'mic' ? 'no-hide-descendants' : 'auto'
                  }
                  style={[styles.composerTrailingLayer, sendLayerStyle]}
                >
                  <Pressable
                    onPress={() => {
                      if (sharedRunning !== undefined && !homeJob) {
                        if (input.trim() !== '') {
                          hapticLight();
                          scrollToBottom();
                          void bot.joinOrSend(
                            sharedRunning,
                            delivery(
                              input,
                              feed.target,
                              selectedModel,
                              outputLanguage,
                              true,
                              memory.value,
                            ),
                          );
                          return;
                        }
                        void bot.cancel(sharedRunning);
                        return;
                      }
                      if (homeJob) {
                        void client.bot.cancel(homeJob).catch((err: unknown) => {
                          if (mountedRef.current) setError(formatApiError(err));
                        });
                        return;
                      }
                      if (shared) {
                        hapticLight();
                        scrollToBottom();
                        void bot.send(
                          delivery(
                            input,
                            feed.target,
                            selectedModel,
                            outputLanguage,
                            true,
                            memory.value,
                          ),
                        );
                      } else void sendMessage(draft);
                    }}
                    disabled={!composerSendEnabled}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel={
                      homeJob || (sharedRunning !== undefined && trailing.kind === 'stop')
                        ? t('ai.stop')
                        : shared
                          ? t('mobile.botSendA11y')
                          : sendLabel
                    }
                    style={({ pressed }) => [
                      styles.composerCircleBtn,
                      trailing.kind === 'label' && styles.composerLabelBtn,
                      {
                        backgroundColor: sendActiveBg,
                        opacity: !composerSendEnabled ? 0.3 : pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    {trailing.kind === 'stop' ? (
                      <SymbolIcon name="stop.fill" size={13} color={sendActiveFg} />
                    ) : trailing.kind === 'busy' ? (
                      <ActivityIndicator size="small" color={sendActiveFg} />
                    ) : trailing.kind === 'label' ? (
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        style={[styles.composerLabelText, { color: sendActiveFg }]}
                      >
                        {sendLabel}
                      </Text>
                    ) : (
                      <SymbolIcon name="arrow.up" size={17} weight="bold" color={sendActiveFg} />
                    )}
                  </Pressable>
                </Animated.View>
              </View>
            </LiquidGlassView>
          </View>
        </View>
      </Animated.View>

      {/* Unified Context Sheet (Work / Scope / Model / New Chat / Delete Draft) */}
      <Modal
        visible={contextSheetOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setContextSheetOpen(false);
        }}
      >
        <View style={[styles.sheetRoot, { backgroundColor: colors.bg }]}>
          <View
            style={[
              styles.sheetHeader,
              { borderBottomColor: colors.line, borderBottomWidth: hairline },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>
              {pickCopy(locale, {
                zhHant: '對話設定',
                zhHans: '对话设置',
                en: 'Assistant Context',
              })}
            </Text>
            <Pressable
              onPress={() => {
                setContextSheetOpen(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              hitSlop={8}
              style={[styles.sheetCloseBtn, { backgroundColor: colors.sunken }]}
            >
              <SymbolIcon name="xmark" size={13} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.contextSheetList}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
          >
            {/* Group 1: Work, Scope & Model */}
            <View
              style={[
                styles.contextGroup,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  boundWork !== null ? t('mobile.botSwitchWork') : t('mobile.botSelectWork')
                }
                accessibilityValue={{
                  text:
                    boundWork !== null
                      ? boundWork.title || t('mobile.untitledWork')
                      : t('mobile.botFreeCreation'),
                }}
                onPress={() => {
                  hapticLight();
                  transitionFromContextSheet(() => {
                    setWorkPickerOpen(true);
                  });
                }}
                style={({ pressed }) => [
                  styles.contextRow,
                  { backgroundColor: pressed ? colors.fill : 'transparent' },
                ]}
              >
                <View style={[styles.contextRowIcon, { backgroundColor: colors.accentSoft }]}>
                  <SymbolIcon
                    name={boundWork !== null ? 'doc.text.fill' : 'sparkles'}
                    size={15}
                    color={colors.accent}
                  />
                </View>
                <View style={styles.contextRowText}>
                  <Text style={[styles.contextRowLabel, { color: colors.ink }]}>
                    {boundWork !== null ? t('mobile.botSwitchWork') : t('mobile.botSelectWork')}
                  </Text>
                  <Text style={[styles.contextRowValue, { color: colors.ink2 }]} numberOfLines={1}>
                    {boundWork !== null
                      ? boundWork.title || t('mobile.untitledWork')
                      : t('mobile.botFreeCreation')}
                  </Text>
                </View>
                <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
              </Pressable>

              {boundWork !== null && (
                <>
                  <View
                    style={[
                      styles.contextRowDivider,
                      { backgroundColor: colors.line, height: hairline },
                    ]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile.botTargetDrawerTitle')}
                    accessibilityValue={{ text: activeTargetLabel }}
                    onPress={() => {
                      hapticLight();
                      transitionFromContextSheet(() => {
                        setScopePickerOpen(true);
                      });
                    }}
                    style={({ pressed }) => [
                      styles.contextRow,
                      { backgroundColor: pressed ? colors.fill : 'transparent' },
                    ]}
                  >
                    <View
                      style={[
                        styles.contextRowIcon,
                        {
                          backgroundColor: isDark
                            ? 'rgba(191, 90, 242, 0.18)'
                            : 'rgba(175, 82, 222, 0.12)',
                        },
                      ]}
                    >
                      <SymbolIcon name="scope" size={15} color={v2.accentAi} />
                    </View>
                    <View style={styles.contextRowText}>
                      <Text style={[styles.contextRowLabel, { color: colors.ink }]}>
                        {t('mobile.botTargetDrawerTitle')}
                      </Text>
                      <Text
                        style={[styles.contextRowValue, { color: colors.ink2 }]}
                        numberOfLines={1}
                      >
                        {activeTargetLabel}
                      </Text>
                    </View>
                    <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
                  </Pressable>
                </>
              )}

              <View
                style={[
                  styles.contextRowDivider,
                  { backgroundColor: colors.line, height: hairline },
                ]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('mobile.botModelBarA11y') + ' · ' + mt('chatMemory')}
                accessibilityValue={{ text: selectedModel?.model ?? t('mobile.botDefaultModel') }}
                onPress={() => {
                  hapticLight();
                  transitionFromContextSheet(() => {
                    setModelSheetOpen(true);
                  });
                }}
                style={({ pressed }) => [
                  styles.contextRow,
                  { backgroundColor: pressed ? colors.fill : 'transparent' },
                ]}
              >
                <View style={[styles.contextRowIcon, { backgroundColor: colors.fill }]}>
                  <SymbolIcon
                    name="cpu"
                    size={15}
                    color={
                      activeBrand !== null
                        ? isDark
                          ? activeBrand.darkColor
                          : activeBrand.color
                        : colors.ink2
                    }
                  />
                </View>
                <View style={styles.contextRowText}>
                  <Text style={[styles.contextRowLabel, { color: colors.ink }]}>
                    {t('mobile.botModelBarA11y')} · {mt('memory')}
                  </Text>
                  <Text style={[styles.contextRowValue, { color: colors.ink2 }]} numberOfLines={1}>
                    {selectedModel?.model ?? t('mobile.botDefaultModel')}
                  </Text>
                </View>
                <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
              </Pressable>
            </View>

            {/* Group 2: Actions (Open Editor / New Chat / Clear Chat) */}
            <View
              style={[
                styles.contextGroup,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                },
              ]}
            >
              {boundWork !== null && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile.botOpenWork')}
                    onPress={() => {
                      setContextSheetOpen(false);
                      openEditorForBoundWork();
                    }}
                    style={({ pressed }) => [
                      styles.contextRow,
                      { backgroundColor: pressed ? colors.fill : 'transparent' },
                    ]}
                  >
                    <View style={[styles.contextRowIcon, { backgroundColor: colors.accentSoft }]}>
                      <SymbolIcon name="square.and.pencil" size={15} color={colors.accent} />
                    </View>
                    <View style={styles.contextRowText}>
                      <Text style={[styles.contextRowLabel, { color: colors.ink }]}>
                        {t('mobile.botOpenWork')}
                      </Text>
                    </View>
                    <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
                  </Pressable>
                  <View
                    style={[
                      styles.contextRowDivider,
                      { backgroundColor: colors.line, height: hairline },
                    ]}
                  />
                </>
              )}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('mobile.botNewSession')}
                onPress={() => {
                  hapticSelection();
                  resetToFreeCreation();
                  setContextSheetOpen(false);
                }}
                style={({ pressed }) => [
                  styles.contextRow,
                  { backgroundColor: pressed ? colors.fill : 'transparent' },
                ]}
              >
                <View style={[styles.contextRowIcon, { backgroundColor: colors.fill }]}>
                  <SymbolIcon name="plus.bubble" size={15} color={colors.ink} />
                </View>
                <View style={styles.contextRowText}>
                  <Text style={[styles.contextRowLabel, { color: colors.ink }]}>
                    {t('mobile.botNewSession')}
                  </Text>
                </View>
              </Pressable>

              {boundWork !== null && messages.length > 0 && (
                <>
                  <View
                    style={[
                      styles.contextRowDivider,
                      { backgroundColor: colors.line, height: hairline },
                    ]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile.botChipClearChat')}
                    onPress={() => {
                      transitionFromContextSheet(() => {
                        handleClearChat();
                      });
                    }}
                    style={({ pressed }) => [
                      styles.contextRow,
                      { backgroundColor: pressed ? colors.fill : 'transparent' },
                    ]}
                  >
                    <View style={[styles.contextRowIcon, { backgroundColor: colors.fill }]}>
                      <SymbolIcon
                        name="bubble.left.and.exclamationmark.bubble.right"
                        size={15}
                        color={colors.ink2}
                      />
                    </View>
                    <View style={styles.contextRowText}>
                      <Text style={[styles.contextRowLabel, { color: colors.ink }]}>
                        {t('mobile.botChipClearChat')}
                      </Text>
                    </View>
                  </Pressable>
                </>
              )}
            </View>

            {/* Group 3: Destructive (Delete Draft) */}
            {boundWork !== null && (
              <View
                style={[
                  styles.contextGroup,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: hairline,
                  },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile.botTrashWork')}
                  onPress={() => {
                    transitionFromContextSheet(() => {
                      confirmDeleteBoundWork();
                    });
                  }}
                  disabled={deletingDraft}
                  style={({ pressed }) => [
                    styles.contextRow,
                    { backgroundColor: pressed ? colors.badSoft : 'transparent' },
                  ]}
                >
                  <View style={[styles.contextRowIcon, { backgroundColor: colors.badSoft }]}>
                    <SymbolIcon name="trash" size={15} color={colors.bad} />
                  </View>
                  <View style={styles.contextRowText}>
                    <Text style={[styles.contextRowLabel, { color: colors.bad }]}>
                      {t('mobile.botTrashWork')}
                    </Text>
                  </View>
                </Pressable>
              </View>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* Work Picker Modal */}
      <Modal
        visible={workPickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setWorkPickerOpen(false);
        }}
      >
        <View style={[styles.sheetRoot, { backgroundColor: colors.bg }]}>
          <View
            style={[
              styles.sheetHeader,
              { borderBottomColor: colors.line, borderBottomWidth: hairline },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>
              {t('mobile.botPickWorkTitle')}
            </Text>
            <Pressable
              onPress={() => {
                setWorkPickerOpen(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              hitSlop={8}
              style={[styles.sheetCloseBtn, { backgroundColor: colors.sunken }]}
            >
              <SymbolIcon name="xmark" size={13} color={colors.ink} />
            </Pressable>
          </View>

          <View style={styles.sheetSearchWrap}>
            <TextInput
              value={workSearch}
              onChangeText={setWorkSearch}
              accessibilityLabel={t('mobile.botPickWorkSearch')}
              placeholder={t('mobile.botPickWorkSearch')}
              placeholderTextColor={colors.ink3}
              clearButtonMode="while-editing"
              style={[
                styles.sheetSearchInput,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  color: colors.ink,
                },
              ]}
            />
          </View>

          {currentWork !== null && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                hapticLight();
                if (shared) bot.setTarget(null);
                else resetToFreeCreation();
                setWorkPickerOpen(false);
              }}
              style={({ pressed }) => [
                styles.detachRow,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <SymbolIcon name="sparkles" size={14} color={v2.accentAi} />
              <Text style={[styles.detachText, { color: colors.ink }]}>
                {shared
                  ? t('bot.clear')
                  : t('mobile.botDetachWork') + ' (' + t('mobile.botFreeCreation') + ')'}
              </Text>
            </Pressable>
          )}

          {workListLoading ? (
            <View style={styles.centerLoading}>
              <ActivityIndicator color={v2.accentAi} />
            </View>
          ) : (
            <FlatList
              data={workList}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.sheetList}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <Text style={[styles.emptySheetText, { color: colors.ink3 }]}>
                  {t('mobile.botPickWorkEmpty')}
                </Text>
              }
              renderItem={({ item }) => {
                const selected = currentWork?.id === item.id;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      if (shared) void checkBotTarget(item.id);
                      else void bindWorkById(item.id);
                    }}
                    style={({ pressed }) => [
                      styles.pickerRow,
                      {
                        backgroundColor: colors.surface,
                        borderColor: selected ? v2.accentAi : colors.line,
                        borderWidth: selected ? 1 : hairline,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    <View style={styles.pickerRowText}>
                      <Text style={[styles.pickerTitle, { color: colors.ink }]} numberOfLines={1}>
                        {item.title || t('mobile.untitledWork')}
                      </Text>
                      <Text
                        style={[
                          styles.pickerMeta,
                          { color: colors.ink3, fontVariant: ['tabular-nums'] },
                        ]}
                        numberOfLines={1}
                      >
                        {formatWhen(item.updated_at)}
                      </Text>
                    </View>
                    {selected && (
                      <SymbolIcon name="checkmark.circle.fill" size={18} color={v2.accentAi} />
                    )}
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </Modal>

      {/* Video Picker Modal */}
      <Modal
        visible={videoPickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setVideoPickerOpen(false);
        }}
      >
        <View style={[styles.sheetRoot, { backgroundColor: colors.bg }]}>
          <View
            style={[
              styles.sheetHeader,
              { borderBottomColor: colors.line, borderBottomWidth: hairline },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>
              {t('mobile.botPickVideoTitle')}
            </Text>
            <Pressable
              onPress={() => {
                setVideoPickerOpen(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              hitSlop={8}
              style={[styles.sheetCloseBtn, { backgroundColor: colors.sunken }]}
            >
              <SymbolIcon name="xmark" size={13} color={colors.ink} />
            </Pressable>
          </View>

          {videoListLoading ? (
            <View style={styles.centerLoading}>
              <ActivityIndicator color={v2.accentAi} />
            </View>
          ) : (
            <FlatList
              data={videoList}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.sheetList}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <Text style={[styles.emptySheetText, { color: colors.ink3 }]}>
                  {t('mobile.botPickVideoEmpty')}
                </Text>
              }
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => {
                    void handleAnalyzeVideoToDraft(item);
                  }}
                  style={({ pressed }) => [
                    styles.pickerRow,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.line,
                      borderWidth: hairline,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <SymbolIcon name="film" size={18} color={v2.accentAi} />
                  <View style={styles.pickerRowText}>
                    <Text style={[styles.pickerTitle, { color: colors.ink }]} numberOfLines={1}>
                      {item.original_name || t('mobile.untitledAsset')}
                    </Text>
                    <Text
                      style={[
                        styles.pickerMeta,
                        { color: colors.ink3, fontVariant: ['tabular-nums'] },
                      ]}
                      numberOfLines={1}
                    >
                      {formatWhen(item.created_at)}
                    </Text>
                  </View>
                  <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
                </Pressable>
              )}
            />
          )}
        </View>
      </Modal>

      {/* Target Scope Picker Modal */}
      <Modal
        visible={scopePickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setScopePickerOpen(false);
        }}
      >
        <View style={[styles.sheetRoot, { backgroundColor: colors.bg }]}>
          <View
            style={[
              styles.sheetHeader,
              { borderBottomColor: colors.line, borderBottomWidth: hairline },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>
              {t('mobile.botTargetDrawerTitle')}
            </Text>
            <Pressable
              onPress={() => {
                setScopePickerOpen(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              hitSlop={8}
              style={[styles.sheetCloseBtn, { backgroundColor: colors.sunken }]}
            >
              <SymbolIcon name="xmark" size={13} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.sheetList}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
          >
            <Pressable
              onPress={() => {
                hapticSelection();
                setSelectedParagraphIdx(null);
                setSelectedVariantTarget(null);
                setScopePickerOpen(false);
              }}
              style={[
                styles.pickerRow,
                {
                  backgroundColor: colors.surface,
                  borderColor:
                    selectedParagraphIdx === null && selectedVariantTarget === null
                      ? v2.accentAi
                      : colors.line,
                  borderWidth:
                    selectedParagraphIdx === null && selectedVariantTarget === null ? 1 : hairline,
                },
              ]}
            >
              <View style={styles.pickerRowText}>
                <Text style={[styles.pickerTitle, { color: colors.ink }]}>
                  {t('mobile.botTargetFull')}
                </Text>
                <Text style={[styles.pickerMeta, { color: colors.ink3 }]}>
                  {t('mobile.botTargetFullDesc')}
                </Text>
              </View>
            </Pressable>

            {paragraphs.map((p) => {
              const selected = selectedVariantTarget === null && selectedParagraphIdx === p.index;
              return (
                <Pressable
                  key={p.index}
                  onPress={() => {
                    hapticSelection();
                    setSelectedVariantTarget(null);
                    setSelectedParagraphIdx(p.index);
                    setScopePickerOpen(false);
                  }}
                  style={[
                    styles.pickerRow,
                    {
                      backgroundColor: colors.surface,
                      borderColor: selected ? v2.accentAi : colors.line,
                      borderWidth: selected ? 1 : hairline,
                    },
                  ]}
                >
                  <View style={styles.pickerRowText}>
                    <Text style={[styles.pickerTitle, { color: colors.ink }]}>
                      {t('mobile.botTargetParagraph', { n: p.index })}
                    </Text>
                    <Text style={[styles.pickerMeta, { color: colors.ink3 }]} numberOfLines={1}>
                      {p.preview}
                    </Text>
                  </View>
                </Pressable>
              );
            })}

            <Text style={[styles.scopeSectionLabel, { color: colors.ink3 }]}>
              {t('mobile.botTargetPlatformSection')}
            </Text>

            {PLATFORM_ORDER.map((platform) => (
              <View key={platform} style={styles.variantGroupRow}>
                {VARIANT_FIELDS.map((field) => {
                  const selected =
                    selectedVariantTarget !== null &&
                    selectedVariantTarget.platform === platform &&
                    selectedVariantTarget.field === field;
                  return (
                    <Pressable
                      key={`${platform}-${field}`}
                      onPress={() => {
                        hapticSelection();
                        setSelectedParagraphIdx(null);
                        setSelectedVariantTarget({ platform, field });
                        setScopePickerOpen(false);
                      }}
                      style={[
                        styles.variantChip,
                        {
                          backgroundColor: selected ? v2.actionPrimary : colors.surface,
                          borderColor: selected ? v2.actionPrimary : colors.line,
                          borderWidth: hairline,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.variantChipText,
                          { color: selected ? v2.onActionPrimary : colors.ink },
                        ]}
                        numberOfLines={1}
                      >
                        {t('mobile.botTargetVariant', {
                          platform: platformShortName(platform),
                          field: variantFieldName(field),
                        })}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>

      {/* Model & Output Language Sheet */}
      <AiModelPickerSheet
        children={
          <ChatMemoryControls
            memory={memory}
            drafting={drafting}
            workId={shared ? feed.target?.id : boundWork?.id}
          />
        }
        visible={modelSheetOpen}
        onClose={() => {
          setModelSheetOpen(false);
        }}
        models={models}
        modelsLoading={modelsLoading}
        modelErrors={modelErrors}
        selectedModel={selectedModel}
        outputLanguage={outputLanguage}
        saving={savingPref}
        onSelectModel={(choice) => {
          void handleSelectModel(choice);
        }}
        onSelectLanguage={(lang) => {
          void handleSelectLanguage(lang);
        }}
        onRefreshModels={() => {
          if (focus.current) void fetchModelsAndPreferences();
        }}
      />

      {/* AI Image Studio Modal (when bound to a work) */}
      {boundWork !== null && (
        <AiImageStudioModal
          visible={imageStudioOpen}
          onClose={() => {
            setImageStudioOpen(false);
          }}
          workId={boundWork.id}
          baseRevision={boundWork.current_revision_id}
          workTitle={boundWork.title}
          initialPurpose="image"
          onInsertAsset={async (asset) => {
            await handleInsertAssetIntoWork(asset);
            setImageStudioOpen(false);
          }}
        />
      )}

      {/* Insert Asset Modal (when bound to a work) */}
      {boundWork !== null && (
        <InsertAssetModal
          visible={insertAssetOpen}
          workId={boundWork.id}
          workTitle={boundWork.title}
          appendToEnd
          onReload={async () => {
            const work = await client.works.get(boundWork.id);
            if (mountedRef.current && currentId.current === work.id) setBoundWork(work);
          }}
          onClose={() => {
            setInsertAssetOpen(false);
          }}
          onSelectAsset={handleInsertAssetIntoWork}
        />
      )}
      {shared && (
        <View
          ref={cleanupStageRef}
          collapsable={false}
          pointerEvents="box-none"
          style={StyleSheet.absoluteFill}
        >
          {cleanup.overlay}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  contentStage: {
    flex: 1,
  },
  bannerStack: {
    gap: 6,
    paddingBottom: 4,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  topBlurOverlay: {
    zIndex: 10,
  },
  floatingHeaderRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 10,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  floatingHeaderRowHero: {
    alignItems: 'flex-start',
  },
  floatingHeaderCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 0,
  },
  heroMascotStack: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroMascotOrb: {
    zIndex: 2,
  },
  cleanupAway: {
    opacity: 0,
  },
  heroTagShadow: {
    marginTop: -CHAT_METRICS.heroAvatar / 4,
    zIndex: 3,
    borderRadius: HERO_TAG_HEIGHT / 2,
    borderCurve: 'continuous',
    shadowColor: '#000000',
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  heroTagPill: {
    minHeight: HERO_TAG_HEIGHT,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: HERO_TAG_HEIGHT / 2,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTagText: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '700',
    letterSpacing: -0.15,
  },
  homeAnchorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerPillTitle: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  boundHeaderPill: {
    maxWidth: '100%',
  },
  boundHeaderPillContent: {
    paddingHorizontal: 14,
    paddingVertical: 5,
  },
  boundHeaderTextCol: {
    alignItems: 'center',
    maxWidth: 210,
  },
  boundHeaderTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  boundHeaderScopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  boundHeaderScope: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  bottomBlurWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  composerDockOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
  },
  scrollToBottomRow: {
    alignItems: 'center',
    marginBottom: CHAT_METRICS.returnToLatestGap,
  },
  disconnectedWrap: {
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  disconnectedCard: {
    borderRadius: 20,
    borderCurve: 'continuous',
    padding: 24,
    alignItems: 'center',
    gap: 10,
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
  },
  disconnectedIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  disconnectedTitle: {
    fontSize: 18,
    fontWeight: '600',
    textAlign: 'center',
  },
  disconnectedDesc: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  disconnectedCta: {
    marginTop: 8,
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disconnectedCtaText: {
    fontSize: 15,
    fontWeight: '600',
  },
  modelButton: {
    height: 44,
    width: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    borderCurve: 'continuous',
    borderRadius: 16,
    maxWidth: 720,
  },
  targetButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 12,
    gap: 8,
  },
  contextPillTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    letterSpacing: -0.15,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  bannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
  },
  inlineSystemCard: {
    padding: 13,
    borderRadius: 16,
    borderCurve: 'continuous',
    gap: 10,
  },
  inlineCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  inlineCardTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  inlineCardTitle: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '600',
  },
  inlineCardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  inlineActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    minHeight: 32,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  inlineActionPillText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  extractPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  extractPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 9999,
  },
  extractPillText: {
    fontSize: 12,
    fontWeight: '500',
  },
  localCard: {
    alignSelf: 'stretch',
    alignItems: 'flex-start',
    gap: 9,
    padding: 16,
    borderRadius: 18,
    marginVertical: 6,
  },
  welcomeScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 20,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  welcomeEditorial: {
    alignItems: 'center',
    gap: 14,
  },
  homeBubble: {
    alignSelf: 'flex-end',
    maxWidth: '84%',
    borderRadius: 22,
    borderCurve: 'continuous',
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  homeAiBubble: {
    alignSelf: 'flex-start',
    maxWidth: '92%',
    borderRadius: 22,
    borderCurve: 'continuous',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  userBubbleText: {
    fontSize: 16,
    lineHeight: 22,
  },
  welcomeTitle: {
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  welcomeLead: {
    fontSize: 14.5,
    lineHeight: 21,
  },
  starterChipList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  starterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  starterChipText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  centerLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messagesList: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    gap: 12,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  boundEmpty: {
    paddingTop: 24,
    gap: 8,
  },
  msgRow: {
    width: '100%',
  },
  msgRowRight: {
    alignItems: 'flex-end',
  },
  msgRowLeft: {
    alignItems: 'flex-start',
  },
  bubble: {
    maxWidth: '86%',
    paddingHorizontal: 16,
    paddingVertical: 11,
    gap: 8,
  },
  userBubble: {
    borderRadius: 22,
    borderCurve: 'continuous',
  },
  aiBubble: {
    borderRadius: 22,
    borderCurve: 'continuous',
    paddingVertical: 12,
    width: '92%',
  },
  assistantHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  assistantLabel: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  authorTargetBadge: {
    opacity: 0.78,
  },
  authorTargetText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  msgText: {
    fontSize: 15.5,
    lineHeight: 23,
  },
  failedBox: {
    borderRadius: 12,
    borderCurve: 'continuous',
    padding: 10,
    gap: 8,
  },
  statusNote: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  retryBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    minHeight: 30,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  retryBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  resultCard: {
    borderRadius: 12,
    borderCurve: 'continuous',
    padding: 10,
    gap: 8,
  },
  resultTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  resultInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  resultTitle: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  resultSub: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  resultChars: {
    fontSize: 12,
    fontWeight: '600',
  },
  resultActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 16,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  resultActionBtn: {
    paddingVertical: 2,
  },
  resultActionText: {
    fontSize: 13,
    fontWeight: '600',
  },
  composerDock: {
    gap: 8,
    paddingTop: 4,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  quickChipsContainer: {
    position: 'relative',
  },
  quickChipsRow: {
    paddingLeft: 16,
    paddingRight: 32,
    gap: 8,
  },
  quickChipsFade: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 30,
    flexDirection: 'row',
  },
  fadeStep: {
    flex: 1,
    height: '100%',
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 9999,
    borderCurve: 'continuous',
  },
  quickChipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  composerShadowShell: {
    marginHorizontal: CHAT_METRICS.composerSideInset,
    borderRadius: CHAT_METRICS.composerHeight / 2,
    borderCurve: 'continuous',
    shadowColor: '#000000',
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  composerInner: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 6,
    paddingVertical: 6,
    gap: 4,
    minHeight: CHAT_METRICS.composerHeight,
    borderRadius: CHAT_METRICS.composerHeight / 2,
    borderCurve: 'continuous',
  },
  composerCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerTrailingSlot: {
    minWidth: 36,
    height: 36,
  },
  composerTrailingSlotWide: {
    minWidth: 112,
  },
  composerTrailingLayer: {
    position: 'absolute',
    right: 0,
    top: 0,
  },
  composerLabelBtn: {
    width: 'auto',
    minWidth: 96,
    paddingHorizontal: 14,
  },
  composerLabelText: {
    fontSize: 14,
    fontWeight: '600',
  },
  composerInput: {
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
    maxHeight: 124,
    paddingTop: 7,
    paddingBottom: 7,
    paddingHorizontal: 4,
  },
  sheetRoot: {
    flex: 1,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    height: 54,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '600',
  },
  sheetCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetSearchWrap: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
  },
  sheetSearchInput: {
    height: 40,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    fontSize: 14.5,
  },
  detachRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 6,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  detachText: {
    fontSize: 14,
    fontWeight: '600',
  },
  contextSheetList: {
    padding: 16,
    gap: 14,
  },
  contextGroup: {
    borderRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  contextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  contextRowIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  contextRowText: {
    flex: 1,
    gap: 2,
  },
  contextRowLabel: {
    fontSize: 15,
    fontWeight: '500',
  },
  contextRowValue: {
    fontSize: 12.5,
  },
  contextRowDivider: {
    marginLeft: 56,
  },
  sheetList: {
    padding: 16,
    gap: 8,
  },
  emptySheetText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 32,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  pickerRowText: {
    flex: 1,
    gap: 2,
  },
  pickerTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  pickerMeta: {
    fontSize: 12.5,
  },
  scopeSectionLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 12,
    marginBottom: 4,
    paddingHorizontal: 4,
  },
  variantGroupRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  variantChip: {
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 9999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  variantChipText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
