import fs from 'node:fs';
import path from 'node:path';
import { SystemTrashError, type SystemTrash } from '../src/assets/system-trash.js';

/** "Move to Trash" stays inside the copy: the file goes to `<home>/.lab-trash`. */
export class LabTrash implements SystemTrash {
  constructor(private readonly homeReal: string) {}

  async moveToTrash(absPath: string): Promise<void> {
    const resolved = path.resolve(absPath);
    if (!resolved.startsWith(this.homeReal + path.sep)) {
      throw new SystemTrashError(`${resolved} is outside the lab copy`);
    }
    const dir = path.join(this.homeReal, '.lab-trash');
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.promises.rename(resolved, path.join(dir, `${Date.now()}-${path.basename(resolved)}`));
  }
}
