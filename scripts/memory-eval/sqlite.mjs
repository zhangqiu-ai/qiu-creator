import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

// Run with tsx in the checkout containing the production service and migrations.
export async function sqlite(home) {
  const source = resolve('services/mac-server/src');
  const { openDatabase } = await import(source + '/db/database.ts');
  const { MemoryService } = await import(source + '/memory/service.ts');
  const { ProjectService } = await import(source + '/projects/project-service.ts');
  const { WorkService } = await import(source + '/works/work-service.ts');
  const { Layout } = await import(source + '/layout.ts');
  const layout = new Layout(home);
  layout.ensureBase();
  let db, memory, works;
  function open() {
    db = openDatabase(layout.databaseFile);
    memory = new MemoryService(db, home);
    works = new WorkService(db, layout);
  }
  function close() {
    memory.close();
    db.close();
  }
  open();
  const projects = new ProjectService(db, works);
  const A = projects.create({ name: '海風週刊', color: 1 }).id;
  const B = projects.create({ name: '海風周刊典藏版', color: 2 }).id;
  for (const project_id of [A, B]) memory.apply({ op: 'policy', project_id, inherit: false });
  const work_id = works.create({ title: '共用稿', markdown: '內容待補', project_ids: [A, B] }).id;
  const scopes = { owner: {}, A: { project_id: A }, B: { project_id: B }, work: { work_id } };
  const refs = new Map(),
    ids = new Map(),
    docs = new Map();
  const turn = (e) => ({
    ref: randomUUID(),
    text: e.text,
    channel: e.channel ?? 'bot',
    event_at: e.at,
    ...scopes[e.scope],
    ...(e.shared ? { work_id } : {}),
  });
  function save(t) {
    db.transaction(() => {
      memory.recordSource(t);
      assert.match(memory.command(t), /^已(?:記住|更新記憶)/u);
    })();
  }
  return {
    close,
    restart() {
      close();
      open();
    },
    put(e, previous) {
      const t = turn(e);
      if (e.document) {
        const w = works.create({ title: e.id, markdown: e.text, project_ids: [t.project_id] });
        docs.set(w.id, { id: e.id, revision: w.current_revision_id });
        return;
      }
      t.text = previous ? '更正' + previous.text + '改成' + e.text : '記住' + e.text;
      save(t);
      const item = memory.list().items.find((i) => i.content === e.text);
      assert.ok(item && item.sources.length === 1 && item.sources[0].ref === t.ref);
      if (previous) assert.equal(item.revision, refs.get(previous.id).revision + 1);
      refs.set(e.id, { t, source: item.sources[0].id, revision: item.revision });
      ids.set(item.id + '@' + item.revision, e.id);
    },
    retry(e) {
      const { t, source, revision } = refs.get(e.id);
      save(t);
      const matches = memory.list().items.filter((i) => i.content === e.text);
      assert.equal(matches.length, 1);
      assert.equal(matches[0].revision, revision);
      assert.deepEqual(
        matches[0].sources.map((s) => s.id),
        [source],
      );
    },
    remove(e) {
      memory.apply({ op: 'delete_source', id: refs.get(e.id).source });
    },
    recall(e) {
      const t = turn(e);
      if (e.document)
        return works.list({ q: t.text, project_id: t.project_id }).items.map((w) => {
          const d = docs.get(w.id);
          assert.equal(w.current_revision_id, d.revision);
          return { id: d.id, text: works.get(w.id).markdown };
        });
      return memory.recall(t).map((i) => {
        const id = ids.get(i.id + '@' + i.revision);
        assert.deepEqual(
          i.sources.map((s) => s.id),
          [refs.get(id)?.source],
        );
        return { id, text: i.content };
      });
    },
  };
}
