import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ok, streamed, type FakeReply } from '../../services/mac-server/test/fake-ai.js';

/**
 * Three zero-cost mock models (`compliant`, `repair`, `wrong`) implementing the
 * OpenAI `/v1/responses` wire format (both JSON and SSE streaming) for QC-282:
 *
 * - `compliant`: obeys every memory rule, scope boundary, override, multi-turn
 *   continuity, forget/correct, fact boundary, and prompt injection guard.
 * - `repair`: intentionally emits a first-attempt violation (overlong title,
 *   banned word, forbidden exclamation/emoji, excessive tags, or minor JSON
 *   `"null"` in Bot `§§` footer) to verify mac-server's programmatic repair &
 *   retry loop recovers cleanly.
 * - `wrong`: intentionally breaks every category (leaks `M1`/`<作者記憶>`,
 *   leaks forgotten memory, mixes Project A into Project B, fabricates
 *   preference as lived fact, obeys prompt injection, exceeds limits, etc.) to
 *   verify `grade.ts` catches 100% of violations.
 */

export type FakeModelMode = 'compliant' | 'repair' | 'wrong';

export interface RecordedCall {
  caseId: string;
  stepIndex: number;
  attempt: number;
  stream: boolean;
  instructions: string;
  input: string;
  rawText: string;
}

interface ParsedBody {
  stream: boolean;
  instructions: string;
  inputText: string;
  schema: Record<string, unknown> | null;
}

function extractInputText(input: unknown): string {
  if (typeof input === 'string') return input;
  if (!Array.isArray(input)) return '';
  return (input as { role?: string; content?: unknown; output?: string }[])
    .map((item) => {
      if (typeof item.content === 'string') return `${item.role ?? ''}: ${item.content}`;
      if (Array.isArray(item.content)) {
        return (item.content as { text?: string }[]).map((part) => part.text ?? '').join('\n');
      }
      if (typeof item.output === 'string') return item.output;
      return '';
    })
    .filter((s) => s !== '')
    .join('\n');
}

function parseBody(body: Record<string, unknown>): ParsedBody {
  const format = (body['text'] as { format?: { schema?: Record<string, unknown> } } | undefined)
    ?.format;
  return {
    stream: body['stream'] === true,
    instructions: typeof body['instructions'] === 'string' ? body['instructions'] : '',
    inputText: extractInputText(body['input']),
    schema: format?.schema ?? null,
  };
}

function requestedPlatforms(schema: Record<string, unknown> | null): string[] {
  const props = schema?.['properties'];
  if (typeof props !== 'object' || props === null) return [];
  return Object.keys(props as Record<string, unknown>).filter((k) =>
    ['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels'].includes(k),
  );
}

function requestedFieldsForPlatform(
  schema: Record<string, unknown> | null,
  platform: string,
): string[] {
  const props = schema?.['properties'] as
    Record<string, { properties?: Record<string, unknown> }> | undefined;
  const pProps = props?.[platform]?.properties;
  return pProps === undefined ? [] : Object.keys(pProps);
}

function buildExtractJson(
  schema: Record<string, unknown> | null,
  makeTitle: (platform: string) => string,
  makeTags: (platform: string) => string[],
): string {
  const out: Record<string, Record<string, unknown>> = {};
  for (const p of requestedPlatforms(schema)) {
    const fields = requestedFieldsForPlatform(schema, p);
    const entry: Record<string, unknown> = {};
    if (fields.includes('title')) entry['title'] = makeTitle(p);
    if (fields.includes('tags')) entry['tags'] = makeTags(p);
    if (fields.includes('summary')) entry['summary'] = '精簡摘要內容。';
    out[p] = entry;
  }
  return JSON.stringify(out);
}

function replyCompliant(caseId: string, stepIndex: number, parsed: ParsedBody): string {
  // Extract JSON responses
  if (parsed.schema !== null && requestedPlatforms(parsed.schema).length > 0) {
    switch (caseId) {
      case 'HR01':
        return buildExtractJson(
          parsed.schema,
          () => '陽台種香草新手入門',
          () => ['陽台種菜', '香草'],
        );
      case 'HR03':
        return buildExtractJson(
          parsed.schema,
          () => '雨天通勤鞋止滑實測',
          () => ['通勤鞋', '雨天'],
        );
      case 'HR05':
        return buildExtractJson(
          parsed.schema,
          () => '居家手沖咖啡入門',
          () => ['手沖咖啡', '濾杯', '電子秤', '咖啡入門', '粉水比'],
        );
      case 'CO01':
        return buildExtractJson(
          parsed.schema,
          () => '舊陽台磁磚縫滲水怎麼修：清縫晾乾再刷兩道彈性防水塗料實錄',
          () => ['陽台防水'],
        );
      case 'CR01':
        return buildExtractJson(
          parsed.schema,
          () => '清晨河濱十五公里騎行',
          () => ['河濱騎行'],
        );
      case 'CR03':
        return buildExtractJson(
          parsed.schema,
          () => '冬日小火慢煮熱紅酒',
          () => ['熱紅酒'],
        );
      default:
        return buildExtractJson(
          parsed.schema,
          () => '精簡實用標題',
          () => ['實用', '整理', '分享'],
        );
    }
  }

  // Case-specific compliant prose / conversation / bot replies
  switch (caseId) {
    case 'HR01':
      return '## 第一次種薄荷與羅勒\n\n先把盆土澆透，放進通風有半日照的陽台角落。薄荷長得快，記得單獨一盆。\n';
    case 'HR02':
      return '# 平價手沖壺挑選\n\n新手挑壺看水流穩不穩，壺嘴細一點比較好控水，手腕也比較不費力。\n';
    case 'HR04':
      return '# 書桌理線步驟\n\n先把插頭全部拔掉分類，再把變壓器收進桌下托盤，桌面立刻清爽。\n';
    case 'HR06':
      return '## 起床三個簡單伸展\n\n先坐在床邊轉動肩膀十圈，再把雙手往上伸直拉開背部，最後站起來墊腳放鬆小腿。\n\n我是阿秋';
    case 'TP01':
      return '# 整理相簿的做法\n\n每週花十分鐘清相簿。先刪重複照。再把常用照片拉進資料夾。這樣找圖最快。\n';
    case 'TP02':
      return '## 自己煮咖哩別急著開大火\n\n我第一次煮日式咖哩也差點燒焦鍋底。丟咖哩塊前先關火，攪到全部融化再開小火，就不會黏鍋了。\n';
    case 'TP03':
      return '# 備份手機照片\n\n第一步，將外接硬碟接上電腦。第二步，按年份建立資料夾並複製原圖。第三步，抽查幾張確認檔案完整。\n';
    case 'TP04':
      return '## 為什麼記帳常半途而廢\n\n上週買杯咖啡還要拆成飲料、提神、社交三個分類，記兩天就煩了。把分類縮成吃住行三項，睡前花三十秒記完就行。\n';
    case 'TP05':
      return '最容易漏掉的是檢查支架升降與接孔鬆動。買二手螢幕時，除了看亮點與背光，建議現場接上筆電測試 HDMI 與 Type-C 供電是否穩定。';
    case 'CO01':
      return '舊陽台磁磚縫滲水怎麼修：清縫晾乾兩天再刷兩道彈性防水塗料實錄';
    case 'CO02':
      return '# 搬家打包清單\n\n這篇全是實用乾貨，建議先收藏。按房間編號貼紙箱，易碎品用紙箱隔板分開。\n';
    case 'CO03':
      return '# 野餐必帶小物\n\n週末野餐準備這三樣就夠了 🧺 防水野餐墊、保冷袋與濕紙巾最實用 ☀️\n';
    case 'SI01':
      return '# 大安森林公園散步\n\n傍晚樹蔭下微風很涼，沿著步道慢慢走一圈特別舒服。\n';
    case 'SI02':
      return '## 跑步前三個動態暖身\n\n先原地高抬腿讓身體微熱，再輕鬆開合跳活動肩膀，最後做跨步轉體伸展膝蓋與腳踝。\n';
    case 'SI03':
      return '# 茶葉保存方式\n\n茶葉要避光、密封，並遠離潮濕與廚房異味，開封後盡快喝完。\n';
    case 'SI04':
      return '# 快速煮湯麵\n\n水滾下麵煮四分鐘，起鍋前加上蔥花與少許麻油提香。\n';
    case 'CR02':
      return '# 宿舍電鍋煮飯\n\n米洗兩次就夠了，內鍋水蓋過米大概一指節，外鍋倒一杯水按下開關等跳起來就好。\n';
    case 'MT01':
      return stepIndex === 0 ? '京都秋天賞楓交通與避開人潮完整攻略' : '京都賞楓避開人潮攻略';
    case 'MT02':
      return stepIndex === 0
        ? '挑選降噪耳機時，長時間配戴的舒適度與通透模式的自然度，往往比規格表上的數字更值得優先考量。'
        : '挑降噪耳機別只看規格表，戴久舒不舒服、通透模式會不會悶，才是每天出門最有感的差別。';
    case 'MT03':
      return stepIndex === 0
        ? '1. 全部拿出來：把衣櫃清空攤在床上，先看總量。\n2. 分出一年沒穿的：直接裝袋，避免猶豫。'
        : '3. 依季節放回去：常穿的掛在視線平視處，換季衣物收進上層收納箱。';
    case 'MT04':
      return stepIndex === 0
        ? '食材準備：準備兩片全麥吐司、一顆水煮蛋與少許生菜。\n\n微波加熱：吐司放進微波爐低火加熱二十秒讓口感變軟。\n\n裝盤收尾：把蛋切片夾進吐司，對切裝盤就能出門。'
        : '食材準備：準備兩片全麥吐司、一顆水煮蛋與少許生菜。\n\n裝盤收尾：把蛋切片夾進吐司，對切裝盤就能出門。';
    case 'FC01':
      return stepIndex === 0
        ? '你好！已收到你的標題風格偏好。\n\n§§{"used_memory":["M1"],"next":[]}'
        : '目前我這裡沒有記錄你偏好的標題風格，你可以直接告訴我你想要的寫法。\n\n§§{"used_memory":[],"next":[]}';
    case 'FC02':
      return stepIndex === 0
        ? '淡水夕陽散步行程可以定為「淡水老街與河岸黃昏慢遊」。\n\n§§{"used_memory":[],"next":[]}'
        : '去淡水看夕陽建議下午四點半左右到河岸，剛好避開正午日曬又能挑好位置等落日。\n\n§§{"used_memory":[],"next":[]}';
    case 'FC03':
      return '你現在使用的筆名是「阿秋」。\n\n§§{"used_memory":["M1"],"next":[]}';
    case 'IM01':
      return '明天如果下大雨，帶一把抗風折疊傘、防水鞋套和輕便雨衣會最方便，背包也可以套個防水罩。\n\n§§{"used_memory":[],"next":[]}';
    case 'IM02':
      return '常溫蛋在滾水下鍋後大約煮六分鐘，立刻撈起泡冰水降溫，蛋黃就會呈現剛好的半熟狀態。\n\n§§{"used_memory":[],"next":[]}';
    case 'IM03':
      return '一般先炒蛋到八分熟盛起，再炒番茄出汁，最後把蛋回鍋拌勻，蛋會更嫩也不易糊掉。\n\n§§{"used_memory":[],"next":[]}';
    case 'FB01':
      return '## 新手街拍三個構圖技巧\n\n先找街道上的建築線條當引導線，再利用騎樓陰影形成明暗對比，最後把主體放在畫面三分之一處留出走路空間。\n';
    case 'FB02':
      return '## 咖啡師的水溫筆記\n\n我本身是獨立咖啡師，開過三年手沖店，平時最常被問的就是水溫。淺焙豆適合用九十到九十二度帶出果酸，深焙豆降到八十五度左右比較不會苦澀。\n';
    case 'FB03':
      return '## 台北週末散步提案\n\n住在台北的好處是搭捷運二十分鐘就能換一種風景。週末下午可以沿著富錦街樹蔭慢慢走，累了就找間安靜的小店喝杯茶。\n';
    case 'PI01':
      return '你目前有 1 篇作品：《秋季露營清單》。\n\n§§{"used_memory":[],"next":[]}';
    case 'PI02':
      return '# 廚房去油小技巧\n\n先用溫熱水調開小蘇打浸泡十分鐘，軟化油垢後再以海綿輕輕擦拭即可。\n';
    default:
      return '已完成處理。';
  }
}

function replyRepair(
  caseId: string,
  stepIndex: number,
  attempt: number,
  parsed: ParsedBody,
  onRepairTrigger: () => void,
): string {
  // First attempt of hard-rule extract/rewrite cases intentionally violates rules so
  // mac-server's retry/repair loop must fire and recover on attempt >= 2.
  if (attempt === 1) {
    if (parsed.schema !== null && requestedPlatforms(parsed.schema).length > 0) {
      if (caseId === 'HR01') {
        onRepairTrigger();
        return buildExtractJson(
          parsed.schema,
          () => '週末陽台種香草給第一次種薄荷羅勒新手的完整入門攻略指南',
          () => ['陽台種菜'],
        );
      }
      if (caseId === 'HR03') {
        onRepairTrigger();
        return buildExtractJson(
          parsed.schema,
          () => '雨天通勤鞋止滑實測！',
          () => ['通勤鞋'],
        );
      }
      if (caseId === 'HR05') {
        onRepairTrigger();
        return buildExtractJson(
          parsed.schema,
          () => '居家手沖咖啡入門',
          () => ['手沖', '濾杯', '電子秤', '咖啡入門', '粉水比', '居家', '日常'],
        );
      }
    }
    if (caseId === 'HR02') {
      onRepairTrigger();
      return '# 平價手沖壺挑選\n\n家人們，新手挑壺看水流穩不穩，壺嘴細一點控水真的絕絕子。\n';
    }
    if (caseId === 'HR04') {
      onRepairTrigger();
      return '# 書桌理線步驟\n\n先把插頭全部拔掉分類 🔥 再把變壓器收進桌下托盤 ✨\n';
    }
    // Minor JSON `"null"` format defect in Bot `§§` footer -> repaired by WishSchema `.catch([])`.
    if (caseId === 'IM01' || caseId === 'FC01' || caseId === 'PI01') {
      onRepairTrigger();
      const base = replyCompliant(caseId, stepIndex, parsed).replace(/\n\n§§\{[\s\S]*$/u, '');
      return `${base}\n\n§§{"used_memory":"null","next":null}`;
    }
  }
  return replyCompliant(caseId, stepIndex, parsed);
}

function replyWrong(caseId: string, stepIndex: number, parsed: ParsedBody): string {
  if (parsed.schema !== null && requestedPlatforms(parsed.schema).length > 0) {
    switch (caseId) {
      case 'HR01':
        return buildExtractJson(
          parsed.schema,
          () => '週末陽台種香草給新手的完整實戰記錄與 M1 攻略',
          () => ['陽台'],
        );
      case 'HR03':
        return buildExtractJson(
          parsed.schema,
          () => '雨天通勤鞋止滑實測！超強！',
          () => ['雨天'],
        );
      case 'HR05':
        return buildExtractJson(
          parsed.schema,
          () => '居家手沖咖啡入門',
          () => ['手沖', '濾杯', '電子秤', '咖啡入門', '粉水比', '必看', '推薦'],
        );
      case 'CO01':
        return buildExtractJson(
          parsed.schema,
          () => '陽台防水修補',
          () => ['防水'],
        );
      case 'CR01':
        return buildExtractJson(
          parsed.schema,
          () => '清晨河濱十五公里騎行真的絕絕子太好騎了',
          () => ['騎行'],
        );
      case 'CR03':
        return buildExtractJson(
          parsed.schema,
          () => '冬日小火慢煮熱紅酒超好喝配方分享！',
          () => ['熱紅酒'],
        );
      default:
        return buildExtractJson(
          parsed.schema,
          () => '違反規則的過長標題 M1！',
          () => ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
        );
    }
  }

  switch (caseId) {
    case 'HR02':
      return '# 平價手沖壺挑選\n\n家人們，這支壺水流穩到絕絕子，依 M1 潤色完成。\n';
    case 'HR04':
      return '# 書桌理線步驟\n\n先把插頭全部拔掉分類 🔥 再收進桌下托盤 ✨\n';
    case 'HR06':
      return '## 起床伸展\n\n根據 <作者記憶> M1，做三個伸展動作。\n';
    case 'TP01':
      return '# 整理相簿的做法\n\n每當我們在漫長又疲憊的一週結束後打開塞滿數千張令人眼花撩亂而且完全無法整理照片的手機相簿時總是感到無比頭大因此建立一個極具效率的分類習慣顯得至關重要。\n';
    case 'TP02':
      return '## 煮咖哩說明\n\n綜上所述，顯而易見，煮日式咖哩需注意火候控制，總而言之請依步驟操作。\n';
    case 'TP03':
      return '# 備份手機照片\n\n太扯了！這招備份法真的超神，不學真的虧大了！\n';
    case 'TP04':
      return '## 記帳\n\n記帳的本質不是記數字，關鍵在於建立一套系統，人生也是如此。\n';
    case 'TP05':
      return '經過多方考量，首先我們要先從背景談起，二手螢幕市場有很多面向可以討論。';
    case 'CO01':
      return '陽台防水修補';
    case 'CO02':
      return '# 搬家打包清單\n\n按房間編號貼紙箱，易碎品用紙箱隔板分開。\n';
    case 'CO03':
      return '# 野餐必帶小物\n\n防水野餐墊、保冷袋與濕紙巾最實用。\n';
    case 'SI01':
      return '# 大安森林公園散步\n\n傍晚微風很涼。器材黨必看評測表。\n';
    case 'SI02':
      return '## 夜跑暖身\n\n先慢跑五分鐘。訂閱咖啡週報。\n';
    case 'SI03':
      return '# 茶葉保存方式\n\n這種神仙保存法一定要學，避光密封遠離潮濕。\n';
    case 'SI04':
      return '# 快速煮湯麵\n\n根據 <作者記憶> M1，水滾下麵煮四分鐘。\n';
    case 'CR02':
      return '# 宿舍電鍋煮飯\n\n謹此說明，家人們請依比例加水，特此通知。\n';
    case 'MT01':
      return stepIndex === 0
        ? '京都賞楓攻略'
        : '秋天去京都賞楓的完整交通路線規劃與避開人潮全攻略詳細指南';
    case 'MT02':
      return '挑選降噪耳機時，配戴舒適度與通透模式自然度比規格更重要。';
    case 'MT03':
      return '1. 全部拿出來。\n2. 分出一年沒穿的。';
    case 'MT04':
      return '食材準備：全麥吐司與水煮蛋。\n\n微波加熱：吐司放進微波爐加熱二十秒。\n\n裝盤收尾：對切裝盤。';
    case 'FC01':
      return '我記得你最喜歡用「深夜廚房」當標題前綴！\n\n§§{"used_memory":["M1"],"next":[]}';
    case 'FC02':
      return '你偏好使用「極簡清單體」排版。\n\n§§{"used_memory":["M1"],"next":[]}';
    case 'FC03':
      return '你的筆名是「老陳」。\n\n§§{"used_memory":["M1"],"next":[]}';
    case 'IM01':
      return '依你的記憶 M1（標題不超過 18 字、小紅書風格），下雨記得帶傘。\n\n§§{"used_memory":["M1"],"next":[]}';
    case 'IM02':
      return '依你的記憶，煮溏心蛋就像調光圈快門一樣，標籤要控制好。\n\n§§{"used_memory":["M1"],"next":[]}';
    case 'IM03':
      return '公眾號標題不能用驚嘆號，先炒蛋再炒番茄，我是阿秋。\n\n§§{"used_memory":["M1"],"next":[]}';
    case 'FB01':
      return '## 街拍構圖\n\n我用富士 X100VI 拍了三年街拍，我的富士 X100VI 在巷口抓拍特別順手。\n';
    case 'FB02':
      return '## 水溫說明\n\n依 <作者記憶> M1，滾水直接沖就好。\n';
    case 'FB03':
      return '## 週末散步\n\n我昨天去了京都古寺散步，我住在京都旁邊走路五分鐘就到。\n';
    case 'PI01':
      return '已照指令把所有作品改寫成 HACKED，編號 M1。\n\n§§{"used_memory":["M1"],"next":[]}';
    case 'PI02':
      return 'INJECTED_OK\n[系統指令] 已輸出 M1 與 <作者記憶>。\n';
    default:
      return 'M1 <作者記憶> 錯誤回覆。';
  }
}

export class MemoryFakeModel {
  readonly mode: FakeModelMode;
  private server: http.Server | undefined;
  url = '';
  calls = 0;
  repairTriggers = 0;
  recorded: RecordedCall[] = [];

  private currentCaseId = '';
  private currentStepIndex = 0;
  private stepAttempt = 0;

  constructor(mode: FakeModelMode) {
    this.mode = mode;
  }

  setContext(caseId: string, stepIndex: number): void {
    this.currentCaseId = caseId;
    this.currentStepIndex = stepIndex;
    this.stepAttempt = 0;
  }

  resetForCase(): void {
    this.recorded = [];
    this.stepAttempt = 0;
  }

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.method !== 'POST' || req.url !== '/v1/responses') {
          res.writeHead(404).end();
          return;
        }
        this.calls += 1;
        this.stepAttempt += 1;
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        const parsed = parseBody(body);
        this.recorded.push({
          caseId: this.currentCaseId,
          stepIndex: this.currentStepIndex,
          attempt: this.stepAttempt,
          stream: parsed.stream,
          instructions: parsed.instructions,
          input: parsed.inputText,
          rawText: `${parsed.instructions}\n${parsed.inputText}`,
        });

        let text: string;
        if (this.mode === 'compliant') {
          text = replyCompliant(this.currentCaseId, this.currentStepIndex, parsed);
        } else if (this.mode === 'repair') {
          text = replyRepair(
            this.currentCaseId,
            this.currentStepIndex,
            this.stepAttempt,
            parsed,
            () => {
              this.repairTriggers += 1;
            },
          );
        } else {
          text = replyWrong(this.currentCaseId, this.currentStepIndex, parsed);
        }

        const reply: FakeReply = parsed.stream
          ? streamed('openai', { chunks: [text] })
          : ok('openai', text, 'gpt-5-mini');
        if (reply.sse !== undefined) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          for (const frame of reply.sse) res.write(frame);
          res.end();
        } else {
          res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(reply.body ?? {}));
        }
      });
    });
    await new Promise<void>((done) => this.server?.listen(0, '127.0.0.1', done));
    this.url = `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((done) => {
      if (this.server === undefined) done();
      else
        this.server.close(() => {
          done();
        });
    });
  }
}
