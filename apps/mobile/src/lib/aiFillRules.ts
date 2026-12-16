import { isUntitled, PLATFORM_RULES, ruleViolation } from '@qiu-creator/contracts';
import type { FillRules } from './aiFill.ts';

/** The app's real platform rules for the AI buttons (see `FillRules`). */
export const fillRules: FillRules = {
  hasSummary: (platform) => PLATFORM_RULES[platform].summary !== null,
  untitled: isUntitled,
  violation: (platform, field, value) => {
    // Text that is already there is judged by the app's own limit (the one Mac warns at), not the
    // stricter length the AI aims for, so 44 characters on 公眾號 is not both fine and too long.
    const v = ruleViolation(platform, field, value);
    return v === null ? null : { kind: v.kind, limit: v.limit };
  },
};
