import { isUntitled, PLATFORM_RULES, ruleViolation } from '@qiu-creator/contracts';
import type { FillRules } from './aiFill.ts';

/** The app's real platform rules for the AI buttons (see `FillRules`). */
export const fillRules: FillRules = {
  hasSummary: (platform) => PLATFORM_RULES[platform].summary !== null,
  untitled: isUntitled,
  violation: (platform, field, value, workType) => {
    const v = ruleViolation(platform, field, value, { workType });
    return v === null ? null : { kind: v.kind, limit: v.limit };
  },
};
