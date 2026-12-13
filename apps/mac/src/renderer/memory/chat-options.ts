import type { MemoryMode } from '@qiu-creator/contracts';
export interface ChatOptions {
  memory_mode: MemoryMode;
  session_id: string;
  project_id?: string;
}

export function newChatOptions(): ChatOptions {
  return { memory_mode: 'normal', session_id: crypto.randomUUID() };
}
