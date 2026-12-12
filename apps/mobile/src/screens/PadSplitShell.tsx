import type { Project } from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LiquidGlassView } from '../components/LiquidGlassView';
import { SymbolIcon } from '../components/SymbolIcon';
import { t, useLocale } from '../i18n';
import { projectColor } from '../lib/format';
import { hapticLight, hapticSelection } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { AiBotScreen } from './AiBotScreen';
import { AssetsScreen } from './AssetsScreen';
import { ConnectScreen } from './ConnectScreen';
import { SettingsScreen } from './SettingsScreen';
import { WorkDetailScreen } from './WorkDetailScreen';
import { WorksScreen } from './WorksScreen';

type PadSection = 'ai-bot' | 'works' | 'assets' | 'settings';
type SettingsSubView = 'root' | 'connection';

/**
 * iPadOS 2-column Liquid Glass Split Shell (`width >= 768`):
 * - Left floating Liquid Glass sidebar (`248pt`, `24pt` continuous radius, `12pt` safe-area inset)
 *   with 4 top-level sections (`AI Bot`, `作品`, `素材`, `設置`), Projects list, and a concentric
 *   `14pt` single-layer non-glass bottom Mac connection card.
 * - Right clean content canvas (`bgApp`).
 */
export function PadSplitShell(): React.JSX.Element {
  useLocale();
  const {
    client,
    status,
    activeRoute,
    latencyMs,
    lanLatencyMs,
    remoteLatencyMs,
    sessionName,
    changeEpoch,
  } = useSession();
  const { theme } = useTheme();
  const { colors, v2, isDark, hairline } = theme;

  const [section, setSection] = useState<PadSection>('works');
  const [settingsSubView, setSettingsSubView] = useState<SettingsSubView>('root');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);

  const loadProjects = useCallback(async () => {
    if (status === 'unconfigured') return;
    try {
      const res = await client.projects.list();
      setProjects(res.items.filter((p) => !p.archived));
    } catch {
      // Sidebar stays clean if server is offline
    }
  }, [client, status]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects, changeEpoch]);

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? null;

  const pillActiveFill = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.96)';
  const insetCardBg = isDark ? 'rgba(0, 0, 0, 0.22)' : 'rgba(36, 36, 41, 0.04)';
  const insetCardBorder = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(36, 36, 41, 0.07)';

  const effectiveLatency = (activeRoute === 'lan' ? lanLatencyMs : remoteLatencyMs) ?? latencyMs;
  const routeLabel = activeRoute === 'lan' ? t('mobile.pillLan') : t('mobile.pillRemote');

  const dotColor =
    status === 'online'
      ? isDark
        ? '#4CDB90'
        : colors.ok
      : status === 'reconnecting'
        ? isDark
          ? '#FABE52'
          : colors.warn
        : status === 'unconfigured'
          ? colors.ink3
          : isDark
            ? '#FF7A75'
            : colors.bad;

  const connectionLine =
    status === 'online'
      ? effectiveLatency !== null
        ? t('mobile.connRouteLatency', { label: routeLabel, ms: effectiveLatency })
        : routeLabel
      : status === 'reconnecting'
        ? t('mobile.pillChecking')
        : status === 'unconfigured'
          ? t('mobile.pillNotConnected')
          : t('mobile.pillOffline');

  const openConnectionSubView = () => {
    setSection('settings');
    setSettingsSubView('connection');
    setSelectedWorkId(null);
  };

  return (
    <SafeAreaView
      style={[styles.root, { backgroundColor: colors.bg }]}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <View style={styles.splitRow}>
        {/* Left Floating Liquid Glass Sidebar */}
        <LiquidGlassView
          variant="regular"
          radius={24}
          elevated
          style={styles.sidebarOuter}
          contentStyle={styles.sidebarInner}
        >
          <View style={styles.brandRow}>
            <Text style={[styles.brandTitle, { color: colors.ink }]} numberOfLines={1}>
              {t('mobile.brandTitle')}
            </Text>
          </View>

          <ScrollView
            contentContainerStyle={styles.sidebarScroll}
            showsVerticalScrollIndicator={false}
          >
            <Text style={[styles.navGroupLabel, { color: colors.ink3 }]}>
              {t('mobile.navWorkspace')}
            </Text>

            <Pressable
              onPress={() => {
                hapticSelection();
                setSection('ai-bot');
                setSelectedWorkId(null);
              }}
              style={[styles.navItem, section === 'ai-bot' && { backgroundColor: pillActiveFill }]}
            >
              <SymbolIcon
                name="sparkles"
                size={16}
                color={section === 'ai-bot' ? v2.accentAi : colors.ink2}
              />
              <Text
                style={[
                  styles.navItemText,
                  {
                    color: colors.ink,
                    fontWeight: section === 'ai-bot' ? '600' : '500',
                  },
                ]}
                numberOfLines={1}
              >
                {t('mobile.headerAiBot')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticSelection();
                setSection('works');
                setSelectedProjectId(null);
                setSelectedWorkId(null);
              }}
              style={[
                styles.navItem,
                section === 'works' &&
                  selectedProjectId === null && { backgroundColor: pillActiveFill },
              ]}
            >
              <SymbolIcon
                name={
                  section === 'works' && selectedProjectId === null ? 'doc.text.fill' : 'doc.text'
                }
                size={16}
                color={section === 'works' && selectedProjectId === null ? colors.ink : colors.ink2}
              />
              <Text
                style={[
                  styles.navItemText,
                  {
                    color: colors.ink,
                    fontWeight: section === 'works' && selectedProjectId === null ? '600' : '500',
                  },
                ]}
                numberOfLines={1}
              >
                {t('mobile.navAllWorks')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticSelection();
                setSection('assets');
                setSelectedWorkId(null);
              }}
              style={[styles.navItem, section === 'assets' && { backgroundColor: pillActiveFill }]}
            >
              <SymbolIcon
                name={
                  section === 'assets'
                    ? 'photo.fill.on.rectangle.fill'
                    : 'photo.on.rectangle.angled'
                }
                size={16}
                color={section === 'assets' ? colors.ink : colors.ink2}
              />
              <Text
                style={[
                  styles.navItemText,
                  {
                    color: colors.ink,
                    fontWeight: section === 'assets' ? '600' : '500',
                  },
                ]}
                numberOfLines={1}
              >
                {t('mobile.headerAssets')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticSelection();
                setSection('settings');
                setSettingsSubView('root');
                setSelectedWorkId(null);
              }}
              style={[
                styles.navItem,
                section === 'settings' && { backgroundColor: pillActiveFill },
              ]}
            >
              <SymbolIcon
                name={section === 'settings' ? 'gearshape.fill' : 'gearshape'}
                size={16}
                color={section === 'settings' ? colors.ink : colors.ink2}
              />
              <Text
                style={[
                  styles.navItemText,
                  {
                    color: colors.ink,
                    fontWeight: section === 'settings' ? '600' : '500',
                  },
                ]}
                numberOfLines={1}
              >
                {t('mobile.tabSettings')}
              </Text>
            </Pressable>

            {projects.length > 0 && (
              <>
                <View
                  style={[
                    styles.sectionDivider,
                    { backgroundColor: colors.line, height: hairline },
                  ]}
                />
                <Text style={[styles.navGroupLabel, { color: colors.ink3 }]}>
                  {t('mobile.navProjects')}
                </Text>
                {projects.map((p) => {
                  const active = section === 'works' && selectedProjectId === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      onPress={() => {
                        hapticSelection();
                        setSection('works');
                        setSelectedProjectId(p.id);
                        setSelectedWorkId(null);
                      }}
                      style={[styles.navItem, active && { backgroundColor: pillActiveFill }]}
                    >
                      <View
                        style={[styles.projectDot, { backgroundColor: projectColor(p.color) }]}
                      />
                      <Text
                        style={[
                          styles.navItemText,
                          {
                            color: colors.ink,
                            fontWeight: active ? '600' : '500',
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {p.name}
                      </Text>
                      <Text
                        style={[
                          styles.projectCount,
                          { color: colors.ink3, fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {p.work_count}
                      </Text>
                    </Pressable>
                  );
                })}
              </>
            )}
          </ScrollView>

          {/* Bottom Concentric 14pt Single-Layer Non-Glass Connection Card (24 - 10 = 14) */}
          <Pressable
            onPress={() => {
              hapticLight();
              openConnectionSubView();
            }}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.pillA11y', { label: connectionLine })}
            style={({ pressed }) => [
              styles.footerCard,
              {
                backgroundColor: insetCardBg,
                borderColor: insetCardBorder,
                borderWidth: hairline,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <View style={[styles.footerDot, { backgroundColor: dotColor }]} />
            <View style={styles.footerTextCol}>
              <Text style={[styles.footerTitle, { color: colors.ink }]} numberOfLines={1}>
                {sessionName ?? t('mobile.settingsMacRowTitle')}
              </Text>
              <Text
                style={[styles.footerSub, { color: colors.ink2, fontVariant: ['tabular-nums'] }]}
                numberOfLines={1}
              >
                {connectionLine}
              </Text>
            </View>
            <SymbolIcon name="chevron.right" size={12} color={colors.ink3} />
          </Pressable>
        </LiquidGlassView>

        {/* Right Clean Content Canvas */}
        <View style={styles.mainColumn}>
          {section === 'ai-bot' ? (
            <AiBotScreen
              floatingTabClearance={16}
              onArticles={(id) => {
                setSelectedProjectId(id ?? null);
                setSelectedWorkId(null);
                setSection('works');
              }}
              onOpenWork={(id) => {
                setSection('works');
                setSelectedWorkId(id);
              }}
              onOpenConnect={openConnectionSubView}
            />
          ) : section === 'works' && selectedWorkId !== null ? (
            <WorkDetailScreen
              workId={selectedWorkId}
              showInlineHeader
              onBack={() => {
                setSelectedWorkId(null);
              }}
            />
          ) : section === 'works' ? (
            <WorksScreen
              externalProjectId={selectedProjectId}
              hideProjectPills
              headerTitle={activeProject !== null ? activeProject.name : t('mobile.headerWorks')}
              onSelectWork={(id) => {
                setSelectedWorkId(id);
              }}
              onOpenConnect={openConnectionSubView}
            />
          ) : section === 'assets' ? (
            <AssetsScreen showTitle onOpenConnect={openConnectionSubView} />
          ) : settingsSubView === 'connection' ? (
            <ConnectScreen
              showTitle
              onBack={() => {
                setSettingsSubView('root');
              }}
              onConnected={() => {
                setSettingsSubView('root');
              }}
            />
          ) : (
            <SettingsScreen
              showTitle
              onOpenConnection={() => {
                setSettingsSubView('connection');
              }}
            />
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  splitRow: {
    flex: 1,
    flexDirection: 'row',
  },
  sidebarOuter: {
    width: 248,
    marginLeft: 12,
    marginTop: 12,
    marginBottom: 12,
    flexShrink: 0,
  },
  sidebarInner: {
    flex: 1,
  },
  brandRow: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 10,
  },
  brandTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  sidebarScroll: {
    paddingHorizontal: 12,
    paddingBottom: 16,
    gap: 3,
  },
  navGroupLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
  },
  sectionDivider: {
    marginVertical: 10,
    marginHorizontal: 8,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    height: 42,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  navItemText: {
    flex: 1,
    fontSize: 14.5,
  },
  projectDot: {
    width: 8.5,
    height: 8.5,
    borderRadius: 999,
  },
  projectCount: {
    fontSize: 12,
    fontWeight: '500',
  },
  footerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    margin: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  footerDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  footerTextCol: {
    flex: 1,
    gap: 2,
  },
  footerTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  footerSub: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  mainColumn: {
    flex: 1,
  },
});
