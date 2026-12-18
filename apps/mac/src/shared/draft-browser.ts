export type DraftPlatform = 'wechat_mp' | 'xiaohongshu';

export interface DraftRequest {
  remoteId?: string;
  platform: DraftPlatform;
  workId: string;
  workRevision: string;
  variantRevision: number;
}
export type DraftPhase =
  | 'home'
  | 'connecting'
  | 'ready'
  | 'preparing'
  | 'opening'
  | 'uploading'
  | 'filling'
  | 'saving'
  | 'checking'
  | 'saved'
  | 'unverified'
  | 'stopped'
  | 'error';
export type DraftFailure =
  | 'network'
  | 'login'
  | 'revision'
  | 'unsupported'
  | 'material'
  | 'missing-image'
  | 'limits'
  | 'existing'
  | 'editor'
  | 'upload'
  | 'verify'
  | 'cover'
  | 'save-unknown'
  | 'navigation';
export interface DraftState {
  remoteId?: string;
  visible?: boolean;
  platform: DraftPlatform | null;
  host: string;
  phase: DraftPhase;
  error?: DraftFailure;
  direct: boolean;
  busy: boolean;
  canBack: boolean;
  canForward: boolean;
  workId?: string;
}
export type DraftCommand =
  | { type: 'state' | 'home' | 'close' | 'back' | 'forward' | 'reload' | 'acknowledge' }
  | { type: 'stop'; remoteId?: string }
  | { type: 'open'; platform: DraftPlatform }
  | { type: 'bounds'; bounds: { x: number; y: number; width: number; height: number } | null }
  | { type: 'save'; request: DraftRequest };
