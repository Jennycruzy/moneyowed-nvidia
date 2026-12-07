// How a job counts as completed: the final answer must state every required fact. The same rules mark every model,
// with or without tools, and any transcript can be re-marked with `node agent/grade.mjs <results.json>`.
import fs from 'node:fs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// 2026-07-15, July 15, 15 July, Jul 15, 15 Jul, 07/15/2026
export function dateForms(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const full = MONTHS[m - 1], short = full.slice(0, 3);
  return [iso, `${full} ${d}`, `${d} ${full}`, `${short} ${d}`, `${d} ${short}`, `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`].map((s) => s.toLowerCase());
}
const amountRe = (n) => new RegExp(`(^|[^\\d.,])\\$?\\s?${n.toLocaleString('en-US').replace(',', ',?')}(\\.00)?(?![\\d,])`);

export function grade(task, answer) {
  const a = String(answer || '').replace(/\*\*/g, '');
  const low = a.toLowerCase();
  const r = task.right;
  const missing = [];
  // an answer that says it cannot tell has not done the job, whatever else it says ("If no SLA breach: no credit owed")
  if (/(can'?t|cannot|unable to) (determine|confirm|tell|say)|insufficient information|not enough information|don'?t have access/i.test(a)) missing.push('a decision (the answer says it cannot tell)');
  if (task.kind === 'credit') {
    if (!amountRe(r.amount).test(a)) missing.push(`amount $${r.amount}`);
    if (!dateForms(r.last_day).some((f) => low.includes(f))) missing.push(`last day ${r.last_day}`);
  } else if (task.kind === 'not_owed') {
    if (!/(not owed|no (service )?credit|isn'?t owed|is not owed|did not (break|miss)|didn'?t (break|miss)|met (its|the) (sla|promise|uptime))/i.test(a)) missing.push('says no credit is owed');
  } else if (task.kind === 'no_sla') {
    // "No SLA credit is owed" is not the same as "the plan has no SLA"
    if (!/(\bno sla\b(?!\s+credit)|does not have an sla|doesn'?t have an sla|has no sla|(is )?not covered by (an|the|any) sla|no uptime (promise|guarantee))/i.test(a)) missing.push('says the plan has no SLA');
  } else if (task.kind === 'prepay') {
    // the decision is the first decision word in the answer: a right answer often goes on to explain the other one
    // ("ALLOW ... the threshold for BLOCK is 3 misses")
    // when the answer states its decision on a "Decision:" line, that line is the decision ("Decision: Hold" is neither)
    const line = /decision\s*:\s*([^\n]*)/i.exec(a)?.[1];
    const text = line ?? a;
    const first = (re) => { const m = re.exec(text); return m ? m.index : Infinity; };
    const block = first(/\bblock(ed|s)?\b|do not (pay|buy|renew)|don'?t (pay|buy|renew)/i);
    const allow = first(/\ballow(ed|s)?\b|safe to pay|go ahead/i);
    const said = block < allow ? 'BLOCK' : allow < block ? 'ALLOW' : null;
    if (said !== r.decision) missing.push(`decision ${r.decision}`);
  }
  return { completed: missing.length === 0, missing };
}

if (process.argv[1]?.endsWith('grade.mjs') && process.argv[2]) {
  const tasks = JSON.parse(fs.readFileSync(new URL('./tasks.json', import.meta.url), 'utf8')).tasks;
  const res = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  let done = 0;
  for (const row of res.tasks) { const g = grade(tasks.find((t) => t.id === row.id), row.answer); done += +g.completed; console.log(row.id, g.completed ? 'completed' : `missing: ${g.missing.join(', ')}`); }
  console.log(`${done} of ${res.tasks.length} completed`);
  if (process.argv.includes('--write')) {
    for (const row of res.tasks) { const g = grade(tasks.find((t) => t.id === row.id), row.answer); row.completed = g.completed; row.missing = g.missing; }
    const total = res.tasks.reduce((s, r) => s + (r.cost_usd || 0), 0);
    res.completed = done; res.cost_usd_per_completed_job = done ? +(total / done).toFixed(5) : null; res.marked_with = 'first decision word (agent/grade.mjs)';
    fs.writeFileSync(process.argv[2], JSON.stringify(res, null, 1));
  }
}
