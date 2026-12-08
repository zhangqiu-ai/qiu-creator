import type {
  AssetRecord,
  Platform as CreatorPlatform,
  Publication,
  PublishAccount,
  VariantView,
  WorkDetail,
} from '@qiu-creator/contracts';
import { PLATFORM_LIMITS } from '@qiu-creator/contracts';
import { buildPreviewModel, deriveWorkVariantBody } from '@qiu-creator/platform-preview';
import type { WechatThemeId } from '@qiu-creator/platform-preview/wechat';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AiCompanion } from '../components/AiCompanion';
import { AiImageStudioModal } from '../components/AiImageStudioModal';
import { CoverPickerSheet } from '../components/CoverPickerSheet';
import { EmptyState } from '../components/EmptyState';
import { ImageLightboxModal, type LightboxItem } from '../components/ImageLightboxModal';
import { InsertAssetModal } from '../components/InsertAssetModal';
import { MarkdownToolbar } from '../components/MarkdownToolbar';
import { PublishChecklistCard, type ChecklistJumpField } from '../components/PublishChecklistCard';
import { RevisionHistorySheet } from '../components/RevisionHistorySheet';
import { SegmentedControl } from '../components/SegmentedControl';
import { StatusBadge } from '../components/StatusBadge';
import { SymbolIcon } from '../components/SymbolIcon';
import { VisualMarkdownView } from '../components/VisualMarkdownView';
import { WechatPreviewWebView } from '../components/WechatPreviewWebView';
import { WechatUploadStepper } from '../components/WechatUploadStepper';
import { WorkAssetsStrip } from '../components/WorkAssetsStrip';
import { WorkMetaSheet } from '../components/WorkMetaSheet';
import { ApiError, formatApiError } from '../lib/client';
import { coverAspectRatioLabel, defaultAspectRatioForPlatform } from '../lib/coverHelpers';
import { countChars, formatRelativeTime, PLATFORM_LABELS, PLATFORM_ORDER } from '../lib/format';
import {
  hapticError,
  hapticLight,
  hapticSelection,
  hapticSuccess,
  hapticWarning,
} from '../lib/haptics';
import { joinFrontMatter, splitFrontMatter } from '../lib/markdown';
import {
  applyMarkdownFormat,
  type MarkdownFormatAction,
  type TextSelection,
} from '../lib/markdownFormatting';
import {
  clearOfflineDraft,
  flushOfflineDrafts,
  getOfflineDraft,
  saveOfflineDraft,
  type OfflineDraft,
} from '../lib/offlineDrafts';
import {
  EMPTY_WORK_MEDIA_BUNDLE,
  loadWorkMediaBundle,
  rewriteWorkMediaBundleOrigin,
  type ResolvedWorkAsset,
  type WorkMediaBundle,
} from '../lib/workMedia';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type Stage = 'create' | 'adapt' | 'publish';
type EditorMode = 'visual' | 'source';

const STAGE_OPTIONS: readonly { value: Stage; label: string }[] = [
  { value: 'create', label: '創作' },
  { value: 'adapt', label: '適配' },
  { value: 'publish', label: '發布' },
];

export interface WorkDetailScreenProps {
  workId: string;
  onBack?: () => void;
  showInlineHeader?: boolean;
}

export function WorkDetailScreen({
  workId,
  onBack,
  showInlineHeader = false,
}: WorkDetailScreenProps): React.JSX.Element {
  const { width } = useWindowDimensions();
  const isPad = width >= 768;
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const { client, status, changeEpoch, activeServerUrl } = useSession();
  const { theme } = useTheme();
  const { colors, v2 } = theme;

  const [stage, setStage] = useState<Stage>('create');
  const [work, setWork] = useState<WorkDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Stage 1: 創作 (Visual & Source Markdown editor)
  const [titleDraft, setTitleDraft] = useState('');
  const [frontMatter, setFrontMatter] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [editorMode, setEditorMode] = useState<EditorMode>('visual');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveStateLabel, setSaveStateLabel] = useState<string>('已同步');
  const [aiOpen, setAiOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [metaSheetOpen, setMetaSheetOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [coverPickerPlatform, setCoverPickerPlatform] = useState<CreatorPlatform | null>(null);
  const [aiImageStudioOpen, setAiImageStudioOpen] = useState(false);
  const [pendingOfflineDraft, setPendingOfflineDraft] = useState<OfflineDraft | null>(null);
  const [hasLocalOfflineDraft, setHasLocalOfflineDraft] = useState(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodySelectionRef = useRef<TextSelection>({ start: 0, end: 0 });
  const flushingDraftsRef = useRef(false);
  const prevStatusRef = useRef(status);

  // Work assets, signed URLs, Lightbox & Insert modal
  const [mediaBundle, setMediaBundle] = useState<WorkMediaBundle>(EMPTY_WORK_MEDIA_BUNDLE);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [insertModalOpen, setInsertModalOpen] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    visible: boolean;
    items: LightboxItem[];
    initialIndex: number;
  }>({ visible: false, items: [], initialIndex: 0 });
  const mediaReqSeqRef = useRef(0);

  useEffect(() => {
    setMediaBundle((prev) => rewriteWorkMediaBundleOrigin(prev, activeServerUrl));
  }, [activeServerUrl]);

  // Stage 2: 適配 (4-platform variants)
  const [platform, setPlatform] = useState<CreatorPlatform>('xiaohongshu');
  const [variants, setVariants] = useState<VariantView[]>([]);
  const [variantTitle, setVariantTitle] = useState('');
  const [variantSummary, setVariantSummary] = useState('');
  const [variantTagsText, setVariantTagsText] = useState('');
  const [variantSaving, setVariantSaving] = useState(false);
  const [variantSavedNote, setVariantSavedNote] = useState<string | null>(null);

  // Stage 3: 發布 (Preview + Publish Checklist + WeChat Draft Delivery)
  const [publishAccounts, setPublishAccounts] = useState<PublishAccount[]>([]);
  const [publications, setPublications] = useState<Publication[]>([]);
  const [sendingDraft, setSendingDraft] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [stepperDismissed, setStepperDismissed] = useState(false);

  const refreshMedia = useCallback(
    async (detail: WorkDetail, variantList: readonly VariantView[]) => {
      const seq = mediaReqSeqRef.current + 1;
      mediaReqSeqRef.current = seq;
      setMediaLoading(true);
      try {
        const bundle = await loadWorkMediaBundle(client, detail, variantList);
        if (mediaReqSeqRef.current === seq) {
          setMediaBundle(bundle);
        }
      } catch {
        // Non-fatal: keep existing bundle or empty fallback
      } finally {
        if (mediaReqSeqRef.current === seq) {
          setMediaLoading(false);
        }
      }
    },
    [client],
  );

  const loadWork = useCallback(async () => {
    try {
      const [detail, variantList] = await Promise.all([
        client.works.get(workId),
        client.variants.list(workId),
      ]);
      const split = splitFrontMatter(detail.markdown);
      setWork(detail);
      setTitleDraft(detail.title);
      setFrontMatter(split.frontMatter);
      setBodyDraft(split.bodyContent);
      setDirty(false);
      setSaveStateLabel('已同步');
      setVariants(variantList.items);
      setError(null);
      void refreshMedia(detail, variantList.items);

      // Check for any local unsynced offline draft for this work
      const localDraft = await getOfflineDraft(workId);
      if (localDraft !== null) {
        if (localDraft.title !== detail.title || localDraft.body !== detail.markdown) {
          setPendingOfflineDraft(localDraft);
          setHasLocalOfflineDraft(true);
        } else {
          await clearOfflineDraft(workId);
          setPendingOfflineDraft(null);
          setHasLocalOfflineDraft(false);
        }
      } else {
        setPendingOfflineDraft(null);
        setHasLocalOfflineDraft(false);
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [client, workId, refreshMedia]);

  const loadPublishing = useCallback(async () => {
    try {
      const [accountsRes, workPubsRes] = await Promise.all([
        client.publishing.accounts(),
        client.publishing.forWork(workId),
      ]);
      setPublishAccounts(accountsRes.items);
      setPublications(workPubsRes.items);
    } catch {
      // Non-fatal: publishing requires owner token; keep UI graceful
    }
  }, [client, workId]);

  useEffect(() => {
    setLoading(true);
    void loadWork();
  }, [loadWork]);

  useEffect(() => {
    if (stage === 'publish') {
      void loadPublishing();
    }
  }, [stage, loadPublishing, changeEpoch]);

  // Reload work on remote changes if user isn't mid-edit
  useEffect(() => {
    if (changeEpoch === 0 || dirty) return;
    void loadWork();
  }, [changeEpoch, dirty, loadWork]);

  // Sync variant form fields whenever active platform or variants list changes
  const activeVariant = useMemo(
    () => variants.find((v) => v.platform === platform) ?? null,
    [variants, platform],
  );

  useEffect(() => {
    if (activeVariant === null) return;
    setVariantTitle(activeVariant.title);
    setVariantSummary(activeVariant.summary ?? '');
    setVariantTagsText(activeVariant.tags.join(' '));
    setVariantSavedNote(null);
  }, [activeVariant]);

  const fullMarkdown = useMemo(
    () => joinFrontMatter(frontMatter, bodyDraft),
    [frontMatter, bodyDraft],
  );

  const saveWork = useCallback(
    async (manual = false) => {
      if (work === null || saving) return;
      const cleanTitle = titleDraft.trim() === '' ? work.title : titleDraft.trim();
      setSaving(true);
      setSaveStateLabel('儲存中…');
      try {
        const updated = await client.works.patch(work.id, {
          base_revision: work.current_revision_id,
          title: cleanTitle,
          markdown: fullMarkdown,
        });
        setWork(updated);
        setDirty(false);
        setSaveStateLabel('已儲存');
        await clearOfflineDraft(work.id);
        setHasLocalOfflineDraft(false);
        setPendingOfflineDraft(null);
        if (manual) hapticSuccess();
        // Refresh variants & signed media URLs so derived fields and new images stay in sync
        const refreshedVariants = await client.variants.list(work.id);
        setVariants(refreshedVariants.items);
        void refreshMedia(updated, refreshedVariants.items);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          hapticWarning();
          setSaveStateLabel('版本衝突（409）');
          Alert.alert(
            '版本衝突（409）',
            '這篇作品已在 Mac 或其他裝置更新，為保護原稿未覆蓋。要重新載入最新版本嗎？',
            [
              { text: '留在目前草稿', style: 'cancel' },
              {
                text: '重新載入最新',
                style: 'destructive',
                onPress: () => {
                  void loadWork();
                },
              },
            ],
          );
        } else if (
          !(err instanceof ApiError) ||
          status === 'offline' ||
          status === 'reconnecting'
        ) {
          await saveOfflineDraft({
            workId: work.id,
            title: cleanTitle,
            body: fullMarkdown,
            baseRevision: work.current_revision_id,
          });
          setHasLocalOfflineDraft(true);
          setSaveStateLabel('已暫存本機');
          hapticWarning();
        } else {
          hapticError();
          setSaveStateLabel('儲存失敗');
          if (manual) Alert.alert('儲存失敗', formatApiError(err));
        }
      } finally {
        setSaving(false);
      }
    },
    [work, saving, titleDraft, fullMarkdown, client, status, loadWork, refreshMedia],
  );

  // Auto-flush offline drafts whenever connection returns to online
  useEffect(() => {
    const prevStatus = prevStatusRef.current;
    prevStatusRef.current = status;

    if (status !== 'online' || work === null || flushingDraftsRef.current) return;
    if (prevStatus === 'online' && !hasLocalOfflineDraft) return;

    flushingDraftsRef.current = true;
    void (async () => {
      try {
        const results = await flushOfflineDrafts(client);
        const currentResult = results.find((r) => r.workId === workId);
        if (currentResult === undefined) return;

        if (currentResult.status === 'synced' && currentResult.updatedWork !== undefined) {
          const synced = currentResult.updatedWork;
          setWork(synced);
          setDirty(false);
          setHasLocalOfflineDraft(false);
          setPendingOfflineDraft(null);
          setSaveStateLabel('已自動續傳');
          hapticSuccess();
          const refreshedVariants = await client.variants.list(synced.id);
          setVariants(refreshedVariants.items);
          void refreshMedia(synced, refreshedVariants.items);
        } else if (currentResult.status === 'conflict') {
          hapticWarning();
          setSaveStateLabel('續傳衝突（409）');
          Alert.alert(
            '離線草稿版本衝突（409）',
            '連回 Mac 後發現這篇作品已在其他裝置更新。為保護原稿，你的本機草稿已保留且未覆蓋遠端內容。',
            [
              { text: '保留本機草稿', style: 'cancel' },
              {
                text: '重新載入最新',
                style: 'destructive',
                onPress: () => {
                  void clearOfflineDraft(workId).then(() => {
                    setHasLocalOfflineDraft(false);
                    setPendingOfflineDraft(null);
                    void loadWork();
                  });
                },
              },
            ],
          );
        }
      } finally {
        flushingDraftsRef.current = false;
      }
    })();
  }, [status, work, workId, hasLocalOfflineDraft, client, loadWork, refreshMedia]);

  const handleRestoreOfflineDraft = useCallback(() => {
    if (pendingOfflineDraft === null) return;
    hapticSuccess();
    const split = splitFrontMatter(pendingOfflineDraft.body);
    setTitleDraft(pendingOfflineDraft.title);
    setFrontMatter(split.frontMatter);
    setBodyDraft(split.bodyContent);
    setDirty(true);
    setSaveStateLabel('已恢復本機草稿');
    setPendingOfflineDraft(null);
  }, [pendingOfflineDraft]);

  const handleDiscardOfflineDraft = useCallback(() => {
    hapticLight();
    void clearOfflineDraft(workId).then(() => {
      setPendingOfflineDraft(null);
      setHasLocalOfflineDraft(false);
    });
  }, [workId]);

  const handleApplyMarkdownFormat = useCallback(
    (action: MarkdownFormatAction) => {
      const result = applyMarkdownFormat(bodyDraft, bodySelectionRef.current, action);
      bodySelectionRef.current = result.selection;
      setBodyDraft(result.text);
      setDirty(true);
      setSaveStateLabel('尚未儲存');
    },
    [bodyDraft],
  );

  const handleRevisionRestored = useCallback(
    (updatedWork: WorkDetail) => {
      const split = splitFrontMatter(updatedWork.markdown);
      setWork(updatedWork);
      setTitleDraft(updatedWork.title);
      setFrontMatter(split.frontMatter);
      setBodyDraft(split.bodyContent);
      setDirty(false);
      setSaveStateLabel('已恢復版本');
      setPendingOfflineDraft(null);
      setHasLocalOfflineDraft(false);
      void clearOfflineDraft(updatedWork.id);
      void client.variants.list(updatedWork.id).then((res) => {
        setVariants(res.items);
        void refreshMedia(updatedWork, res.items);
      });
    },
    [client, refreshMedia],
  );

  const handleMetaUpdated = useCallback(
    (updatedWork?: WorkDetail) => {
      if (updatedWork !== undefined) {
        setWork(updatedWork);
      } else {
        void loadWork();
      }
    },
    [loadWork],
  );

  const handleWorkTrashed = useCallback(() => {
    void clearOfflineDraft(workId);
    if (onBack !== undefined) {
      onBack();
    } else if (router.canGoBack()) {
      router.back();
    }
  }, [workId, onBack, router]);

  const handleSelectVariantCover = useCallback(
    async (assetId: string, targetPlatform?: CreatorPlatform) => {
      if (work === null) return;
      const plat = targetPlatform ?? platform;
      const targetVariant = variants.find((v) => v.platform === plat);
      try {
        const updated = await client.variants.patch(work.id, plat, {
          base_revision: targetVariant?.revision ?? 0,
          cover: { asset_id: assetId },
        });
        const nextVariants = variants.map((v) => (v.platform === plat ? updated : v));
        setVariants(nextVariants);
        await refreshMedia(work, nextVariants);
        hapticSuccess();
        setVariantSavedNote(`已更新 ${PLATFORM_LABELS[plat]} 封面`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          hapticWarning();
          Alert.alert('平台版本衝突（409）', '該平台設定已在其他裝置更新，將重新載入最新內容。', [
            {
              text: '重新載入',
              onPress: () => {
                void loadWork();
              },
            },
          ]);
        } else {
          hapticError();
          Alert.alert('更新封面失敗', formatApiError(err));
        }
      }
    },
    [work, platform, variants, client, refreshMedia, loadWork],
  );

  const openLightbox = useCallback((items: LightboxItem[], initialIndex = 0) => {
    if (items.length === 0) return;
    setLightboxState({ visible: true, items, initialIndex });
  }, []);

  const handlePressStripAsset = useCallback(
    (asset: ResolvedWorkAsset) => {
      const viewable: LightboxItem[] = [];
      let targetIndex = 0;
      for (const item of mediaBundle.assets) {
        const uri = item.fullUrl ?? item.thumbUrl;
        if (uri === null || item.missing) continue;
        if (item.key === asset.key) {
          targetIndex = viewable.length;
        }
        viewable.push({ uri, caption: item.label });
      }
      if (viewable.length === 0) {
        Alert.alert(asset.label, asset.missing ? '找不到此素材檔案。' : '素材尚未準備就緒。');
        return;
      }
      openLightbox(viewable, targetIndex);
    },
    [mediaBundle.assets, openLightbox],
  );

  const handleInsertAsset = useCallback(
    async (asset: AssetRecord) => {
      if (work === null) return;
      if (work.type === 'image') {
        await client.workAssets.link(work.id, { asset_id: asset.id, role: 'body' });
        await loadWork();
        return;
      }
      try {
        const attached = await client.works.attachMedia(work.id, asset.id);
        const rawLabel = asset.display_name ?? asset.original_name ?? '圖片';
        const alt = rawLabel.replace(/\.[^.]+$/, '');
        const trimmed = bodyDraft.trimEnd();
        const nextBody =
          trimmed === ''
            ? `![${alt}](${attached.src})\n`
            : `${trimmed}\n\n![${alt}](${attached.src})\n`;
        const nextFull = joinFrontMatter(frontMatter, nextBody);
        setBodyDraft(nextBody);
        const cleanTitle = titleDraft.trim() === '' ? work.title : titleDraft.trim();
        const updated = await client.works.patch(work.id, {
          base_revision: work.current_revision_id,
          title: cleanTitle,
          markdown: nextFull,
        });
        setWork(updated);
        setDirty(false);
        setSaveStateLabel('已儲存');
        const refreshedVariants = await client.variants.list(work.id);
        setVariants(refreshedVariants.items);
        await refreshMedia(updated, refreshedVariants.items);
      } catch (err) {
        if (
          err instanceof ApiError &&
          err.status === 409 &&
          err.code === 'attach_external_unsupported'
        ) {
          await client.workAssets.link(work.id, { asset_id: asset.id, role: 'body' });
          await loadWork();
          return;
        }
        throw err;
      }
    },
    [work, client, bodyDraft, frontMatter, titleDraft, loadWork, refreshMedia],
  );

  // Debounced auto-save after typing pauses
  useEffect(() => {
    if (!dirty || work === null) return;
    if (autoSaveTimerRef.current !== null) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      void saveWork(false);
    }, 1800);
    return () => {
      if (autoSaveTimerRef.current !== null) clearTimeout(autoSaveTimerRef.current);
    };
  }, [dirty, bodyDraft, titleDraft, work, saveWork]);

  const handleSaveVariant = async () => {
    if (work === null || activeVariant === null || variantSaving) return;
    setVariantSaving(true);
    setVariantSavedNote(null);
    const parsedTags = variantTagsText
      .split(/[\s,，#]+/)
      .map((t) => t.trim())
      .filter((t) => t !== '');

    try {
      const limits = PLATFORM_LIMITS[platform];
      const updated = await client.variants.patch(work.id, platform, {
        base_revision: activeVariant.revision,
        title: variantTitle.trim() === '' ? null : variantTitle.trim(),
        tags: parsedTags,
        ...(limits.summaryMaxChars !== null
          ? { summary: variantSummary.trim() === '' ? null : variantSummary.trim() }
          : {}),
      });
      setVariants((prev) => prev.map((v) => (v.platform === platform ? updated : v)));
      hapticSuccess();
      setVariantSavedNote(`已儲存 ${PLATFORM_LABELS[platform]} 適配設定`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        hapticWarning();
        Alert.alert('平台版本衝突（409）', '該平台欄位已在其他裝置更新，將重新載入最新內容。', [
          {
            text: '重新載入',
            onPress: () => {
              void loadWork();
            },
          },
        ]);
      } else {
        hapticError();
        Alert.alert('儲存失敗', formatApiError(err));
      }
    } finally {
      setVariantSaving(false);
    }
  };

  const handleWechatThemeChange = (nextTheme: WechatThemeId) => {
    if (work === null) return;
    const wechatVariant = variants.find((v) => v.platform === 'wechat_mp');
    if (wechatVariant === undefined) return;
    void client.variants
      .patch(work.id, 'wechat_mp', {
        base_revision: wechatVariant.revision,
        layout_theme: nextTheme,
      })
      .then((updated) => {
        setVariants((prev) => prev.map((v) => (v.platform === 'wechat_mp' ? updated : v)));
      })
      .catch(() => undefined);
  };

  const handleSendWechatDraft = async () => {
    if (work === null || sendingDraft) return;
    const account = publishAccounts[0];
    if (account === undefined) {
      Alert.alert(
        '尚未連結公眾號帳號',
        '請先在 Mac 端完成公眾號與 Cloudflare Relay 設定（金鑰僅存於 Mac）。',
      );
      return;
    }

    const wechatVariant = variants.find((v) => v.platform === 'wechat_mp');
    const variantCover = wechatVariant?.cover ?? null;
    const coverAssetId: string | null =
      variantCover !== null && 'asset_id' in variantCover
        ? variantCover.asset_id
        : work.media?.cover?.kind === 'image'
          ? work.media.cover.item.asset_id
          : null;

    if (coverAssetId === null) {
      hapticWarning();
      Alert.alert(
        '尚未指定公眾號封面',
        '傳送到公眾號草稿箱需要一張 2.35:1 封面圖，你可以立即從本篇素材挑選或使用 AI 生成封面。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '更換／AI 生成封面',
            onPress: () => {
              setCoverPickerPlatform('wechat_mp');
              setCoverPickerOpen(true);
            },
          },
        ],
      );
      return;
    }

    const existingDraft = publications.find(
      (p) => p.account_id === account.id && p.status === 'succeeded',
    );
    setSendingDraft(true);
    hapticLight();
    try {
      const pub = await client.publishing.send(work.id, {
        account_id: account.id,
        base_revision: work.current_revision_id,
        action: existingDraft !== undefined ? 'update' : 'create',
        cover_asset_id: coverAssetId,
        fields: {
          title: (wechatVariant?.title || titleDraft || work.title).slice(0, 64),
          digest: (wechatVariant?.summary ?? '').slice(0, 120),
          author: '',
          content_source_url: '',
          need_open_comment: false,
          only_fans_can_comment: false,
        },
        figures: [],
      });
      setPublications((prev) => [pub, ...prev.filter((p) => p.id !== pub.id)]);
      setActiveTaskId(pub.id);
      setStepperDismissed(false);
      hapticSuccess();
    } catch (err) {
      hapticError();
      Alert.alert('傳送失敗', formatApiError(err));
    } finally {
      setSendingDraft(false);
    }
  };

  const platformPreviewImages = useMemo<LightboxItem[]>(() => {
    const items: LightboxItem[] = [];
    const seen = new Set<string>();
    const push = (uri: string | null | undefined, caption: string) => {
      if (typeof uri !== 'string' || uri === '' || seen.has(uri)) return;
      seen.add(uri);
      items.push({ uri, caption });
    };

    if (activeVariant !== null) {
      if (activeVariant.cover !== null && 'asset_id' in activeVariant.cover) {
        const id = activeVariant.cover.asset_id;
        push(mediaBundle.assetFullUrls[id] ?? mediaBundle.assetThumbUrls[id], '封面');
      }
      for (const id of activeVariant.images) {
        push(mediaBundle.assetFullUrls[id] ?? mediaBundle.assetThumbUrls[id], '配圖');
      }
    }

    if (items.length === 0) {
      for (const asset of mediaBundle.assets) {
        if (asset.missing) continue;
        push(asset.fullUrl ?? asset.thumbUrl, asset.label);
      }
    }
    return items;
  }, [activeVariant, mediaBundle]);

  const previewModel = useMemo(() => {
    if (work === null) return null;
    const derived = deriveWorkVariantBody(
      { title: titleDraft, markdown: fullMarkdown, description: bodyDraft },
      platform,
    );
    const urls = platformPreviewImages.map((item) => item.uri);
    return buildPreviewModel({
      platform,
      title: activeVariant?.title ?? titleDraft,
      body: derived.text,
      tags: activeVariant?.tags ?? work.tags,
      coverUrl: urls[0] ?? null,
      imageUrls: urls,
      imageCount: urls.length > 0 ? urls.length : (activeVariant?.images.length ?? 0),
      workType: work.type,
    });
  }, [work, titleDraft, fullMarkdown, bodyDraft, platform, activeVariant, platformPreviewImages]);

  const handleJumpToAdapt = useCallback(
    (field: ChecklistJumpField) => {
      if (field === 'body' || field === 'images') {
        setStage('create');
        return;
      }
      setStage('adapt');
      if (field === 'cover') {
        setCoverPickerPlatform(platform);
        setCoverPickerOpen(true);
      }
    },
    [platform],
  );

  if (loading && work === null) {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg }]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  if (error !== null || work === null) {
    return (
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        <EmptyState
          icon="exclamationmark.triangle.fill"
          title="無法開啟作品"
          description={error ?? '找不到這篇作品。'}
          actionLabel="重新載入"
          onAction={() => void loadWork()}
        />
      </View>
    );
  }

  const limits = PLATFORM_LIMITS[platform];
  const latestPub = publications[0] ?? null;
  const checklistRefreshKey = `${work.current_revision_id}:${String(activeVariant?.revision ?? 0)}:${platform}:${String(publishAccounts.length)}`;
  const activeUploadTaskId = activeTaskId ?? latestPub?.id ?? null;
  const showWechatStepper = !stepperDismissed && activeUploadTaskId !== null;

  const activeCoverAssetId: string | null =
    activeVariant?.cover !== null &&
    activeVariant?.cover !== undefined &&
    'asset_id' in activeVariant.cover
      ? activeVariant.cover.asset_id
      : work.media?.cover?.kind === 'image'
        ? work.media.cover.item.asset_id
        : null;
  const activeCoverUri: string | null =
    activeCoverAssetId !== null
      ? (mediaBundle.assetFullUrls[activeCoverAssetId] ??
        mediaBundle.assetThumbUrls[activeCoverAssetId] ??
        null)
      : (platformPreviewImages[0]?.uri ?? null);
  const coverRatioLabel = coverAspectRatioLabel(defaultAspectRatioForPlatform(platform));

  const effectiveCoverPlatform = coverPickerPlatform ?? platform;
  const effectiveCoverVariant = variants.find((v) => v.platform === effectiveCoverPlatform) ?? null;
  const effectiveCoverAssetId: string | null =
    effectiveCoverVariant?.cover !== null &&
    effectiveCoverVariant?.cover !== undefined &&
    'asset_id' in effectiveCoverVariant.cover
      ? effectiveCoverVariant.cover.asset_id
      : work.media?.cover?.kind === 'image'
        ? work.media.cover.item.asset_id
        : null;

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      {/* Top Bar (inline header for iPad or custom nav) + 3-Stage Switcher */}
      <View
        style={[
          styles.topChrome,
          {
            backgroundColor: colors.surface,
            borderBottomColor: colors.line,
            borderBottomWidth: theme.hairline,
          },
        ]}
      >
        {showInlineHeader && (
          <View style={styles.inlineHeaderRow}>
            {onBack !== undefined && (
              <Pressable
                onPress={() => {
                  hapticLight();
                  onBack();
                }}
                style={styles.backBtn}
              >
                <SymbolIcon name="chevron.left" size={16} color={colors.accent} weight="semibold" />
                <Text style={[styles.backText, { color: colors.accent }]}>作品庫</Text>
              </Pressable>
            )}
            <Text style={[styles.inlineTitle, { color: colors.ink }]} numberOfLines={1}>
              {titleDraft || work.title}
            </Text>
            <StatusBadge status={work.status} />
          </View>
        )}

        <View style={styles.stageRow}>
          <View style={styles.stageSegment}>
            <SegmentedControl options={STAGE_OPTIONS} value={stage} onChange={setStage} />
          </View>
          <Pressable
            onPress={() => {
              hapticLight();
              setAiOpen((prev) => !prev);
            }}
            accessibilityLabel="開啟頁間 AI 助手"
            style={({ pressed }) => [
              styles.aiBtn,
              {
                backgroundColor: aiOpen ? v2.accentAi : colors.sunken,
                borderColor: aiOpen ? v2.accentAi : colors.line,
                borderWidth: theme.hairline,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <SymbolIcon
              name="sparkles"
              size={14}
              color={aiOpen ? '#ffffff' : v2.accentAi}
              weight="semibold"
            />
            <Text style={[styles.aiBtnText, { color: aiOpen ? '#ffffff' : colors.ink }]}>
              AI 助手
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              hapticLight();
              setHistoryOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="版本歷史"
            style={({ pressed }) => [
              styles.headerIconBtn,
              {
                backgroundColor: colors.sunken,
                borderColor: colors.line,
                borderWidth: theme.hairline,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <SymbolIcon
              name="clock.arrow.circlepath"
              size={15}
              color={colors.ink2}
              weight="medium"
            />
          </Pressable>

          <Pressable
            onPress={() => {
              hapticLight();
              setMetaSheetOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="更多與作品管理"
            style={({ pressed }) => [
              styles.headerIconBtn,
              {
                backgroundColor: colors.sunken,
                borderColor: colors.line,
                borderWidth: theme.hairline,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <SymbolIcon name="ellipsis" size={16} color={colors.ink2} weight="semibold" />
          </Pressable>
        </View>
      </View>

      {/* Offline Draft Recovery / Local Safekeeping Banner */}
      {pendingOfflineDraft !== null ? (
        <View
          style={[
            styles.offlineBanner,
            {
              backgroundColor: colors.warnSoft,
              borderBottomColor: `${colors.warn}33`,
              borderBottomWidth: theme.hairline,
            },
          ]}
        >
          <View style={styles.offlineBannerInfo}>
            <SymbolIcon name="exclamationmark.triangle.fill" size={14} color={colors.warn} />
            <Text style={[styles.offlineBannerText, { color: colors.warn }]} numberOfLines={1}>
              發現本機未同步草稿
            </Text>
          </View>
          <View style={styles.offlineBannerActions}>
            <Pressable
              onPress={handleRestoreOfflineDraft}
              style={({ pressed }) => [
                styles.offlineActionBtn,
                { backgroundColor: colors.warn, opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Text style={styles.offlineActionPrimaryText}>恢復</Text>
            </Pressable>
            <Pressable
              onPress={handleDiscardOfflineDraft}
              style={({ pressed }) => [
                styles.offlineActionBtn,
                {
                  backgroundColor: colors.surface,
                  borderColor: `${colors.warn}44`,
                  borderWidth: theme.hairline,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Text style={[styles.offlineActionSecondaryText, { color: colors.warn }]}>捨棄</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        hasLocalOfflineDraft && (
          <View
            style={[
              styles.offlinePillBar,
              {
                backgroundColor: colors.warnSoft,
                borderBottomColor: `${colors.warn}33`,
                borderBottomWidth: theme.hairline,
              },
            ]}
          >
            <SymbolIcon name="icloud.slash" size={13} color={colors.warn} />
            <Text style={[styles.offlineBannerText, { color: colors.warn }]} numberOfLines={1}>
              已暫存本機，連回 Mac 後自動續傳
            </Text>
          </View>
        )
      )}

      {/* Main Content + iPad Right AI Panel */}
      <View style={styles.workspaceRow}>
        <KeyboardAvoidingView
          style={styles.mainPane}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={100}
        >
          {stage === 'create' && (
            <View style={styles.editorContainer}>
              <ScrollView
                style={styles.editorScroll}
                contentContainerStyle={styles.editorContent}
                keyboardDismissMode="interactive"
              >
                <TextInput
                  value={titleDraft}
                  onChangeText={(text) => {
                    setTitleDraft(text);
                    setDirty(true);
                    setSaveStateLabel('尚未儲存');
                  }}
                  placeholder="作品標題"
                  placeholderTextColor={colors.ink3}
                  style={[styles.docTitleInput, { color: colors.ink }]}
                  multiline
                />
                <View
                  style={[
                    styles.titleRule,
                    { backgroundColor: colors.line, height: theme.hairline },
                  ]}
                />

                {/* Work Assets Strip (本篇素材) */}
                <WorkAssetsStrip
                  assets={mediaBundle.assets}
                  loading={mediaLoading}
                  onPressAsset={(asset) => {
                    handlePressStripAsset(asset);
                  }}
                  onPressInsert={() => {
                    setInsertModalOpen(true);
                  }}
                />

                {editorMode === 'visual' ? (
                  <VisualMarkdownView
                    bodyContent={bodyDraft}
                    resolveImage={mediaBundle.resolveMarkdownImage}
                    onPressImage={(uri, caption) => {
                      openLightbox([{ uri, caption }], 0);
                    }}
                    onRequestEdit={() => {
                      hapticSelection();
                      setEditorMode('source');
                    }}
                  />
                ) : (
                  <TextInput
                    value={bodyDraft}
                    onChangeText={(text) => {
                      setBodyDraft(text);
                      setDirty(true);
                      setSaveStateLabel('尚未儲存');
                    }}
                    onSelectionChange={(event) => {
                      bodySelectionRef.current = event.nativeEvent.selection;
                    }}
                    placeholder="開始用 Markdown 寫作…"
                    placeholderTextColor={colors.ink3}
                    style={[styles.docBodyInput, { color: colors.ink }]}
                    multiline
                    textAlignVertical="top"
                    scrollEnabled={false}
                  />
                )}
              </ScrollView>

              {/* Floating Markdown Formatting Bar in Source Mode */}
              {editorMode === 'source' && (
                <MarkdownToolbar
                  onApplyFormat={handleApplyMarkdownFormat}
                  onInsertImage={() => {
                    setInsertModalOpen(true);
                  }}
                  onOpenAiImage={() => {
                    setAiImageStudioOpen(true);
                  }}
                />
              )}

              {/* Editor Status Bar with 視覺 | 原碼 Toggle */}
              <View
                style={[
                  styles.statusBar,
                  {
                    backgroundColor: colors.surface,
                    borderTopColor: colors.line,
                    borderTopWidth: theme.hairline,
                    paddingBottom: Math.max(10, insets.bottom),
                  },
                ]}
              >
                <View
                  style={[
                    styles.modePill,
                    {
                      backgroundColor: colors.sunken,
                      borderColor: colors.line,
                      borderWidth: theme.hairline,
                    },
                  ]}
                >
                  {(
                    [
                      { value: 'visual', label: '視覺' },
                      { value: 'source', label: '原碼' },
                    ] as const
                  ).map((opt) => {
                    const active = editorMode === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        onPress={() => {
                          if (editorMode === opt.value) return;
                          hapticSelection();
                          setEditorMode(opt.value);
                        }}
                        style={[styles.modePillBtn, active && { backgroundColor: colors.surface }]}
                      >
                        <Text
                          style={[
                            styles.modePillText,
                            {
                              color: active ? colors.ink : colors.ink3,
                              fontWeight: active ? '600' : '500',
                            },
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text
                  style={[styles.statusMeta, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}
                  numberOfLines={1}
                >
                  {countChars(bodyDraft)} 字 · {saveStateLabel}
                </Text>

                <Pressable
                  onPress={() => void saveWork(true)}
                  disabled={saving || !dirty}
                  style={({ pressed }) => [
                    styles.savePill,
                    {
                      backgroundColor: dirty ? colors.accent : colors.sunken,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  {saving ? (
                    <ActivityIndicator size="small" color={colors.onAccent} />
                  ) : (
                    <Text
                      style={[
                        styles.savePillText,
                        { color: dirty ? colors.onAccent : colors.ink3 },
                      ]}
                    >
                      {dirty ? '儲存原稿' : '已同步'}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          )}

          {stage === 'adapt' && (
            <ScrollView
              contentContainerStyle={styles.scrollPane}
              keyboardShouldPersistTaps="handled"
            >
              {/* 4-Platform Switcher */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.platformTabs}
              >
                {PLATFORM_ORDER.map((p) => {
                  const selected = p === platform;
                  return (
                    <Pressable
                      key={p}
                      onPress={() => {
                        hapticSelection();
                        setPlatform(p);
                      }}
                      style={[
                        styles.platformChip,
                        {
                          backgroundColor: selected ? colors.ink : colors.surface,
                          borderColor: selected ? colors.ink : colors.line,
                          borderWidth: theme.hairline,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.platformChipText,
                          { color: selected ? colors.bg : colors.ink2 },
                        ]}
                      >
                        {PLATFORM_LABELS[p]}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Interactive Apple HIG Cover Card (QC-237 / QC-238) */}
              <View
                style={[
                  styles.adaptMediaCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: theme.hairline,
                  },
                ]}
              >
                <View style={styles.coverCardHeader}>
                  <View style={styles.coverCardTitleRow}>
                    <Text style={[styles.formLabel, { color: colors.ink }]}>
                      {PLATFORM_LABELS[platform]} 封面
                    </Text>
                    <View
                      style={[
                        styles.ratioChip,
                        {
                          backgroundColor: colors.sunken,
                          borderColor: colors.line,
                          borderWidth: theme.hairline,
                        },
                      ]}
                    >
                      <Text style={[styles.ratioChipText, { color: colors.ink2 }]}>
                        {coverRatioLabel}
                      </Text>
                    </View>
                  </View>
                  {activeCoverUri !== null && (
                    <Text style={[styles.coverStatusText, { color: colors.ok }]}>已設定</Text>
                  )}
                </View>

                <Pressable
                  onPress={() => {
                    hapticLight();
                    if (activeCoverUri !== null) {
                      openLightbox(
                        [{ uri: activeCoverUri, caption: `${PLATFORM_LABELS[platform]} 封面` }],
                        0,
                      );
                    } else {
                      setCoverPickerPlatform(platform);
                      setCoverPickerOpen(true);
                    }
                  }}
                  accessibilityLabel={
                    activeCoverUri !== null ? '預覽目前封面圖片' : '挑選或生成封面圖片'
                  }
                  style={({ pressed }) => [
                    styles.coverPreviewBox,
                    {
                      backgroundColor: colors.sunken,
                      borderColor: colors.line,
                      borderWidth: theme.hairline,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  {activeCoverUri !== null ? (
                    <>
                      <Image
                        source={{ uri: activeCoverUri }}
                        style={styles.fullImg}
                        contentFit="cover"
                        transition={180}
                      />
                      <View style={[styles.coverTag, { backgroundColor: colors.accent }]}>
                        <Text style={styles.coverTagText}>目前封面</Text>
                      </View>
                    </>
                  ) : (
                    <View style={styles.coverEmptyInner}>
                      <SymbolIcon name="photo.on.rectangle.angled" size={26} color={colors.ink3} />
                      <Text style={[styles.coverEmptyText, { color: colors.ink3 }]}>
                        尚無{PLATFORM_LABELS[platform]}封面圖片
                      </Text>
                    </View>
                  )}
                </Pressable>

                <Pressable
                  onPress={() => {
                    hapticLight();
                    setCoverPickerPlatform(platform);
                    setCoverPickerOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.coverPickerBtn,
                    {
                      backgroundColor: colors.accentSoft,
                      borderColor: `${colors.accent}33`,
                      borderWidth: theme.hairline,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <SymbolIcon name="sparkles" size={14} color={colors.accent} weight="semibold" />
                  <Text style={[styles.coverPickerBtnText, { color: colors.accent }]}>
                    更換／AI 生成封面
                  </Text>
                </Pressable>

                {platformPreviewImages.length > 1 && (
                  <View style={styles.extraImagesWrap}>
                    <Text style={[styles.extraImagesLabel, { color: colors.ink3 }]}>
                      本篇配圖（{platformPreviewImages.length}）
                    </Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.adaptMediaRow}
                    >
                      {platformPreviewImages.map((img, idx) => (
                        <Pressable
                          key={`${img.uri}-${idx}`}
                          onPress={() => {
                            hapticLight();
                            openLightbox(platformPreviewImages, idx);
                          }}
                          style={[
                            styles.adaptMediaThumb,
                            {
                              backgroundColor: colors.sunken,
                              borderColor: colors.line,
                              borderWidth: theme.hairline,
                            },
                          ]}
                        >
                          <Image
                            source={{ uri: img.uri }}
                            style={styles.fullImg}
                            contentFit="cover"
                            transition={150}
                          />
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                )}
              </View>

              {/* Apple HIG Inset Grouped Form */}
              <View
                style={[
                  styles.groupedForm,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: theme.hairline,
                  },
                ]}
              >
                <View style={styles.formRow}>
                  <View style={styles.formLabelRow}>
                    <Text style={[styles.formLabel, { color: colors.ink2 }]}>平台標題</Text>
                    {limits.titleMaxChars !== null && (
                      <Text
                        style={[
                          styles.limitText,
                          {
                            color:
                              Array.from(variantTitle).length > limits.titleMaxChars
                                ? colors.bad
                                : colors.ink3,
                            fontVariant: ['tabular-nums'],
                          },
                        ]}
                      >
                        {Array.from(variantTitle).length} / {limits.titleMaxChars}
                      </Text>
                    )}
                  </View>
                  <TextInput
                    value={variantTitle}
                    onChangeText={setVariantTitle}
                    placeholder="留空則跟隨原稿標題"
                    placeholderTextColor={colors.ink3}
                    style={[styles.formInput, { color: colors.ink }]}
                  />
                </View>

                {limits.summaryMaxChars !== null && (
                  <>
                    <View
                      style={[
                        styles.insetDivider,
                        { backgroundColor: colors.line, height: theme.hairline },
                      ]}
                    />
                    <View style={styles.formRow}>
                      <View style={styles.formLabelRow}>
                        <Text style={[styles.formLabel, { color: colors.ink2 }]}>
                          {platform === 'wechat_mp' ? '文章摘要' : '作品描述'}
                        </Text>
                        <Text
                          style={[
                            styles.limitText,
                            {
                              color:
                                Array.from(variantSummary).length > limits.summaryMaxChars
                                  ? colors.bad
                                  : colors.ink3,
                              fontVariant: ['tabular-nums'],
                            },
                          ]}
                        >
                          {Array.from(variantSummary).length} / {limits.summaryMaxChars}
                        </Text>
                      </View>
                      <TextInput
                        value={variantSummary}
                        onChangeText={setVariantSummary}
                        placeholder="輸入適合此平台的摘要或導語…"
                        placeholderTextColor={colors.ink3}
                        style={[styles.formInputMultiline, { color: colors.ink }]}
                        multiline
                      />
                    </View>
                  </>
                )}

                <View
                  style={[
                    styles.insetDivider,
                    { backgroundColor: colors.line, height: theme.hairline },
                  ]}
                />

                <View style={styles.formRow}>
                  <View style={styles.formLabelRow}>
                    <Text style={[styles.formLabel, { color: colors.ink2 }]}>話題標籤</Text>
                    {limits.tagsMax !== null && (
                      <Text style={[styles.limitText, { color: colors.ink3 }]}>
                        建議不超過 {limits.tagsMax} 個
                      </Text>
                    )}
                  </View>
                  <TextInput
                    value={variantTagsText}
                    onChangeText={setVariantTagsText}
                    placeholder="以空白或逗號分隔，例如：效率工具 創作筆記"
                    placeholderTextColor={colors.ink3}
                    style={[styles.formInput, { color: colors.ink }]}
                  />
                </View>
              </View>

              <Pressable
                onPress={() => void handleSaveVariant()}
                disabled={variantSaving}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: colors.accent, opacity: pressed || variantSaving ? 0.8 : 1 },
                ]}
              >
                {variantSaving ? (
                  <ActivityIndicator size="small" color={colors.onAccent} />
                ) : (
                  <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>
                    儲存 {PLATFORM_LABELS[platform]} 適配設定
                  </Text>
                )}
              </Pressable>

              {variantSavedNote !== null && (
                <View style={[styles.okBanner, { backgroundColor: colors.okSoft }]}>
                  <SymbolIcon name="checkmark.circle.fill" size={15} color={colors.ok} />
                  <Text style={[styles.okBannerText, { color: colors.ok }]}>
                    {variantSavedNote}
                  </Text>
                </View>
              )}
            </ScrollView>
          )}

          {stage === 'publish' && (
            <ScrollView contentContainerStyle={styles.scrollPane}>
              {/* 4-Platform Switcher */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.platformTabs}
              >
                {PLATFORM_ORDER.map((p) => {
                  const selected = p === platform;
                  return (
                    <Pressable
                      key={p}
                      onPress={() => {
                        hapticSelection();
                        setPlatform(p);
                      }}
                      style={[
                        styles.platformChip,
                        {
                          backgroundColor: selected ? colors.ink : colors.surface,
                          borderColor: selected ? colors.ink : colors.line,
                          borderWidth: theme.hairline,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.platformChipText,
                          { color: selected ? colors.bg : colors.ink2 },
                        ]}
                      >
                        {PLATFORM_LABELS[p]}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Live Publish Readiness Checklist (QC-239 / QC-241) */}
              <PublishChecklistCard
                workId={work.id}
                platform={platform}
                refreshKey={checklistRefreshKey}
                onJumpToAdapt={handleJumpToAdapt}
              />

              {/* Live Platform Preview */}
              {platform === 'wechat_mp' ? (
                <>
                  <WechatPreviewWebView
                    title={activeVariant?.title ?? titleDraft}
                    markdown={fullMarkdown}
                    initialTheme={activeVariant?.layout_theme_effective ?? 'sujian'}
                    onSelectTheme={handleWechatThemeChange}
                    resolveImage={mediaBundle.resolveMarkdownImage}
                  />

                  {/* WeChat Draft Delivery Card */}
                  <View
                    style={[
                      styles.deliveryCard,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.line,
                        borderWidth: theme.hairline,
                      },
                    ]}
                  >
                    <View style={styles.deliveryHeader}>
                      <View style={styles.deliveryTitleWrap}>
                        <SymbolIcon name="paperplane.fill" size={16} color={colors.ok} />
                        <Text style={[styles.deliveryTitle, { color: colors.ink }]}>
                          公眾號草稿箱直傳
                        </Text>
                      </View>
                      <Text style={[styles.deliveryStatus, { color: colors.ink3 }]}>
                        {publishAccounts.length > 0
                          ? `已連結：${publishAccounts[0]?.name ?? ''}`
                          : '尚未連結帳號'}
                      </Text>
                    </View>

                    {!showWechatStepper && latestPub !== null && (
                      <Text style={[styles.deliveryMeta, { color: colors.ink2 }]}>
                        最近傳送：{latestPub.status} · {formatRelativeTime(latestPub.updated_at)}
                      </Text>
                    )}

                    {showWechatStepper && (
                      <WechatUploadStepper
                        workId={work.id}
                        taskId={activeUploadTaskId}
                        initialPublication={latestPub}
                        onFinished={(finishedPub) => {
                          setPublications((prev) => [
                            finishedPub,
                            ...prev.filter((p) => p.id !== finishedPub.id),
                          ]);
                        }}
                        onRetrySend={() => {
                          void handleSendWechatDraft();
                        }}
                        onDismiss={() => {
                          setStepperDismissed(true);
                          setActiveTaskId(null);
                        }}
                      />
                    )}

                    <Pressable
                      onPress={() => void handleSendWechatDraft()}
                      disabled={sendingDraft}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        {
                          backgroundColor: colors.ok,
                          opacity: pressed || sendingDraft ? 0.8 : 1,
                        },
                      ]}
                    >
                      {sendingDraft ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                      ) : (
                        <Text style={[styles.primaryBtnText, { color: '#ffffff' }]}>
                          傳到草稿箱
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </>
              ) : (
                previewModel !== null && (
                  <View
                    style={[
                      styles.simCard,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.line,
                        borderWidth: theme.hairline,
                      },
                    ]}
                  >
                    <View style={styles.simHeader}>
                      <Text style={[styles.simPlatform, { color: colors.accent }]}>
                        {PLATFORM_LABELS[platform]} 模擬預覽
                      </Text>
                      <Text
                        style={[
                          styles.simCount,
                          { color: colors.ink3, fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {previewModel.body.length}
                        {previewModel.body.limit !== null ? ` / ${previewModel.body.limit}` : ''} 字
                      </Text>
                    </View>

                    <Text style={[styles.simTitle, { color: colors.ink }]}>
                      {previewModel.title.shown || '未命名作品'}
                    </Text>

                    {platformPreviewImages.length > 0 && (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.simMediaRow}
                      >
                        {platformPreviewImages.map((img, idx) => (
                          <Pressable
                            key={`sim-${idx}`}
                            onPress={() => {
                              hapticLight();
                              openLightbox(platformPreviewImages, idx);
                            }}
                            style={[
                              styles.simMediaThumb,
                              {
                                backgroundColor: colors.sunken,
                                borderColor: colors.line,
                                borderWidth: theme.hairline,
                              },
                            ]}
                          >
                            <Image
                              source={{ uri: img.uri }}
                              style={styles.fullImg}
                              contentFit="cover"
                              transition={150}
                            />
                          </Pressable>
                        ))}
                      </ScrollView>
                    )}

                    <Text style={[styles.simBody, { color: colors.ink2 }]}>
                      {previewModel.body.text || '尚無正文內容。'}
                    </Text>

                    {previewModel.tags.line !== '' && (
                      <Text style={[styles.simTags, { color: colors.accent }]}>
                        {previewModel.tags.line}
                      </Text>
                    )}
                  </View>
                )
              )}
            </ScrollView>
          )}
        </KeyboardAvoidingView>

        {/* AI Companion: right panel on iPad, bottom sheet modal on iPhone */}
        <AiCompanion
          workId={work.id}
          baseRevision={work.current_revision_id}
          bodyMarkdown={bodyDraft}
          mode={isPad ? 'panel' : 'sheet'}
          visible={aiOpen}
          onClose={() => {
            setAiOpen(false);
          }}
          onWorkMutated={() => {
            void loadWork();
          }}
        />
      </View>

      {/* Full-screen Image Lightbox */}
      <ImageLightboxModal
        visible={lightboxState.visible}
        items={lightboxState.items}
        initialIndex={lightboxState.initialIndex}
        onClose={() => {
          setLightboxState((prev) => ({ ...prev, visible: false }));
        }}
      />

      {/* Insert Asset Modal (Mac Asset Library / iPhone Photo Album) */}
      <InsertAssetModal
        visible={insertModalOpen}
        onClose={() => {
          setInsertModalOpen(false);
        }}
        onSelectAsset={handleInsertAsset}
      />

      {/* Revision History Sheet (QC-236) */}
      <RevisionHistorySheet
        visible={historyOpen}
        workId={work.id}
        currentRevisionId={work.current_revision_id}
        onClose={() => {
          setHistoryOpen(false);
        }}
        onRestored={handleRevisionRestored}
      />

      {/* Work Metadata & Trash Sheet (QC-238) */}
      <WorkMetaSheet
        visible={metaSheetOpen}
        work={work}
        onClose={() => {
          setMetaSheetOpen(false);
        }}
        onUpdated={handleMetaUpdated}
        onTrashed={handleWorkTrashed}
      />

      {/* Platform Cover Picker & AI Cover Studio (QC-237) */}
      <CoverPickerSheet
        visible={coverPickerOpen}
        onClose={() => {
          setCoverPickerOpen(false);
          setCoverPickerPlatform(null);
        }}
        workId={work.id}
        baseRevision={work.current_revision_id}
        workTitle={titleDraft || work.title}
        workSummary={effectiveCoverVariant?.summary ?? undefined}
        platform={effectiveCoverPlatform}
        currentCoverAssetId={effectiveCoverAssetId}
        mediaBundle={mediaBundle}
        onSelectCover={(assetId) => handleSelectVariantCover(assetId, effectiveCoverPlatform)}
        onInsertAsset={handleInsertAsset}
      />

      {/* AI Image Studio Modal for Illustrations (QC-237) */}
      <AiImageStudioModal
        visible={aiImageStudioOpen}
        onClose={() => {
          setAiImageStudioOpen(false);
        }}
        workId={work.id}
        baseRevision={work.current_revision_id}
        workTitle={titleDraft || work.title}
        workSummary={activeVariant?.summary ?? undefined}
        initialPurpose="image"
        platform={platform}
        onInsertAsset={handleInsertAsset}
        onPickCover={(assetId) => handleSelectVariantCover(assetId, platform)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topChrome: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 10,
  },
  inlineHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingRight: 6,
  },
  backText: {
    fontSize: 15,
    fontWeight: '600',
  },
  inlineTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stageSegment: {
    flex: 1,
  },
  aiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    minHeight: 38,
    borderRadius: 10,
  },
  aiBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  headerIconBtn: {
    width: 36,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 10,
  },
  offlineBannerInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  offlineBannerText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  offlineBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  offlineActionBtn: {
    paddingHorizontal: 10,
    minHeight: 28,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineActionPrimaryText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  offlineActionSecondaryText: {
    fontSize: 12,
    fontWeight: '600',
  },
  offlinePillBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  workspaceRow: {
    flex: 1,
    flexDirection: 'row',
  },
  mainPane: {
    flex: 1,
  },
  editorContainer: {
    flex: 1,
  },
  editorScroll: {
    flex: 1,
  },
  editorContent: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 60,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  docTitleInput: {
    fontSize: 24,
    fontWeight: '700',
    lineHeight: 32,
    letterSpacing: -0.3,
    paddingVertical: 6,
  },
  titleRule: {
    marginVertical: 12,
  },
  docBodyInput: {
    fontSize: 16.5,
    lineHeight: 28,
    minHeight: 360,
  },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    padding: 2,
  },
  modePillBtn: {
    paddingHorizontal: 10,
    minHeight: 28,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modePillText: {
    fontSize: 12.5,
  },
  statusMeta: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    textAlign: 'center',
  },
  adaptMediaCard: {
    borderRadius: 14,
    padding: 14,
    gap: 12,
  },
  coverCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  coverCardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ratioChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  ratioChipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  coverStatusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  coverPreviewBox: {
    width: '100%',
    height: 152,
    borderRadius: 12,
    overflow: 'hidden',
  },
  coverEmptyInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  coverEmptyText: {
    fontSize: 13,
    fontWeight: '500',
  },
  coverPickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 42,
    borderRadius: 11,
  },
  coverPickerBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  extraImagesWrap: {
    gap: 8,
    paddingTop: 2,
  },
  extraImagesLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  adaptMediaRow: {
    gap: 8,
  },
  adaptMediaThumb: {
    width: 72,
    height: 72,
    borderRadius: 10,
    overflow: 'hidden',
  },
  coverTag: {
    position: 'absolute',
    left: 5,
    top: 5,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  coverTagText: {
    color: '#ffffff',
    fontSize: 9.5,
    fontWeight: '700',
  },
  simMediaRow: {
    gap: 8,
  },
  simMediaThumb: {
    width: 148,
    height: 112,
    borderRadius: 10,
    overflow: 'hidden',
  },
  fullImg: {
    width: '100%',
    height: '100%',
  },
  savePill: {
    paddingHorizontal: 14,
    minHeight: 34,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savePillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  scrollPane: {
    padding: 16,
    paddingBottom: 40,
    gap: 16,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  platformTabs: {
    gap: 8,
  },
  platformChip: {
    paddingHorizontal: 15,
    minHeight: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  platformChipText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  groupedForm: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  formRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  formLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  formLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  limitText: {
    fontSize: 12,
    fontWeight: '500',
  },
  formInput: {
    fontSize: 15.5,
    minHeight: 34,
    paddingVertical: 4,
  },
  formInputMultiline: {
    fontSize: 15,
    lineHeight: 22,
    minHeight: 84,
    textAlignVertical: 'top',
  },
  insetDivider: {
    marginLeft: 14,
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  okBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  okBannerText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  deliveryCard: {
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  deliveryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  deliveryTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  deliveryTitle: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  deliveryStatus: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  deliveryMeta: {
    fontSize: 13,
  },
  simCard: {
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  simHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  simPlatform: {
    fontSize: 13,
    fontWeight: '600',
  },
  simCount: {
    fontSize: 12,
  },
  simTitle: {
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 25,
  },
  simBody: {
    fontSize: 15,
    lineHeight: 23,
  },
  simTags: {
    fontSize: 13.5,
    fontWeight: '500',
  },
});
