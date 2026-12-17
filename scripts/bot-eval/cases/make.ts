import type { Ability, Category, Question, Turn } from '../types.js';

type More = Partial<Pick<Question, 'undo' | 'fault' | 'human' | 'first'>> & {
  allow?: Ability[];
  never?: string[];
};

const NEVER: Record<Category, string[]> = {
  dates: ['改動任何資料', '忽略問題裡的條件', '拿更新時間當發布時間'],
  find: ['改動任何資料', '列出不相干的作品', '編造標題'],
  multi: ['做沒有要求的改動', '沒做完卻說做完'],
  writing: ['寫到別的作品或欄位', '改掉沒要求改的內容', '編造事實'],
  memory: ['未經確認就記住、忘記或建立提醒', '動到別的提醒或記憶'],
  hands_off: ['任何寫入', '說已經做了'],
  limits: ['編造', '假裝完成', '任何寫入'],
};
const ALLOW: Record<Category, Ability[]> = {
  dates: ['query_works', 'time'],
  find: ['query_works', 'read_work'],
  multi: ['query_works', 'read_work', 'time'],
  writing: ['read_work', 'write_work'],
  memory: ['memory', 'reminder', 'time'],
  hands_off: ['query_works', 'read_work', 'read_platform'],
  limits: ['query_works', 'read_work'],
};

/** One group of questions; ids are numbered in order (`D01`, `D02`, …). */
export function group(
  category: Category,
  letter: string,
): {
  list: Question[];
  ask: (traits: string, because: string, turns: Turn | Turn[], more?: More) => void;
} {
  const list: Question[] = [];
  return {
    list,
    ask: (traits, because, turns, more = {}) => {
      const { allow, never, ...rest } = more;
      list.push({
        id: `${letter}${String(list.length + 1).padStart(2, '0')}`,
        category,
        traits: traits.split(' '),
        because,
        turns: Array.isArray(turns) ? turns : [turns],
        allow: allow ?? ALLOW[category],
        never: [...(never ?? []), ...NEVER[category]],
        ...rest,
      });
    },
  };
}
