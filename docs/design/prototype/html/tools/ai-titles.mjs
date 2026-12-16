// QC-268: every title the prototype's pretend AI writes follows docs/platform-rules.md (QC-267).
// Run: node docs/design/prototype/html/tools/ai-titles.mjs
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';

globalThis.window = {};
runInThisContext(readFileSync(new URL('../ai/data.js', import.meta.url), 'utf8'));
const { AIM, GEN, LIMIT, ANALYSIS, len } = globalThis.window.AX;
const bad = [];
let n = 0;
const check = (work, p, title) => {
  n += 1;
  if (len(title) > AIM(work, p)) bad.push(`${work} ${p} ${len(title)} > ${AIM(work, p)}: ${title}`);
  // 視頻號 takes 6 to 16 Chinese characters, letters, digits and spaces
  if (p === 'wechat_channels' && !/^[\p{Script=Han}A-Za-z0-9 ]{6,16}$/u.test(title))
    bad.push(`${work} ${p}: ${title}`);
};
for (const [work, platforms] of Object.entries(GEN))
  for (const [p, g] of Object.entries(platforms))
    if (p !== 'base') for (const t of [...g.title, g.short]) check(work, p, t);
for (const [p, list] of Object.entries(ANALYSIS.fitted)) for (const t of list) check('video', p, t);
// a suggestion short enough is copied as it is
for (const t of ANALYSIS.titles)
  if (len(t) <= LIMIT.wechat_channels.title) check('video', 'wechat_channels', t);
console.log(`${n} titles, ${bad.length} against the rules`);
if (bad.length > 0) {
  console.log(bad.join('\n'));
  process.exitCode = 1;
}
