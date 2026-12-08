import {
  DEFAULT_WECHAT_THEME,
  renderWechatArticle,
  WECHAT_THEME_ORDER,
  WECHAT_THEMES,
  type WechatThemeId,
} from '@qiu-creator/platform-preview/wechat';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { hapticSelection } from '../lib/haptics';
import { useTheme } from '../theme/theme';

const THEME_LABELS: Readonly<Record<WechatThemeId, string>> = {
  sujian: '素箋',
  qingdan: '清單',
  liubai: '留白',
  moxian: '墨線',
};

const WECHAT_LABELS = {
  placeholder: (n: number, name: string) => `【圖 ${n}】在此插入 ${name}`,
  placeholderNote: (n: number) => `在 Mac 端複製圖 ${n} 後貼上`,
  missing: (name: string) => `檔案遺失：${name}`,
  formula: (n: number) => `公式 ${n}`,
  diagram: (n: number) => `圖表 ${n}`,
  footnotes: '註釋',
};

export interface WechatPreviewWebViewProps {
  title: string;
  markdown: string;
  initialTheme?: WechatThemeId;
  onSelectTheme?: (theme: WechatThemeId) => void;
  resolveImage?: (src: string) => { url: string | null; missing: boolean } | null;
}

export function WechatPreviewWebView({
  title,
  markdown,
  initialTheme = DEFAULT_WECHAT_THEME,
  onSelectTheme,
  resolveImage,
}: WechatPreviewWebViewProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const [wechatTheme, setWechatTheme] = useState<WechatThemeId>(initialTheme);

  useEffect(() => {
    setWechatTheme(initialTheme);
  }, [initialTheme]);

  const rendered = useMemo(
    () =>
      renderWechatArticle(markdown, {
        theme: wechatTheme,
        mode: 'preview',
        title,
        labels: WECHAT_LABELS,
        image: resolveImage,
      }),
    [markdown, title, wechatTheme, resolveImage],
  );

  const htmlDoc = useMemo(() => {
    const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 18px 36px;
      background: #ffffff;
      color: #1c1b19;
      -webkit-font-smoothing: antialiased;
    }
    .wx-title {
      font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "PingFang SC", sans-serif;
      font-size: 22px;
      line-height: 1.4;
      font-weight: 700;
      margin: 0 0 10px;
      color: #1c1b19;
    }
    .wx-meta {
      font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif;
      font-size: 13px;
      color: #6b6862;
      margin: 0 0 22px;
      display: flex;
      gap: 10px;
    }
    img {
      max-width: 100%;
      height: auto;
      border-radius: 8px;
      display: block;
    }
  </style>
</head>
<body>
  <h1 class="wx-title">${safeTitle || '未命名文章'}</h1>
  <div class="wx-meta"><span>秋哥創作台</span><span>公眾號排版預覽</span></div>
  ${rendered.html || '<p style="color:#6b6862;font-size:14px">尚無正文內容。</p>'}
</body>
</html>`;
  }, [rendered.html, title]);

  return (
    <View style={styles.wrapper}>
      <View style={styles.themeBar}>
        {WECHAT_THEME_ORDER.map((id) => {
          const active = id === wechatTheme;
          const swatch = WECHAT_THEMES[id].swatch;
          return (
            <Pressable
              key={id}
              onPress={() => {
                hapticSelection();
                setWechatTheme(id);
                onSelectTheme?.(id);
              }}
              style={[
                styles.themeChip,
                {
                  backgroundColor: active ? colors.accentSoft : colors.surface,
                  borderColor: active ? colors.accent : colors.line,
                  borderWidth: active ? 1 : theme.hairline,
                },
              ]}
            >
              <View style={[styles.swatchDot, { backgroundColor: swatch[1] }]} />
              <Text
                style={[
                  styles.themeLabel,
                  {
                    color: active ? colors.accent : colors.ink2,
                    fontWeight: active ? '600' : '500',
                  },
                ]}
              >
                {THEME_LABELS[id]}
              </Text>
            </Pressable>
          );
        })}
        <Text style={[styles.charCount, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}>
          {rendered.chars} 字
        </Text>
      </View>

      <View
        style={[
          styles.frame,
          {
            borderColor: colors.line,
            borderWidth: theme.hairline,
            backgroundColor: '#ffffff',
          },
        ]}
      >
        <WebView
          originWhitelist={['*']}
          source={{ html: htmlDoc }}
          style={styles.webview}
          scrollEnabled
          showsVerticalScrollIndicator
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: 10,
  },
  themeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  themeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    minHeight: 34,
    borderRadius: 999,
  },
  swatchDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  themeLabel: {
    fontSize: 12.5,
  },
  charCount: {
    marginLeft: 'auto',
    fontSize: 12,
  },
  frame: {
    height: 460,
    borderRadius: 14,
    overflow: 'hidden',
  },
  webview: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
});
