// Runs the 12 fixed jobs through the NeMo Agent Toolkit and records what each one cost.
//
//   node agent/run-tasks.mjs --model nvidia/nemotron-3-ultra-550b-a55b            agent with the MONEY OWED tools
//   node agent/run-tasks.mjs --model nvidia/nemotron-3-ultra-550b-a55b --no-tools  the same model answering alone
//
// Needs NVIDIA_API_KEY, and for the agent the `nat` command (see README). Every call to NVIDIA's API goes through a small
// local proxy that records its tokens and tool calls, so the cost of each job is counted from what the API reported,
// not estimated. Prices: OpenRouter's public list prices (prices.json). Output: evidence/agent/<model>[-no-tools]/.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { grade } from './grade.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const MODEL = flag('model', 'nvidia/nemotron-3-ultra-550b-a55b');
const TOOLS = !args.includes('--no-tools');
const ONLY = flag('only', null);
const UPSTREAM = 'https://integrate.api.nvidia.com';
const KEY = process.env.NVIDIA_API_KEY;
if (!KEY) { console.error('Set NVIDIA_API_KEY (build.nvidia.com).'); process.exit(1); }
const PRICES = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'prices.json'), 'utf8'));
const tasks = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'tasks.json'), 'utf8')).tasks.filter((t) => !ONLY || ONLY.split(',').includes(t.id));
const outDir = path.join(root, 'evidence', 'agent', `${MODEL.split('/').pop()}${TOOLS ? '' : '-no-tools'}`);
fs.mkdirSync(outDir, { recursive: true });

// the recording proxy: forwards to NVIDIA's API and keeps each response's usage and tool calls
let calls = [];
const proxy = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const t0 = Date.now();
  const up = await fetch(UPSTREAM + req.url, { method: req.method, headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}`, accept: req.headers.accept || 'application/json' }, body: req.method === 'GET' ? undefined : body });
  const text = await up.text();
  const rec = { seconds: (Date.now() - t0) / 1000, status: up.status, input_tokens: 0, output_tokens: 0, tool_calls: [] };
  // plain JSON, or a stream whose chunks carry the usage and tool calls
  const docs = text.trim().startsWith('{') ? [text] : text.split('\n').filter((l) => l.startsWith('data:') && !l.includes('[DONE]')).map((l) => l.slice(5));
  for (const d of docs) {
    try {
      const j = JSON.parse(d);
      if (j.usage) { rec.input_tokens = j.usage.prompt_tokens || rec.input_tokens; rec.output_tokens = j.usage.completion_tokens || rec.output_tokens; }
      for (const ch of j.choices || []) for (const tc of (ch.message || ch.delta || {}).tool_calls || []) if (tc.function?.name) rec.tool_calls.push(tc.function.name.replace(/^moneyowed__/, ''));
    } catch { /* not JSON */ }
  }
  calls.push(rec);
  res.writeHead(up.status, { 'content-type': up.headers.get('content-type') || 'application/json' });
  res.end(text);
});
await new Promise((ok) => proxy.listen(0, '127.0.0.1', ok));
const PORT = proxy.address().port;

const price = PRICES[MODEL];
const costOf = (cs) => (price ? cs.reduce((t, c) => t + (c.input_tokens * price.in + c.output_tokens * price.out) / 1e6, 0) : null);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

function runAgent(question) {
  return new Promise((ok) => {
    const p = spawn('nat', ['run', '--config_file', 'agent/config.yml', '--input', question], { cwd: root, env: { ...process.env, NEMO_MODEL: MODEL, NIM_BASE_URL: `http://127.0.0.1:${PORT}/v1` } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 300000);
    p.on('close', () => { clearTimeout(timer); const s = strip(out); const m = s.match(/Workflow Result:\s*\n([\s\S]*?)\n-{20,}/); ok(m ? m[1].trim() : ''); });
  });
}

const ALONE = 'You help a company that pays software vendors. Answer the question as well as you can: whether a credit is owed, how much, the last day to claim, or whether to pay for a plan. Give a clear decision.';
async function runAlone(question) {
  const r = await fetch(`http://127.0.0.1:${PORT}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: MODEL, temperature: 0, max_tokens: 4096, messages: [{ role: 'system', content: ALONE }, { role: 'user', content: question }] }) });
  const j = await r.json();
  return (j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

const rows = [];
for (const t of tasks) {
  calls = [];
  const t0 = Date.now();
  const answer = TOOLS ? await runAgent(t.question) : await runAlone(t.question);
  const g = grade(t, answer);
  const row = { id: t.id, kind: t.kind, completed: g.completed, missing: g.missing, seconds: (Date.now() - t0) / 1000, model_calls: calls.length,
    input_tokens: calls.reduce((s, c) => s + c.input_tokens, 0), output_tokens: calls.reduce((s, c) => s + c.output_tokens, 0),
    cost_usd: costOf(calls), tools_called: calls.flatMap((c) => c.tool_calls), answer };
  rows.push(row);
  fs.writeFileSync(path.join(outDir, `${t.id}.txt`), `Model: ${MODEL}${TOOLS ? ' in NeMo Agent Toolkit with the MONEY OWED tools' : ', no tools'}\nRun: ${new Date(t0).toISOString()}\n\nQUESTION\n${t.question}\n\nTOOLS CALLED, IN ORDER\n${row.tools_called.join(', ') || '(none)'}\n\nANSWER\n${answer}\n\nMARKED: ${g.completed ? 'completed' : `not completed, missing ${g.missing.join(', ')}`}\nRight answer, written before the run: ${JSON.stringify(t.right)}\nModel calls ${row.model_calls}, tokens ${row.input_tokens} in / ${row.output_tokens} out, cost $${row.cost_usd?.toFixed(5) ?? 'n/a'}, ${row.seconds.toFixed(1)} s\n`);
  console.log(`${t.id} ${g.completed ? 'completed' : `MISSING ${g.missing.join(', ')}`}  ${row.seconds.toFixed(0)} s  $${row.cost_usd?.toFixed(5)}  tools: ${row.tools_called.join(',') || '-'}`);
}
proxy.close();

const done = rows.filter((r) => r.completed);
const total = rows.reduce((s, r) => s + (r.cost_usd || 0), 0);
const summary = { model: MODEL, tools: TOOLS, run_at: new Date().toISOString(), jobs: rows.length, completed: done.length,
  cost_usd_total: +total.toFixed(5), cost_usd_per_completed_job: done.length ? +(total / done.length).toFixed(5) : null,
  median_seconds: rows.map((r) => r.seconds).sort((a, b) => a - b)[Math.floor(rows.length / 2)], price_per_million_tokens: price || null, tasks: rows };
if (!ONLY) fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(summary, null, 1));
console.log(`\n${done.length} of ${rows.length} completed; $${total.toFixed(4)} in all; $${summary.cost_usd_per_completed_job ?? '-'} per completed job`);
