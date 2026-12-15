import type { Project } from '@qiu-creator/contracts';
import React, { useEffect, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LiquidGlassView } from '../components/LiquidGlassView';
import { SymbolIcon } from '../components/SymbolIcon';
import { TabBarIcon } from '../components/TabBarIcons';
import { t, useLocale } from '../i18n';
import { subscribeOpenBotScreen } from '../lib/botNavigation';
import { connectionIntent } from '../lib/connectionIntent';
import {
  padDestination,
  padSections,
  toolLabels,
  type PadPage,
  type ToolTarget,
} from '../lib/creatorTools';
import { projectColor } from '../lib/format';
import { hapticLight, hapticSelection } from '../lib/haptics';
import { routeLatency, routeName } from '../lib/routeDisplay';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { AiBotScreen } from './AiBotScreen';
import { AssetsScreen } from './AssetsScreen';
import { ConnectScreen } from './ConnectScreen';
import { SettingsScreen } from './SettingsScreen';
import { ToolsScreen } from './ToolsScreen';
import { WorkDetailScreen } from './WorkDetailScreen';
import { WorksScreen } from './WorksScreen';

export function PadSplitShell(): React.JSX.Element {
  const labels = toolLabels[useLocale()];
  const session = useSession();
  const { client, status, sessionName, changeEpoch } = session;
  const { theme } = useTheme();
  const { colors, isDark, hairline } = theme;

  const [destination, setDestination] = useState<ReturnType<typeof padDestination>>({
    page: 'home',
  });
  const { page, action } = destination;
  const [previousPage, setPreviousPage] = useState<PadPage>('tools');
  const [workOrigin, setWorkOrigin] = useState<PadPage>('works');
  const [trigger, setTrigger] = useState(0);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    return subscribeOpenBotScreen(() => {
      Keyboard.dismiss();
      setDestination({ page: 'bot' });
    });
  }, []);

  useEffect(() => {
    if (status === 'unconfigured') {
      setProjects([]);
      setSelectedProjectId(null);
      setSelectedWorkId(null);
      return;
    }
    let current = true;
    void client.projects
      .list()
      .then(({ items }) => {
        if (current) setProjects(items.filter((project) => !project.archived));
      })
      .catch(() => {
        // Keep the last successful list during a temporary outage.
      });
    return () => {
      current = false;
    };
  }, [client, status, changeEpoch]);

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? null;

  const pillActiveFill = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.96)';
  const insetCardBg = isDark ? 'rgba(0, 0, 0, 0.22)' : 'rgba(36, 36, 41, 0.04)';
  const insetCardBorder = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(36, 36, 41, 0.07)';

  const effectiveLatency = routeLatency(session);
  const routeLabel = routeName(session);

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

  function open(target: ToolTarget | 'tools') {
    Keyboard.dismiss();
    const next = padDestination(target, status !== 'unconfigured');
    if (next.action) setTrigger((value) => value + 1);
    if (next.page === 'connection') {
      if (page !== 'connection') setPreviousPage(page);
    } else if (next.page === 'works') {
      // A return from another section resumes the editor. Reselect Works to see the library.
      if (target === 'new-work' || page === 'works' || !selectedWorkId) {
        setSelectedWorkId(null);
        if (target === 'works') setSelectedProjectId(null);
      }
    }
    setDestination(next);
  }

  function showProject(id: string | null) {
    Keyboard.dismiss();
    setDestination({ page: 'works' });
    setSelectedWorkId(null);
    setSelectedProjectId(id);
  }

  function showWork(id: string) {
    Keyboard.dismiss();
    setWorkOrigin(page);
    setDestination({ page: 'works' });
    setSelectedWorkId(id);
  }

  useEffect(() =>
    connectionIntent.subscribe(() => {
      if (connectionIntent.current() !== null && page !== 'connection') open('connection');
    }),
  );

  const openConnectionSubView = () => {
    open('connection');
  };
  const closeConnection = () => {
    setDestination({ page: previousPage });
  };
  const selected =
    page === 'assets' || page === 'settings' || page === 'connection' ? 'tools' : page;
  const backPage = page === 'connection' ? previousPage : 'tools';

  return (
    <SafeAreaView
      style={[styles.root, { backgroundColor: isDark ? colors.bg : colors.surface }]}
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labels['new-work']}
              onPress={() => {
                hapticLight();
                open('new-work');
              }}
              style={({ pressed }) => [
                styles.quickAdd,
                { backgroundColor: pressed ? colors.line : colors.fill },
              ]}
              hitSlop={4}
            >
              <SymbolIcon name="plus" size={18} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.sidebarScroll}
            showsVerticalScrollIndicator={false}
          >
            {padSections.map((target) => {
              const active = selected === target && (target !== 'works' || !activeProject);
              return (
                <Pressable
                  key={target}
                  onPress={() => {
                    hapticSelection();
                    open(target);
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={labels[target]}
                  style={({ pressed }) => [
                    styles.navItem,
                    active && { backgroundColor: pillActiveFill },
                    pressed && { backgroundColor: colors.fill },
                  ]}
                >
                  <TabBarIcon
                    name={target}
                    focused={active}
                    size={18}
                    color={active ? colors.ink : colors.ink2}
                  />
                  <Text
                    style={[
                      styles.navItemText,
                      { color: colors.ink, fontWeight: active ? '600' : '500' },
                    ]}
                  >
                    {labels[target]}
                  </Text>
                </Pressable>
              );
            })}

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
                  const active = page === 'works' && selectedProjectId === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      onPress={() => {
                        hapticSelection();
                        showProject(p.id);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={p.name}
                      accessibilityValue={{ text: String(p.work_count) }}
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
                        numberOfLines={2}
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
          {/* Keep pending sends mounted so their completion handlers can clear the busy state. */}
          {(['home', 'bot'] as const).map((target) => (
            <View
              key={target}
              style={page === target ? styles.mainColumn : styles.hidden}
              accessibilityElementsHidden={page !== target}
            >
              <AiBotScreen
                mode={target === 'home' ? 'assistant' : 'shared'}
                focused={page === target}
                floatingTabClearance={0}
                onArticles={(id) => {
                  showProject(id ?? null);
                }}
                onOpenWork={showWork}
                onOpenConnect={openConnectionSubView}
              />
            </View>
          ))}
          {selectedWorkId !== null && (
            <View
              style={page === 'works' ? styles.mainColumn : styles.hidden}
              accessibilityElementsHidden={page !== 'works'}
            >
              <WorkDetailScreen
                key={selectedWorkId}
                workId={selectedWorkId}
                showInlineHeader
                onBack={() => {
                  setSelectedWorkId(null);
                  setDestination({ page: workOrigin });
                }}
              />
            </View>
          )}
          {page === 'works' && selectedWorkId === null && (
            <WorksScreen
              externalProjectId={selectedProjectId}
              hideProjectPills
              headerTitle={activeProject?.name ?? t('mobile.headerWorks')}
              newWorkTrigger={action === 'new-work' ? trigger : 0}
              onSelectWork={showWork}
              onOpenConnect={openConnectionSubView}
            />
          )}
          {page === 'tools' && <ToolsScreen compact onOpen={open} />}
          {(page === 'assets' || page === 'settings' || page === 'connection') && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labels[backPage]}
              style={({ pressed }) => [styles.back, { opacity: pressed ? 0.6 : 1 }]}
              onPress={() => {
                Keyboard.dismiss();
                hapticLight();
                if (page === 'connection') closeConnection();
                else open('tools');
              }}
            >
              <SymbolIcon name="chevron.left" color={colors.ink} size={16} />
              <Text style={[styles.backLabel, { color: colors.ink }]}>{labels[backPage]}</Text>
            </Pressable>
          )}
          {page === 'assets' && (
            <AssetsScreen
              showTitle
              addAssetTrigger={action === 'add-asset' ? trigger : 0}
              onOpenConnect={openConnectionSubView}
            />
          )}
          {page === 'connection' && <ConnectScreen showTitle onConnected={closeConnection} />}
          {page === 'settings' && (
            <SettingsScreen showTitle onOpenConnection={openConnectionSubView} />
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
    // Native GlassView merges inner flex onto the row item. Bound its width on both render paths.
    minWidth: 248,
    maxWidth: 248,
    marginLeft: 12,
    marginTop: 12,
    marginBottom: 12,
    flexShrink: 0,
  },
  sidebarInner: {
    flex: 1,
  },
  back: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 16,
  },
  backLabel: { fontSize: 16, fontWeight: '500' },
  quickAdd: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 10,
  },
  brandTitle: {
    flex: 1,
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
    minHeight: 44,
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
    borderRadius: 4.25,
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
    borderRadius: 3.5,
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
  hidden: { display: 'none' },
  mainColumn: {
    flex: 1,
  },
});
