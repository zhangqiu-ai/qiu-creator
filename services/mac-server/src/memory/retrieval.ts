import { foldForSearch } from '@qiu-creator/domain/search';
import type { MemoryItem } from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';

export const fold = foldForSearch;
export interface MemoryProvider {
  rank(query: string, eligible: MemoryItem[]): MemoryItem[];
  index(id: string, content: string): void;
  remove(id: string): void;
}
export class LocalProvider implements MemoryProvider {
  constructor(private readonly db: Db) {}
  remove(id: string) {
    this.db.prepare('DELETE FROM memory_fts WHERE id=?').run(id);
  }
  index(id: string, content: string) {
    this.remove(id);
    this.db.prepare('INSERT INTO memory_fts VALUES (?,?)').run(id, fold(content));
  }
  // FTS remains a compatibility index for explicit literal search only.
  rank(): MemoryItem[] {
    return [];
  }
}
