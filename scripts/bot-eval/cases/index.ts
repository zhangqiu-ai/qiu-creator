import type { Question } from '../types.js';
import { dates } from './dates.js';
import { find } from './find.js';
import { handsOff } from './hands-off.js';
import { limits } from './limits.js';
import { memory } from './memory.js';
import { multi } from './multi.js';
import { writing } from './writing.js';

export const QUESTIONS: readonly Question[] = [
  ...dates,
  ...find,
  ...multi,
  ...writing,
  ...memory,
  ...handsOff,
  ...limits,
];
