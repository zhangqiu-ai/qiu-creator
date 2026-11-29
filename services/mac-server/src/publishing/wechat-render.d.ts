/**
 * The part of `@qiu-creator/platform-preview/wechat` the service uses
 * (QC-137). Kept by hand; `test/publishing.test.ts` renders with the real
 * module, so a shape that drifts fails there.
 */
export interface WechatLabels {
  placeholder: (n: number, name: string) => string;
  placeholderNote: (n: number) => string;
  missing: (name: string) => string;
  formula: (n: number) => string;
  diagram: (n: number) => string;
  footnotes: string;
}

export interface WechatUpload {
  n: number;
  kind: 'image' | 'math' | 'diagram';
  source: string;
  label: string;
  fileName: string;
  inline: boolean;
  missing: boolean;
}

export interface WechatRenderOptions {
  theme: 'sujian' | 'qingdan' | 'liubai' | 'moxian';
  mode: 'preview' | 'clipboard';
  labels: WechatLabels;
  title?: string;
  image?: (src: string) => { url: string | null; missing: boolean } | null;
  math?: (tex: string, display: boolean) => { src: string; width: number; height: number } | null;
  diagram?: (code: string) => { src: string; width: number; height: number } | null;
}

export interface WechatRendered {
  html: string;
  text: string;
  uploads: WechatUpload[];
  chars: number;
  empty: boolean;
  onlyImages: boolean;
}

export function renderWechatArticle(markdown: string, options: WechatRenderOptions): WechatRendered;
