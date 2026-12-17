// node scripts/ai-budget/cli.mjs [init|status] [--ledger <file>]
import { createLedger, DEFAULT_LEDGER, openLedger } from './ledger.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--ledger');
const file = i === -1 ? DEFAULT_LEDGER : args[i + 1];
const command = (i === 0 ? undefined : args[0]) ?? 'status';
if (command === 'init') createLedger(file);
else if (command !== 'status') {
  console.error('用法：cli.mjs [init|status] [--ledger <檔案>]');
  process.exit(2);
}
const ledger = openLedger(file);
const usd = (n) => `US$${n.toFixed(4)}`;
console.log(`費用帳 ${ledger.file}`);
console.log(
  `已用 ${usd(ledger.spentUsd())}；第一輪還可用 ${usd(ledger.left('first'))}，連同重跑還可用 ${usd(ledger.left('rerun'))}`,
);
for (const r of ledger.runs())
  console.log(
    `${r.started_at.slice(0, 16)}  ${r.suite}  ${r.model}  ${r.round}  ${String(r.turns)} 輪  ${String(r.calls)} 次呼叫（失敗 ${String(r.failed)}、費用不明 ${String(r.unknown)}）  ${usd(r.usd)}${r.note === null ? '' : `  ${r.note}`}`,
  );
for (const r of ledger.runs())
  for (const c of ledger.calls(r.id))
    if (c.state === 'held') console.log(`  費用不明的呼叫：${c.note ?? '（沒有說明）'}`);
ledger.close();
