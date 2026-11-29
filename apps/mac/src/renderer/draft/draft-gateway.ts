import type {
  DraftErrorCode,
  DraftFields,
  PublishAccount,
  PublishState,
  SendAction,
  SendRecord,
  SendTask,
  TestLeg,
  WorkDraftSummary,
} from './draft-model.js';

/**
 * What the screens ask of the publishing service (QC-137). Every call is an
 * action the user pressed in the App: the service refuses agents' tokens for
 * all of them, and none goes through MCP. Secrets go in (the Cloudflare API
 * Token, the AppSecret) and never come back out.
 */

/** Deploying failed: why, and at which step (1–4) when it had started. */
export class SetupError extends Error {
  constructor(
    readonly code: 'token_forbidden' | 'token_invalid' | 'worker_exists' | 'network',
    readonly step: number | null,
    readonly detail: string,
  ) {
    super(code);
  }
}

export const DEPLOY_STEPS = ['upload', 'secrets', 'route', 'check'] as const;
export type DeployStep = (typeof DEPLOY_STEPS)[number];

export interface DeployProgress {
  step: DeployStep;
  state: 'running' | 'done';
}

export interface VerifiedToken {
  accountName: string;
  /** The relay's Worker name, and whether one by that name exists that this App did not deploy. */
  workerName: string;
  workerExists: boolean;
}

export interface DeployInput {
  appId: string;
  /** Only passed through to the Worker's secrets; never stored or returned. */
  appSecret: string;
  name: string;
  /** 同名 Worker: deploy under a new name, or (the user said it is theirs) overwrite. */
  onExisting?: 'rename' | 'overwrite';
}

export interface TestResult {
  at: string;
  relay: TestLeg;
  wechat: TestLeg | null;
}

/** What a send takes: the article as laid out on this Mac, and the 確認單. */
export interface SendInput {
  workId: string;
  title: string;
  revision: number;
  theme: string;
  action: SendAction;
  fields: DraftFields;
  html: string;
  /** The pictures to upload, in order (labels for the progress list). */
  pictures: readonly { n: number; label: string; kind: 'image' | 'math' | 'diagram' }[];
}

export interface DraftGateway {
  state(): Promise<PublishState>;
  /**
   * Checks the Token can edit Workers and reads the account name; also says
   * whether a Worker by the relay's name exists that this App did not deploy,
   * so the choice (rename or overwrite) is made before the AppSecret is sent.
   */
  verifyToken(token: string): Promise<VerifiedToken>;
  deploy(
    token: string,
    input: DeployInput,
    onStep: (p: DeployProgress) => void,
  ): Promise<PublishAccount>;
  /** After a network failure: deploy again with the secrets the service already holds. */
  retryDeploy(onStep: (p: DeployProgress) => void): Promise<PublishAccount>;
  redeploy(onStep: (p: DeployProgress) => void): Promise<PublishAccount>;
  test(): Promise<TestResult>;
  rotateCloudflareToken(token: string): Promise<void>;
  rotateAppSecret(appSecret: string): Promise<void>;
  rotateRelayToken(): Promise<void>;
  disconnect(options: { deleteWorker: boolean }): Promise<void>;

  summaries(): Promise<ReadonlyMap<string, WorkDraftSummary>>;
  records(workId: string): Promise<readonly SendRecord[]>;
  /** Starts a send; progress arrives through `onTask`. */
  send(input: SendInput): Promise<SendTask>;
  retryFailed(taskId: string): Promise<void>;
  skipFailed(taskId: string): Promise<void>;
  cancel(taskId: string): Promise<void>;
  /** Live tasks (also those started before this window opened). */
  tasks(): Promise<readonly SendTask[]>;
  onTask(listener: (task: SendTask) => void): () => void;
}

export function isSetupError(err: unknown): err is SetupError {
  return err instanceof SetupError;
}

/** Error codes a send can end with, for the gateway's own checks. */
export type SendErrorCode = DraftErrorCode;
