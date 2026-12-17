import type { BotCardOf, BotWork } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { br } from '../i18n/botReply';
import { panelFromCard } from '../lib/botCards';
import { useSession } from '../state/session';
import { Card, useCardColors, workLines, WorkCover } from './BotCards';
import { ImageLightboxModal } from './ImageLightboxModal';
import { PlatformActions, PlatformFields, usePlatformView } from './PlatformData';
import { SymbolIcon } from './SymbolIcon';

interface AssetUrls {
  thumb: Readonly<Record<string, string>>;
  full: Readonly<Record<string, string>>;
}

/** Signed addresses for the assets a card shows: a small picture each, and the full one. */
function useAssetUrls(ids: readonly string[]): AssetUrls | null {
  const { client } = useSession();
  const [urls, setUrls] = useState<AssetUrls | null>(null);
  const key = ids.join(',');
  const latest = useRef(ids);
  latest.current = ids;
  useEffect(() => {
    const asked = latest.current;
    if (key === '') return;
    let live = true;
    const toMap = (items: readonly { asset_id: string; url: string }[]) =>
      Object.fromEntries(items.map((i) => [i.asset_id, client.media.absoluteUrl(i.url)]));
    void Promise.all([
      client.media.signedAssetUrls({ asset_ids: [...asked], variant: 'thumbnail' }),
      client.media.signedAssetUrls({ asset_ids: [...asked], variant: 'stream' }),
    ])
      .then(([thumb, full]) => {
        if (live) setUrls({ thumb: toMap(thumb.items), full: toMap(full.items) });
      })
      .catch(() => {
        if (live) setUrls({ thumb: {}, full: {} });
      });
    return () => {
      live = false;
    };
  }, [client, key]);
  return urls;
}

const GAP = 10;
const PAD = 12;

/**
 * 素材: their pictures, three to a row, each with its name; a tap opens the picture large. A
 * picture that cannot be read falls back to a mark and its name.
 */
export function AssetsCard(props: { card: BotCardOf<'assets'> }): React.JSX.Element {
  const c = useCardColors();
  const items = props.card.items;
  const urls = useAssetUrls(items.filter((a) => a.has_thumbnail).map((a) => a.id));
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<number | null>(null);
  const tile = width === 0 ? 0 : Math.floor((width - PAD * 2 - GAP * 2) / 3);
  const viewable = items.filter(
    (a) => a.kind === 'image' && urls?.full[a.id] !== undefined && !failed.has(a.id),
  );
  return (
    <Card>
      <View
        onLayout={(e) => {
          setWidth(e.nativeEvent.layout.width);
        }}
        style={styles.grid}
      >
        {items.map((asset) => {
          const uri = asset.has_thumbnail ? urls?.thumb[asset.id] : undefined;
          const showPicture = uri !== undefined && !failed.has(asset.id);
          const at = viewable.findIndex((a) => a.id === asset.id);
          return (
            <Pressable
              key={asset.id}
              accessibilityRole="imagebutton"
              accessibilityLabel={asset.name}
              disabled={at < 0}
              onPress={() => {
                setOpen(at);
              }}
              style={{ width: tile === 0 ? '30%' : tile }}
            >
              <View
                style={[styles.tile, { backgroundColor: c.fill, height: tile === 0 ? 90 : tile }]}
              >
                {/* The icon stays underneath: a picture still loading, or never made, shows it. */}
                <SymbolIcon
                  name={asset.kind === 'video' ? 'video.fill' : 'photo'}
                  size={22}
                  color={c.ink3}
                />
                {showPicture && (
                  <Image
                    accessibilityIgnoresInvertColors
                    source={{ uri }}
                    contentFit="cover"
                    style={StyleSheet.absoluteFill}
                    onError={() => {
                      setFailed((prev) => new Set(prev).add(asset.id));
                    }}
                  />
                )}
              </View>
              <Text numberOfLines={1} style={[styles.name, { color: c.ink2 }]}>
                {asset.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <ImageLightboxModal
        visible={open !== null && open >= 0}
        items={viewable.map((a) => ({ uri: urls?.full[a.id] ?? '', caption: a.name }))}
        initialIndex={open ?? 0}
        onClose={() => {
          setOpen(null);
        }}
      />
    </Card>
  );
}

/**
 * 平台資料, right in the reply: the work, the platform switch, what each still lacks, title,
 * description and tags each copyable, 「打開作品」 and 「複製全部」. The same parts the sheet has.
 */
export function PlatformCard(props: {
  card: BotCardOf<'platforms'>;
  onOpenWork: (work: BotWork) => void;
}): React.JSX.Element {
  const c = useCardColors();
  const { work } = props.card;
  const list = panelFromCard(props.card);
  const view = usePlatformView(list);
  const [kind, when] = workLines(work, 'status');
  const title = work.title === '' ? br('untitledWork') : work.title;
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, kind, when].join(' · ')}
        onPress={() => {
          props.onOpenWork(work);
        }}
        style={styles.head}
      >
        <WorkCover work={work} />
        <View style={styles.headText}>
          <Text numberOfLines={2} style={[styles.headTitle, { color: c.ink }]}>
            {title}
          </Text>
          <Text numberOfLines={1} style={[styles.headNote, { color: c.ink2 }]}>
            {kind}
          </Text>
          <Text numberOfLines={1} style={[styles.headNote, { color: c.ink2 }]}>
            {when}
          </Text>
        </View>
      </Pressable>
      <View style={styles.body}>
        <PlatformFields list={list} view={view} />
        <PlatformActions
          view={view}
          copyReady={list.length > 0}
          onOpenWork={() => {
            props.onOpenWork(work);
          }}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, padding: PAD },
  tile: { borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 12, marginTop: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  headText: { flex: 1, gap: 2 },
  headTitle: { fontSize: 17, fontWeight: '600', lineHeight: 23 },
  headNote: { fontSize: 13 },
  body: { paddingHorizontal: 16, paddingBottom: 16, gap: 6 },
});
