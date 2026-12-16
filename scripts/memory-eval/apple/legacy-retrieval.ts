import { foldForSearch } from '../../../packages/domain/src/search.ts';
import type { MemoryItem } from '../../../packages/contracts/src/index.js';
import type { Db } from '../../../services/mac-server/src/db/database.js';

export const fold = foldForSearch;
const concepts = [
  /标题|题目|题名|起名|headline|title/gu,
  /读者|受众|人群|对象|写给谁|面向谁|audience/gu,
  /署名|摄影师|作者的名字|版权|归属/gu,
  /引文|引用|摘录|原话|标注出处|参考文献/gu,
  /旁白|配音|朗读|语速|节奏/gu,
  /标价|售价|价格|多少钱|定价/gu,
  /访谈|采访|受访/gu,
  /地址|地点|位置/gu,
  /文风|风格|语气|口吻|表达方式|tone/gu,
  /简短|简洁|精简|短句|精炼|言简意赅/gu,
  /篇幅|字数|长度|多少字|[0-9]+\s*字/gu,
  /开头|开场|导语|引言/gu,
  /收尾|结尾|结语/gu,
  /表情符号|emoji|表情包/gu,
  /配图|图片|插图|图像/gu,
  /目标|计划|打算/gu,
  /语言|简体|繁体|中文|英文/gu,
];
function words(text: string) {
  const q = fold(text);
  const keys = new Set<string>();
  for (const pattern of concepts) if (q.search(pattern) >= 0) keys.add(pattern.source);
  for (const token of q.match(/[a-z0-9]+|[\p{Script=Han}]{2,}/gu) ?? []) {
    if (token.length <= 3 || /^[a-z]/.test(token)) keys.add(token);
    for (let i = 1; i < token.length; i++) keys.add(token.slice(i - 1, i + 1));
  }
  return keys;
}
export interface MemoryProvider {
  rank(query: string, eligible: MemoryItem[]): MemoryItem[];
  index(id: string, content: string): void;
  remove(id: string): void;
}
export class LocalProvider implements MemoryProvider {
  constructor(private readonly db: Db) {}
  remove(id: string) {
    this.db.prepare('DELETE FROM memory_fts WHERE id=?').run(id);
  }
  index(id: string, content: string) {
    this.remove(id);
    this.db.prepare('INSERT INTO memory_fts VALUES (?,?)').run(id, fold(content));
  }
  rank(query: string, eligible: MemoryItem[]) {
    const terms = words(query.slice(0, 2048));
    const hits = new Set<string>();
    const fragments = fold(query).match(/[a-z0-9]{3,}|[\p{Script=Han}]{3,}/gu) ?? [];
    const keys = fragments
      .flatMap((f) =>
        Array.from({ length: Math.min(f.length - 2, 24) }, (_, i) => '"' + f.slice(i, i + 3) + '"'),
      )
      .slice(0, 48);
    if (keys.length)
      for (const row of this.db
        .prepare<[string], { id: string }>('SELECT id FROM memory_fts WHERE memory_fts MATCH ?')
        .all(keys.join(' OR ')))
        hits.add(row.id);
    const score = (m: MemoryItem) => {
      const match = Array.from(words(m.content)).reduce(
        (n, k) => n + (terms.has(k) ? (k.includes('|') ? 12 : 2) : 0),
        0,
      );
      const general =
        /写|改稿|编辑|润色|创作|起草|草拟|帮我看看|风格|习惯|记忆|偏好|记得|记住|rewrite|draft|style|preference/i.test(
          fold(query),
        );
      if (
        !match &&
        !hits.has(m.id) &&
        !(
          general &&
          (['constraint', 'preference', 'decision'].includes(m.kind) ||
            m.scope === 'work' ||
            m.scope === 'session')
        )
      )
        return 0;
      return (
        match +
        (hits.has(m.id) ? 5 : 0) +
        { personal: 0, project: 2, work: 4, session: 6 }[m.scope] +
        (m.basis === 'explicit' ? 2 : 0)
      );
    };
    return eligible
      .map((item) => ({ item, n: score(item) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n || b.item.valid_from.localeCompare(a.item.valid_from))
      .map(({ item }) => item);
  }
}
