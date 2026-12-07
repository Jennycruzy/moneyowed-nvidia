// What each model's answers would have done to a company's money, on the same 120 hand-counted vendor-periods.
//
//   node bench/dollars.mjs                 every published NVIDIA run, plus the MONEY OWED rules engine
//   node bench/dollars.mjs --bill 25000    a different bill per service-period (default $10,000)
//
// The test itself (questions, the vendor's own incident records, rule cards, hand counts, answers) is MONEY OWED's
// model test, installed from GitHub with the engine. For each service-period a model either:
//   - claims the right credit (owed, right tier)       -> recovered
//   - misses an owed credit, or claims a lower tier    -> missed (the shortfall)
//   - claims a credit that is not owed, or too high    -> claimed wrongly (the excess; a claim the vendor will refuse)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = path.join(root, 'node_modules', 'moneyowed');
if (!fs.existsSync(pkg)) { console.error('Run `npm install` first: it installs the MONEY OWED engine and its model test.'); process.exit(1); }
const args = process.argv.slice(2);
const BILL = Number((args[args.indexOf('--bill') + 1]) || 0) || 10000;
process.chdir(pkg); // the model test reads its files relative to the engine's folder
const { parse } = await import(path.join(pkg, 'scripts', 'model-bench.js'));
const Q = fs.readFileSync('evidence/bench/questions.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const key = (r) => `${r.sample}|${r.vendor}|${r.period}`;

function outcome(name, servicesFor) {
  let owed = 0, recovered = 0, missed = 0, wrong = 0, missedN = 0, wrongN = 0, unanswered = 0;
  for (const q of Q) {
    const services = servicesFor(q);
    if (!services) unanswered++;
    for (const t of q.truth) {
      const a = (services || []).find((x) => x && x.service === t.service);
      const claimed = a && a.owed === true && Number.isFinite(Number(a.credit_pct)) ? Number(a.credit_pct) : 0;
      const due = t.owed ? t.credit_pct : 0;
      owed += due * BILL / 100;
      recovered += Math.min(claimed, due) * BILL / 100;
      if (claimed < due) { missed += (due - claimed) * BILL / 100; missedN++; }
      if (claimed > due) { wrong += (claimed - due) * BILL / 100; wrongN++; }
    }
  }
  return { model: name, owed_usd: owed, recovered_usd: recovered, missed_usd: missed, missed_periods: missedN, claimed_wrongly_usd: wrong, wrong_periods: wrongN, unanswered_questions: unanswered };
}

const rows = [outcome('MONEY OWED rules engine', (q) => q.engine)];
const dir = 'evidence/nvidia/answers';
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl')).sort()) {
  const recs = fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const byKey = new Map(recs.map((r) => [key(r), r]));
  rows.push(outcome(recs[0].model, (q) => { const p = parse(byKey.get(key(q))?.content); return Array.isArray(p?.services) ? p.services : null; }));
}

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
console.log(`Each service-period billed ${usd(BILL)}; 120 service-periods, 10 of them with a credit owed.\n`);
console.log('| Model | Credit owed | Recovered | Missed | Claimed wrongly |');
console.log('|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.model} | ${usd(r.owed_usd)} | ${usd(r.recovered_usd)} | ${usd(r.missed_usd)} (${r.missed_periods} periods) | ${usd(r.claimed_wrongly_usd)} (${r.wrong_periods} periods) |`);
fs.writeFileSync(path.join(root, 'evidence', 'bench', 'dollars.json'), JSON.stringify({ bill_per_service_period_usd: BILL, rows }, null, 1));
