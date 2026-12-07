# MONEY OWED with NVIDIA: Nemotron agents that get vendor credits right

A company pays dozens of software vendors. Each month someone has to ask: did a vendor break its SLA, how much credit is owed, by when must it be claimed, and should we pay this vendor at all? This repo measures two ways of putting NVIDIA's Nemotron models on that job. In the first, the model decides alone. In the second, a **NeMo Agent Toolkit** agent uses [MONEY OWED](https://github.com/Jennycruzy/moneyowed)'s tools: MONEY OWED decides from the vendor's own incident records and SLA, and Nemotron plans the steps, calls the tools and writes the answer. Every result here can be rerun.

**Telegraph use cases:** #22 (Nemotron and NIM: comparative results, cost per completed task) and #23 (NeMo Agent Toolkit).

**Page:** https://moneyowed.vercel.app/nvidia

## 1. The agent: cost per completed job

Twelve fixed jobs a finance or procurement team asks: six "are we owed a credit, how much, by when", one where the SLA was met, one plan with no SLA, and four "should we pay for this plan". The right answer to each was written down before any run ([agent/tasks.json](agent/tasks.json)). A job is completed only if the final answer states every required fact: the amount and the last day to claim, or the right decision. Each model ran each job twice, with the MONEY OWED tools in the NeMo Agent Toolkit and with no tools, on 7 December 2026 through NVIDIA's API.

| Setup | Jobs completed | Cost of all 12 | **Cost per completed job** | Median time |
|---|---|---|---|---|
| **Nemotron 3 Ultra 550B + MONEY OWED tools** (NeMo Agent Toolkit) | **12 / 12** | $0.0714 | **$0.0060** | 36 s |
| Nemotron 3.5 Lightning 30B + MONEY OWED tools | 10 / 12 | $0.0126 | $0.0013 | 33 s |
| Nemotron 3 Ultra 550B, no tools | 2 / 12 | $0.0210 | $0.0105 | 22 s |
| Nemotron 3.5 Lightning 30B, no tools | 0 / 12 | $0.0040 | none completed | 17 s |

- **With the tools**, Ultra completed every job: 18 tool calls over 30 model calls, every amount and date quoted from MONEY OWED's check, with a link to the check and its proof file. Lightning is five times cheaper per job but made two real mistakes. It checked Jira instead of Jira Service Management (and reported $375 where $150 was owed), and it read "window closed" as "no credit owed". For a money answer, Ultra with the tools is the one to run, at about six tenths of a cent per job.
- **Without tools**, neither model can know whether a vendor had an outage. Most answers said they could not tell and told the user to go and find the outage data. Lightning claimed that Jira Standard has a 99.5% SLA (it has none). Ultra's two completed jobs were "should we pay" questions where it gave the right decision for the wrong reason: price negotiation and seat counts, not the vendor's record.
- **Cost is counted, not estimated.** Every call to NVIDIA's API goes through a small local proxy ([agent/run-tasks.mjs](agent/run-tasks.mjs)) that records the tokens the API reported. Cost is those tokens times the model's public price per token ([agent/prices.json](agent/prices.json)). Every transcript (question, tools called in order, answer, mark, tokens, cost) is in [evidence/agent/](evidence/agent), for example [Ultra on job t01](evidence/agent/nemotron-3-ultra-550b-a55b/t01.txt).

## 2. Deciding alone, in dollars

Can a Nemotron model take the decision itself if it is given the vendor's incident records and the SLA? MONEY OWED's model test has 120 service-periods, each counted by hand before any model answered ([the test](https://github.com/Jennycruzy/moneyowed/tree/build/evidence/bench), [NVIDIA run of 30 Nov](https://github.com/Jennycruzy/moneyowed/blob/build/evidence/nvidia/README.md)). Here each model's answers are turned into money, with a $10,000 bill per service-period ([evidence/bench/dollars.json](evidence/bench/dollars.json), `npm run dollars`, no key needed):

| Deciding | Credit owed | Recovered | Missed | Claimed wrongly |
|---|---|---|---|---|
| **MONEY OWED rules engine** | $11,500 | **$11,500** | **$0** | **$0** |
| Nemotron 3 Ultra 550B, given the records | $11,500 | $8,000 | $3,500 (2 periods) | $200 (1 period) |
| Nemotron 3.5 Bolt E4B, given the records | $11,500 | $9,000 | $2,500 (2 periods) | $11,500 (8 periods) |
| Nemotron 3.5 Lightning 30B, given the records | $11,500 | $5,076 | $6,424 (5 periods) | $2,500 (1 period) |

Even the strongest model, given the same records, leaves 30% of the money owed unclaimed. A wrong "owed" is a claim the vendor refuses. That is why the agent above leaves the decision to the tools and the language to Nemotron.

## Run it

```bash
git clone https://github.com/Jennycruzy/moneyowed-nvidia && cd moneyowed-nvidia
npm install                                   # installs the MONEY OWED engine and its MCP server from GitHub
npm run dollars                               # section 2, no key needed

python3 -m venv .venv && . .venv/bin/activate
pip install "nvidia-nat[langchain,mcp]==1.9.0"  # NVIDIA NeMo Agent Toolkit (tested with 1.9.0, Python 3.12)
export NVIDIA_API_KEY=nvapi-...               # build.nvidia.com
nat run --config_file agent/config.yml --input "We paid Atlassian \$1,000 for Jira Premium in June 2026. Are we owed a credit, how much, and by when must we claim?"

npm run agent -- --model nvidia/nemotron-3-ultra-550b-a55b             # section 1, the 12 jobs with the tools (~8 min, about $0.07)
npm run agent -- --model nvidia/nemotron-3-ultra-550b-a55b --no-tools  # the same jobs, no tools
node agent/grade.mjs evidence/agent/nemotron-3-ultra-550b-a55b/results.json   # re-mark any run
```

The agent ([agent/config.yml](agent/config.yml)) is a NeMo Agent Toolkit `tool_calling_agent` on a `nim` model, with MONEY OWED's MCP server as an `mcp_client` function group: `check_credit`, `prepay_check`, `list_vendors`, `get_rule_card` and the rest. `NEMO_MODEL` picks the model.

## How the marking works

[agent/grade.mjs](agent/grade.mjs) marks every model and setup with the same rules. A credit job needs the amount and the last day to claim (any common date form). A met-SLA job needs a clear "not owed". A no-SLA job needs "the plan has no SLA" ("no SLA credit" does not count). A pay job needs the decision on its "Decision:" line, or else its first decision word. An answer that says it cannot tell is not completed. Two marking mistakes were found by reading the transcripts and fixed before these results: "BLOCK" in a sentence explaining an ALLOW, and "Do not pay if..." inside a "Hold" answer. Both fixes apply to every run.

## MONEY OWED repos

Each partner's work has its own repo, with its own results and a way to rerun them. The partner repos install the MONEY OWED engine from the main repo.

| Repo | What it is |
|---|---|
| [moneyowed](https://github.com/Jennycruzy/moneyowed) | The app: website, Telegram bot, command line, MCP server and agent integrations ([live](https://moneyowed.vercel.app)) |
| [moneyowed-sla](https://github.com/Jennycruzy/moneyowed-sla) | Telegraph miner 6198: SLA compliance, uptime, API health and contract answers for any buyer, with a daily public accuracy check |
| [moneyowed-mainnet](https://github.com/Jennycruzy/moneyowed-mainnet) | Every mainnet transaction (real USDC on Solana and Base), rechecked with one command |
| **moneyowed-nvidia** | This repo. NVIDIA (#22, #23): Nemotron in the NeMo Agent Toolkit with MONEY OWED's tools, cost per completed job and results in dollars |
| [moneyowed-tencent](https://github.com/Jennycruzy/moneyowed-tencent) | Tencent (#30, #02): support requests resolved with Hunyuan, against Hunyuan alone |
| [moneyowed-statseeker](https://github.com/Jennycruzy/moneyowed-statseeker) | Statseeker, Walmart, CVS (#39-#44): carrier SLA credits across 2,000 stores from Statseeker telemetry |

## License

MIT
