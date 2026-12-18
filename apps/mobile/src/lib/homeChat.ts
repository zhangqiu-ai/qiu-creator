import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AiModelChoice,
  AiOutputLanguage,
  BotSendRequest,
  BotTask,
  MemoryMode,
  MemoryUse,
} from '@qiu-creator/contracts';

export class MissingHomeTask extends Error {}

export interface ChatMemory {
  memory_mode: MemoryMode;
  session_id: string;
  project_id?: string;
}

export interface HomeTurn {
  query: string;
  reply: string;
  memory_used?: MemoryUse[];
  memory_sent?: BotTask['memory_sent'];
  memory_omitted?: number;
}
export interface HomeRequest {
  text: string;
  task?: BotTask;
  input: BotSendRequest & ChatMemory & { channel: 'home' };
}

// History belongs to this Mac session. Do not replay local turns or forward work bindings.
export function homeRequest(
  text: string,
  memory: ChatMemory,
  model: AiModelChoice,
  language: AiOutputLanguage,
  key: string,
): HomeRequest {
  return {
    text,
    input: {
      channel: 'home',
      session_id: memory.session_id,
      memory_mode: memory.memory_mode,
      project_id: memory.project_id,
      text,
      idempotency_key: key,
      provider: model.provider,
      model: model.model,
      language,
    },
  };
}

export async function runHomeRequest(
  api: Pick<CreatorHubClient['bot'], 'send' | 'list'>,
  request: HomeRequest,
  live: () => boolean,
  onStart: (id: string) => void,
  wait = () => new Promise<void>((resolve) => setTimeout(resolve, 700)),
): Promise<BotTask | undefined> {
  request.task ??= await api.send(request.input);
  if (!live()) return;
  const { id } = request.task;
  onStart(id);
  while (['queued', 'running', 'waiting'].includes(request.task.status)) {
    await wait();
    if (!live()) return;
    const query = { channel: 'home' as const, session_id: request.input.session_id };
    const page = await api.list(query);
    if (!live()) return;
    const task = page.items.find((item) => item.id === id);
    if (!task) throw new MissingHomeTask();
    request.task = task;
  }
  return request.task;
}
