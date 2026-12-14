import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkStatus } from '@qiu-creator/contracts';

type Intent = 'greeting' | 'library' | 'chat' | 'draft' | 'edit';

export function assistantIntent(text: string, bound: boolean, drafting: boolean): Intent {
  const query = text.trim().replace(/[！!。?？~～.\s]+$/gu, '');
  if (/^(?:你好啊?|您好|嗨|哈囉|哈啰|早安|在[嗎吗]|hi|hello|hey)$/iu.test(query)) return 'greeting';
  if (
    !/(?:撰寫|撰写|改寫|改写|修改|^寫|^写|請寫|请写|幫我寫|帮我写|rewrite|write)/iu.test(query) &&
    /(?:幾篇|几篇|多少篇|多少(?:文章|長文|长文)|(?:文章|長文|长文)(?:總|总)?(?:數|数|数量|數量)|how many articles|article count)/iu.test(
      query,
    )
  ) {
    return 'library';
  }
  return bound ? 'edit' : drafting ? 'draft' : 'chat';
}

export interface ArticleSummary {
  total: number;
  counts: Array<[WorkStatus, number]>;
  project?: { id: string; name: string };
}

export async function countArticles(
  client: Pick<CreatorHubClient, 'projects' | 'works'>,
  query: string,
): Promise<ArticleSummary | null> {
  let project: ArticleSummary['project'];
  const normalized = query.toLowerCase().replace(/\s+/gu, '');
  const subject = normalized.match(
    /^(.+?)(?:目前|現在|现在|總共|总共|一共)?有(?:幾篇|几篇|多少)/u,
  )?.[1];
  const named =
    subject &&
    !/^(?:(?:請問|请问)?(?:我|我們|我们|我一共|我的|你|您|這裡|这里)?(?:目前|現在|现在|總共|总共|一共|已經|已经)?)$/u.test(
      subject,
    );
  if (
    (named || /(?:專案|專題|項目|项目|project|「|《|“|”|裡有|里有|中有|下有)/iu.test(query)) &&
    !/(?:作品庫|作品库|所有專案|所有项目|all projects)/iu.test(query)
  ) {
    const { items } = await client.projects.list();
    const matches = items.filter(
      (p) => !p.archived && normalized.includes(p.name.toLowerCase().replace(/\s+/gu, '')),
    );
    const specific = matches.filter(
      (p) => !matches.some((other) => other.name !== p.name && other.name.includes(p.name)),
    );
    if (specific.length !== 1 || !specific[0]) return null;
    project = { id: specific[0].id, name: specific[0].name };
  }
  const facets = await client.works.facets({ scope: 'active', project_id: project?.id });
  const articles = facets.by_type_status.article ?? {};
  const states: WorkStatus[] = ['drafting', 'in_review', 'ready', 'published'];
  const counts = states.map((state): [WorkStatus, number] => [state, articles[state] ?? 0]);
  return { counts, total: counts.reduce((n, [, value]) => n + value, 0), project };
}

export interface LocalReply {
  query: string;
  reply: string;
  summary?: ArticleSummary;
  retry?: boolean;
  open?: boolean;
}

export interface ReadingState {
  turns?: import('./homeChat.ts').HomeTurn[];
  pending?: import('./homeChat.ts').HomeRequest;
  reply?: LocalReply | null;
  continuation?: boolean;
  sendKey?: { text: string; id: string; key: string } | null;
  draft: string;
  offset?: number;
  creation?: { text: string; key: string };
}
let nextSession = 0;
class SessionState extends Map<string, ReadingState> {
  readonly id = ++nextSession;
  readonly memory = new Map<string, import('./homeChat.ts').ChatMemory>();
}
const sessions = new WeakMap<CreatorHubClient, SessionState>();

export function readingStates(client: CreatorHubClient): SessionState {
  let states = sessions.get(client);
  if (!states) {
    states = new SessionState();
    sessions.set(client, states);
  }
  return states;
}

export function nearEnd(content: number, height: number, y: number): boolean {
  return content - height - y <= 48;
}

/**
 * The offset that shows the very end of a list: its whole content (padding included) less what
 * is visible. FlatList's own `scrollToEnd` stops at the last cell and leaves out the content
 * container's bottom padding, which here is the room under the composer and tab bar, so the
 * newest turn stayed hidden behind the composer (mobile-bot-scroll).
 */
export function endOffset(content: number, height: number): number {
  return Math.max(0, content - height);
}
