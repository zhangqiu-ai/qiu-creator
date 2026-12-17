import { READ_TOOLS } from './read-tools.js';
import type { Tool } from './tool.js';
import { WRITE_TOOLS } from './write-tools.js';

/** Everything the Bot can do. What is not here it does not do. */
export const TOOLS: readonly Tool[] = [...READ_TOOLS, ...WRITE_TOOLS];
/** Talking on the home page changes nothing. */
export const HOME_TOOLS: readonly Tool[] = READ_TOOLS;
