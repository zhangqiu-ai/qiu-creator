import { applyBotStream, type CreatorHubClient } from '@qiu-creator/api-client';
import { SharedBotSession } from './sharedBot';

const sessions = new WeakMap<CreatorHubClient, SharedBotSession>();

export function sharedBotSession(client: CreatorHubClient): SharedBotSession {
  let session = sessions.get(client);
  if (!session) {
    session = new SharedBotSession(client.bot, { events: client.events, apply: applyBotStream });
    sessions.set(client, session);
  }
  return session;
}
