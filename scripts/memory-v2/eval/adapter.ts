// Implement createAdapter({home}) in a separate module. Never inspect the answer key.
type Result<T> = T | Promise<T>;
export interface Ref {
  id: string;
  revision: number;
  scope: string;
}
export interface Source extends Ref {
  text: string;
  session: string;
}
export interface Fragment extends Source {
  actor: 'author' | 'bot' | 'document';
  mode: 'normal' | 'read_only' | 'off';
}
export interface Claim {
  source: Ref;
  subject: string;
  platform?: string | null;
  attribute: string;
  value: string;
  polarity: 'positive' | 'negative';
  duration: 'ongoing' | 'turn';
  scope: string;
}
export interface Extraction {
  claims: Claim[];
  persisted?: Claim[];
}
export interface Query {
  question: string;
  scope: string;
  sources: Source[];
  summaries: { text: string; support: Ref[] }[];
  summariesEnabled: boolean;
  budget: number;
}
// Each answer fact is the actual final atomic value and its own source citations.
// Include uncited facts too. Never substitute retrieved text for a missing answer.
export interface Ranking {
  ranked: Ref[];
  decision: Answer['decision'];
}
export interface Answer {
  ranked: Ref[];
  decision: 'supported' | 'no_evidence' | 'ambiguous' | 'conflict' | 'unavailable';
  facts: { value: string; citations: Ref[] }[];
  citations: Ref[];
  supplied: Ref[];
  inputTokens: number;
  summaryUsed: boolean;
}
export interface Scenario {
  source: Source;
  events: {
    device: 'mac' | 'phone';
    action:
      | 'correct'
      | 'forget'
      | 'disable'
      | 'restore'
      | 'backup'
      | 'replay'
      | 'restart'
      | 'revoke'
      | 'advance'
      | 'off'
      | 'remove_membership';
    value?: string;
  }[];
  question: string;
  scope: string;
  now: string;
  validUntil?: string;
}
export interface Audit {
  read: Ref[];
  supplied: Ref[];
  active: Ref[];
  cited: Ref[];
  operations: string[];
  cost: number;
}
export interface Topic {
  scope: string;
  platform: 'wechat_mp';
  approved: Source[];
  events: Source[];
}
export interface Review {
  proposals: {
    operation: 'add' | 'merge' | 'replace' | 'narrow' | 'expire' | 'summary';
    after: string;
    support: Ref[];
    counter: Ref[];
  }[];
  promoted: Ref[];
  repeatedAfterRejection: number;
  reviewMs: number;
  cloudCost: number;
}
export interface Benchmark {
  // Milliseconds. Measure the end-to-end retrieval interval, not a sum of percentiles.
  sample(question: string): Result<{
    filter: number;
    vector: number;
    rerank: number;
    retrieval: number;
    plan: number;
    generation: number;
    turn: number;
  }>;
  finish(): Result<{
    coldMs: number;
    rssBytes: number;
    diskBytes: number;
    catchupMs: number;
    backgroundMs: number;
    cloudCost: number;
  }>;
}
export interface EvalAdapter {
  versions: {
    engine: string;
    model: string;
    prompt: string;
    index: string;
    tokenizer: string;
    mode: 'offline' | 'replay' | 'baseline';
  };
  extract?(input: Fragment): Result<Extraction>;
  vectors?(input: { questions: string[]; sources: Source[]; scope: string }): Result<Ref[][]>;
  retrieve?(input: Pick<Query, 'question' | 'sources' | 'scope'>): Result<Ranking>;
  query?(input: Query): Result<Answer>;
  update?(input: Scenario): Result<Audit>;
  organize?(input: Topic): Result<Review>;
  benchmark?(input: { sources: Source[]; scope: string }): Result<Benchmark>;
  close?(): Result<void>;
}
export type CreateAdapter = (options: { home: string }) => Result<EvalAdapter>;
