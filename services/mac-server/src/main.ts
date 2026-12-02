import { enforceStartGuard } from './start-guard.js';

// QC-152: never open the real ~/CreatorHub by accident (an unset CREATORHUB_HOME, or the
// real folder outside launchd). QC-172: checked before the service is even loaded, so a
// refusal touches nothing and costs only this file.
enforceStartGuard();

const { runService } = await import('./service-main.js');
await runService(process.env, { processHandlers: true });
