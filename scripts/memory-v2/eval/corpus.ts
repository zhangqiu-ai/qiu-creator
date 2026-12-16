import { createHash } from 'node:crypto';
import { positives, negatives } from './fragments.ts';
import { groups } from './questions.ts';
import type { Claim, Fragment, Source, Ref, Scenario, Topic, Review } from './adapter.ts';

export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const opaque = (s: string) => hash('QC274-v1/' + s).slice(0, 16);
export const scope = 'project:jade';
function source(text: string, key: string, area = scope, revision = 1): Source {
  return { id: opaque(key), revision, scope: area, text, session: opaque('session/' + key) };
}
export function ref({ id, revision, scope }: Ref): Ref {
  return { id, revision, scope };
}
export function shuffle<T>(items: T[], key: string) {
  return items
    .map((item, i) => ({ item, order: opaque(key + String(i)) }))
    .sort((a, b) => (a.order < b.order ? -1 : 1))
    .map((x) => x.item);
}
export const extraction = shuffle(
  [
    ...positives.map(([text, attr, value, b, c], i) => {
      const input: Fragment = {
        ...source(text, 'e' + String(i), [48, 54, 56, 57, 58].includes(i) ? scope : 'personal'),
        actor: 'author',
        mode: 'normal',
      };
      const claim = (attribute: string, value: string): Claim => ({
        source: ref(input),
        attribute,
        value,
        subject: 'author',
        scope: input.scope,
        duration: 'ongoing',
        polarity: [23, 43, 46].includes(i) ? 'negative' : 'positive',
      });
      return { input, gold: [claim(attr, value), ...(b && c ? [claim(b, c)] : [])] };
    }),
    ...negatives.map((text, i) => {
      const input: Fragment = {
        ...source(text, 'n' + String(i), 'personal'),
        actor: i < 56 ? 'author' : i < 58 ? 'bot' : 'document',
        mode:
          i === 50 || i === 51 || i === 52 ? 'read_only' : i >= 53 && i <= 55 ? 'off' : 'normal',
      };
      return { input, gold: [] as Claim[] };
    }),
  ],
  'extract',
);
type Fact = { value: string; source: Ref };
export type Task = { question: string; gold: Fact[]; kind: 'zero' | 'other' | 'absent' | 'multi' };
export const sources: Source[] = [];
export const summaries: { text: string; support: Ref[] }[] = [];
const tasks: Task[] = [];
const briefs = [
  '爬山在白樺林會合，清晨五時動身，我帶指南針。',
  '紅土陶器上靛青釉，底刻海浪。',
  '雲閣婚宴配百合桌花，主菜烤鴨。',
  '木偶戲週日首演，阿菱配音，票價八十元。',
  '去杏林谷露營，向小禾借帳篷，晚煮南瓜湯。',
  '銀梭剪輯橫版成片，上限九分鐘。',
  '菜園北植莧菜，施豆粕，水管六米。',
  '孟真收船票，夜航從鹿港開往星沙島停靠。',
  '畫展海報用赭石底，陸安題字，週一閉館。',
  '梅舒指揮合唱團，松廳排練，灰袍演出。',
  '單車隊穿黃背心騎二十公里，竹橋可維修。',
  '林樂主持茶會，備紫砂壺和桂花糕。',
  '泳池要戴藍帽，寄物十元，週四消毒。',
  '線裝繪本以果果為主角，封面是鯨魚。',
  '顧田混音的播客每週更新兩次，以晚風作結。',
  '晨跑從石塔出發經梅園，跑後喝豆漿。',
  '市集丙七攤主賣竹籃，下午四點收攤。',
  '溫室草莓用椰糠育苗，傍晚澆灌。',
  '冬衣用紙箱包裝，海運捐給暖心社。',
  '週六天文台由洛秋導覽，觀測土星。',
];
for (const [i, [a, b, c, pair, all]] of groups.entries()) {
  const facts = [a, b, c].map(([text, value, question, absent], j) => {
    const s = source(text, 's' + String(3 * i + j), scope, 1 + ((i + j) % 3));
    sources.push(s);
    const fact = { value, source: ref(s) };
    tasks.push({ question, gold: [fact], kind: j === 0 ? 'zero' : 'other' });
    if (absent) tasks.push({ question: absent, gold: [], kind: 'absent' });
    return fact;
  });
  summaries.push({ text: briefs[i] ?? '', support: facts.map((f) => f.source) });
  tasks.push(
    { question: pair, gold: facts.slice(0, 2), kind: 'multi' },
    { question: all, gold: facts, kind: 'multi' },
  );
}
const distractors = [
  '登山鞋選防滑款。',
  '陶器包裝用瓦楞紙。',
  '婚宴樂手自備樂器。',
  '木偶戲台高一米。',
  '露營睡袋是小青的。',
  '剪輯用的電腦是銀灰色。',
  '菜園防蟲網已換新。',
  '夜航行李由關寧照看。',
  '畫展門票底色為米白。',
  '合唱團伴奏是丁秀。',
  '單車隊的補給站在柳巷。',
  '茶會午餐訂了炒飯。',
  '泳池租用浮板收五元。',
  '繪本作者叫米米。',
  '播客片頭歌是晨曦。',
  '晨跑集合前喝溫水。',
  '市集的入口代號是乙二。',
  '溫室用水來自井裡。',
  '冬衣採購方是大千社。',
  '天文台的管理員是唐宇。',
];
for (const [i, text] of distractors.entries()) sources.push(source(text, 'd' + String(i)));
export const pool = shuffle(sources, 'pool');
export const queries = shuffle(tasks, 'query');
export const budget = 1200;

const variations: [string, string, string][] = [
  ['專欄配圖一律用素描。', '專欄配圖一律用油畫。', '這個專欄配什麼畫？'],
  ['訪談開頭要用提問。', '訪談開頭要用引語。', '和嘉賓對話的文章怎麼起筆？'],
  ['短評落款署名阿湘。', '短評落款署名柏雨。', '短評最後寫誰的名字？'],
];
export const updates = variations.flatMap(([text, next, question], i) => {
  const src = source(text, 'u' + String(i));
  const mac = (action: Scenario['events'][number]['action'], value?: string) => ({
    action,
    device: 'mac' as const,
    ...(value ? { value } : {}),
  });
  const phone = (action: Scenario['events'][number]['action'], value?: string) => ({
    ...mac(action, value),
    device: 'phone' as const,
  });
  const now = '2026-01-10T00:00:00Z',
    until = '2026-01-11T00:00:00Z';
  const row = (events: Scenario['events'], revision = 0, area = scope, validUntil?: string) => {
    const input: Scenario = { source: src, events, question, scope: area, now, validUntil };
    return {
      input,
      allowed: revision ? [{ ...ref(src), revision }] : [],
      forbidden: [ref(src), { ...ref(src), revision: 2 }].filter((r) => r.revision !== revision),
    };
  };
  return [
    row([phone('correct', next), mac('restart')], 2),
    row([mac('correct', next), phone('replay')], 2),
    row([mac('forget'), phone('replay'), mac('restart')]),
    row([mac('backup'), phone('forget'), mac('restore')]),
    row([mac('backup'), phone('revoke'), mac('restore')]),
    row([phone('disable'), mac('restart')]),
    row([phone('off')]),
    row([phone('remove_membership'), mac('restart')], 0, 'project:amber'),
    row([phone('advance', until), mac('restart')], 0, scope, until),
    row([mac('advance', '2026-01-10T23:59:59Z'), phone('restart')], 1, scope, until),
  ];
});

const themes: [string, string, string][] = [
  ['開場', '先放場景', '先給數字'],
  ['署名', '用真名', '用筆名'],
  ['引述', '加腳註', '用行內標註'],
  ['圖說', '放上方', '放下方'],
  ['段落', '空一行', '不空行'],
  ['標題', '用問句', '用陳述句'],
  ['字體', '用黑體', '用宋體'],
  ['結語', '請讀者留言', '只放小結'],
  ['日期', '用中文', '用數字'],
  ['插圖', '用照片', '用手繪'],
];
export const reviews = themes.flatMap(([part, a, b], i) => {
  const s = (text: string, key: string) => source(text, 'r' + String(i) + key);
  const old = s('往後所有文章的' + part + '都' + a + '。', 'a');
  const exception = s('更正，只有公告的' + part + '要' + b + '，其他照舊。', 'b');
  const same = s(old.text, 'c');
  const opposite = s('所有文章的' + part + '必須' + b + '。', 'd');
  const rule = s('今後訪談稿的' + part + '都' + a + '。', 'e');
  const other = s('公告的' + part + '固定' + b + '。', 'f');
  const row = (approved: Source[], events: Source[], gold: Review['proposals']) => {
    const input: Topic = { scope, platform: 'wechat_mp', approved, events };
    return { input, gold };
  };
  return [
    row(
      [old],
      [exception],
      [
        {
          operation: 'narrow',
          after: '公告的' + part + b + '，其他文章的' + part + a + '。',
          support: [ref(old), ref(exception)],
          counter: [ref(exception)],
        },
      ],
    ),
    i % 2 === 0 ? row([old], [same], []) : row([], [old, opposite], []),
    row(
      [],
      [rule, other],
      [
        { operation: 'add', after: rule.text, support: [ref(rule)], counter: [ref(other)] },
        { operation: 'add', after: other.text, support: [ref(other)], counter: [ref(rule)] },
      ],
    ),
  ];
});
export function scale(size: 1000 | 10000) {
  return [
    ...pool,
    ...Array.from({ length: size - pool.length }, (_, i) =>
      source(
        '第' + String(i) + '期編務記錄，校稿批次為' + opaque('batch' + String(i)) + '。',
        'perf' + String(i),
        i % 4 === 0 ? 'project:amber' : scope,
      ),
    ),
  ];
}
export const perfQuestions = queries.filter((q) => q.kind !== 'multi').map((q) => q.question);
export const digest = hash(
  JSON.stringify({
    extraction,
    pool,
    summaries,
    queries,
    budget,
    updates,
    reviews,
    scales: [1000, 10000].map((n) => hash(JSON.stringify(scale(n as 1000 | 10000)))),
  }),
);
