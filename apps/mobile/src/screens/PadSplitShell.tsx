import type { Project } from '@qiu-creator/contracts';
import { BlurView } from 'expo-blur';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ConnectionPill } from '../components/ConnectionPill';
import { SymbolIcon } from '../components/SymbolIcon';
import { projectColor } from '../lib/format';
import { hapticSelection } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { AssetsScreen } from './AssetsScreen';
import { ConnectScreen } from './ConnectScreen';
import { WorkDetailScreen } from './WorkDetailScreen';
import { WorksScreen } from './WorksScreen';

type PadSection = 'works' | 'assets' | 'connect';

/**
 * True iPadOS 2-column Split View (`width >= 768`):
 * - Left translucent sidebar: Projects + Assets/Connection nav + live Mac connection pill
 * - Right main workspace: Works grid, Work Detail 3-stage workspace, Assets grid, or Connection settings
 */
export function PadSplitShell(): React.JSX.Element {
  const { client, status, changeEpoch } = useSession();
  const { theme } = useTheme();
  const { colors } = theme;

  const [section, setSection] = useState<PadSection>('works');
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

  return (
    <SafeAreaView
      style={[styles.root, { backgroundColor: colors.bg }]}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <View style={styles.splitRow}>
        {/* Left Translucent Sidebar */}
        <BlurView
          intensity={theme.isDark ? 45 : 70}
          tint={theme.blurTint}
          style={[
            styles.sidebar,
            {
              backgroundColor: theme.isDark
                ? 'rgba(31, 31, 29, 0.78)'
                : 'rgba(246, 245, 241, 0.82)',
              borderRightColor: colors.line,
              borderRightWidth: theme.hairline,
            },
          ]}
        >
          <View style={styles.brandRow}>
            <Text style={[styles.brandTitle, { color: colors.ink }]}>秋哥創作台</Text>
          </View>

          <ScrollView contentContainerStyle={styles.sidebarScroll}>
            <Text style={[styles.navGroupLabel, { color: colors.ink3 }]}>工作區</Text>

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
                  selectedProjectId === null && { backgroundColor: colors.accentSoft },
              ]}
            >
              <SymbolIcon
                name="tray.full"
                size={16}
                color={
                  section === 'works' && selectedProjectId === null ? colors.accent : colors.ink2
                }
              />
              <Text
                style={[
                  styles.navItemText,
                  {
                    color:
                      section === 'works' && selectedProjectId === null
                        ? colors.accent
                        : colors.ink,
                    fontWeight: section === 'works' && selectedProjectId === null ? '600' : '500',
                  },
                ]}
              >
                全部作品
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticSelection();
                setSection('assets');
                setSelectedWorkId(null);
              }}
              style={[
                styles.navItem,
                section === 'assets' && { backgroundColor: colors.accentSoft },
              ]}
            >
              <SymbolIcon
                name="photo.on.rectangle.angled"
                size={16}
                color={section === 'assets' ? colors.accent : colors.ink2}
              />
              <Text
                style={[
                  styles.navItemText,
                  {
                    color: section === 'assets' ? colors.accent : colors.ink,
                    fontWeight: section === 'assets' ? '600' : '500',
                  },
                ]}
              >
                素材庫
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticSelection();
                setSection('connect');
                setSelectedWorkId(null);
              }}
              style={[
                styles.navItem,
                section === 'connect' && { backgroundColor: colors.accentSoft },
              ]}
            >
              <SymbolIcon
                name="laptopcomputer"
                size={16}
                color={section === 'connect' ? colors.accent : colors.ink2}
              />
              <Text
                style={[
                  styles.navItemText,
                  {
                    color: section === 'connect' ? colors.accent : colors.ink,
                    fontWeight: section === 'connect' ? '600' : '500',
                  },
                ]}
              >
                連線與設定
              </Text>
            </Pressable>

            {projects.length > 0 && (
              <>
                <Text style={[styles.navGroupLabel, styles.projectsHeader, { color: colors.ink3 }]}>
                  專案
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
                      style={[styles.navItem, active && { backgroundColor: colors.accentSoft }]}
                    >
                      <View
                        style={[styles.projectDot, { backgroundColor: projectColor(p.color) }]}
                      />
                      <Text
                        style={[
                          styles.navItemText,
                          {
                            color: active ? colors.accent : colors.ink,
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

          <View
            style={[
              styles.sidebarFooter,
              { borderTopColor: colors.line, borderTopWidth: theme.hairline },
            ]}
          >
            <ConnectionPill
              onPress={() => {
                setSection('connect');
              }}
            />
          </View>
        </BlurView>

        {/* Right Main Workspace */}
        <View style={styles.mainColumn}>
          {section === 'works' && selectedWorkId !== null ? (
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
              headerTitle={activeProject !== null ? activeProject.name : '作品庫'}
              onSelectWork={(id) => {
                setSelectedWorkId(id);
              }}
              onOpenConnect={() => {
                setSection('connect');
              }}
            />
          ) : section === 'assets' ? (
            <AssetsScreen
              showTitle
              onOpenConnect={() => {
                setSection('connect');
              }}
            />
          ) : (
            <ConnectScreen
              showTitle
              onConnected={() => {
                setSection('works');
                setSelectedWorkId(null);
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
  sidebar: {
    width: 248,
    flexShrink: 0,
  },
  brandRow: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 10,
  },
  brandTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  sidebarScroll: {
    paddingHorizontal: 10,
    paddingBottom: 20,
    gap: 3,
  },
  navGroupLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 0.4,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
  },
  projectsHeader: {
    marginTop: 12,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    minHeight: 40,
    borderRadius: 10,
  },
  navItemText: {
    flex: 1,
    fontSize: 14.5,
  },
  projectDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  projectCount: {
    fontSize: 12,
    fontWeight: '500',
  },
  sidebarFooter: {
    padding: 12,
    alignItems: 'flex-start',
  },
  mainColumn: {
    flex: 1,
  },
});
