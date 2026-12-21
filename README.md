# night-shift-crew

An overnight crew of AI agents that does one boring job on its own repo: it reads the open
SonarQube issues, decides which are safe to fix without changing behaviour, hands each fix to
**Tirion** (Sonar's coding agent, headless), runs the tests, and keeps the change only when the
**SonarQube quality gate** still passes. It also watches a short list of public pages, and at dawn it
writes one short morning report in Moroccan Darija.

Built for the **Night Shift** hackathon (WeMakeDevs, with Sonar and Future AGI), 17 to 23 December 2026.
The agents run on **Omega**, Future AGI's agent framework.

```
runs/night-shift.log
2026-12-22T01:14:03.221Z 02:14 sonar.scanned issues=6 ok=true skipped=false
2026-12-22T01:14:31.880Z 02:14 scout.picked chars=412
2026-12-22T01:14:52.104Z 02:14 fixer.instructed chars=196 none=false
2026-12-22T01:15:02.013Z 02:15 tirion.start issue=js-unused-import
2026-12-22T01:16:44.702Z 02:16 tirion.done issue=js-unused-import ok=true files=1 seconds=102 usd=0
2026-12-22T01:17:20.551Z 02:17 gate.kept issue=js-unused-import tests=true gate=OK stash=-
2026-12-22T01:17:38.912Z 02:17 watch.checked target=competitions ok=true changed=false status=200
```

## What the crew does

| Step | Who | What happens |
| --- | --- | --- |
| `scan` | tool | Reads the open code smells for this repo from the SonarQube API. If SonarQube is not configured yet, it falls back to a real second chore: patch-level dependency updates, which the tests then judge. |
| `triage` | **scout** agent | Picks at most three issues that are safe to touch at night (naming, dead code, unused imports). Answers strict JSON. |
| `instruct` | **fixer** agent | Writes the one instruction Tirion will run: smallest possible change, one file, "Do not change anything else." |
| `fix` | tool + **Tirion** | Runs `tirion --prompt` headless, keeps the JSONL stream in `runs/<epoch>/tirion/`, records the diff. |
| `gate` | tool | Runs `npm test`, asks SonarQube for the quality gate. If either fails, the change is stashed and the log says why. If it passes, it asks SonarQube again and records whether the issue count actually moved. |
| `watch` | tool | Fetches five public pages, hashes them, reports what changed since last night. |
| `report` | **scribe** agent | Writes the morning report in Darija from the night's facts, including what failed. |

Nothing is merged by the crew. It leaves the change in the working tree, or in a stash when the gate
said no, and the report tells the human what needs them.

## Crash safety, and the pull-the-plug test

Every workflow superstep is checkpointed to disk before the next one starts
(`runs/<epoch>/checkpoint-cycle-N.json`), and each cycle also writes a file-backed **tool journal**,
so a restarted process does not re-run a tool that already finished.

```bash
node src/demo/restart.mjs
```

starts a cycle, waits until the crew is mid-job, kills the process with `SIGKILL` (no cleanup, no
graceful stop), then starts a new process on the same epoch. It prints what the checkpoint held, that
the run resumed, and how many times each step ran before and after the kill. A correct run shows
`PASS: nothing that finished before the kill ran again.`

## Layout

```
src/run.mjs             the night: cycles, sleep, checkpoints, the morning report
src/workflow.mjs        the Omega workflow graph and the runner
src/agents.mjs          scout, fixer, scribe: three roles, three sets of instructions
src/tools.mjs           the crew's hands (sonar, tirion, gate, watch, the three role calls)
src/chores/sonar.mjs    SonarQube Cloud: issues and quality gate
src/chores/tirion.mjs   run Tirion headless, parse its JSONL stream, read the diff
src/chores/gate.mjs     tests, quality gate, stash the change when it fails
src/chores/watch.mjs    public pages, hashed and diffed
src/log.mjs             runs/night-shift.log for humans, events.jsonl for machines
src/state.mjs           atomic state and checkpoints
docs/SPEC.md            the build spec the crew was written against
docs/omega-notes.md     the Omega API shapes used here, checked against the installed packages
runs/build/             the Tirion sessions that wrote this project
```

## Run it

```bash
npm install
cp .env.example .env         # fill in OPENROUTER_API_KEY (any OpenAI-compatible provider works)
npm test                     # offline, no network
node src/run.mjs --once                              # one cycle
node src/run.mjs --until 08:00 --cycle-minutes 20    # the night shift
node src/demo/restart.mjs                            # the pull-the-plug test
```

On CI (`.github/workflows/night-shift.yml`) the same crew runs at 00:00 UTC as two back-to-back
slices, because a single GitHub job is capped at six hours and the rule asks for at least six
unattended. Every slice commits its `runs/` back to the repo, so the night is auditable afterwards.

## Configuration

| Variable | Meaning |
| --- | --- |
| `OPENROUTER_API_KEY` | Model key. The crew only needs a free-tier model; it never spends. |
| `OMEGA_MODEL` | Model id, for example `nvidia/nemotron-3.5-lightning:free`. |
| `TIRION_BIN`, `TIRION_PROVIDER`, `TIRION_MODEL` | Which coding agent to hand fixes to, and on which provider. |
### Quality gate, live

The repo is analysed on SonarQube Cloud: project `night-shift-crew` in the
`night-shift-crew-oss` organisation. First analysis (21 Dec 2026, 759 lines of
code): **quality gate OK**, 0 bugs, 0 vulnerabilities, 0 code smells,
reliability and security ratings 1.0.

Dashboard: https://sonarcloud.io/dashboard?id=night-shift-crew&branch=main

Every night-shift run rescans, so the gate the crew checks is the gate on the
code it just changed. `npm run scan:ci` is not a thing: the scan lives in
`.github/workflows/sonar.yml` (manual) and in the night workflow (automatic).

| `SONAR_TOKEN`, `SONAR_PROJECT_KEY` | SonarQube Cloud access. Without them the crew still runs; the scan step reports `skipped`. |
| `CYCLE_MINUTES`, `RUN_UNTIL` | Cadence and when the night ends. |

Secrets live in `.env`, which is gitignored, and in the CI secrets. Nothing secret is written to the
logs: the crew logs issue keys, file counts, durations and costs, never tokens.

## Where this sits on the hackathon ladder

Their ladder for the two tools working together:

- Good: built with Tirion, runs on Omega. Yes.
- Better: the Omega agents read SonarQube results and act on them. Yes: the scout's work list comes
  from the SonarQube API, and after a kept fix the crew asks SonarQube again and records the issue
  delta instead of assuming the fix worked.
- Best: every code change is handed to Tirion, and nothing stays unless SonarQube passes it. That is
  the whole design: `tirion_fix` is the only tool that touches code, and `run_gate` stashes the change
  when the tests or the gate disagree.

## How to check it yourself

```bash
git log --oneline                        # the build, commit by commit, all inside the hackathon window
npm test                                 # 16 tests, offline, no network
node src/demo/restart.mjs                # the pull-the-plug test, with the numbers printed
node tools/replay-tirion.mjs runs/build/step2.jsonl   # the Tirion session that wrote this repo
tail -40 runs/night-shift.log            # a real night, one line per event
```

Every epoch under `runs/` is a real run: `runs/build/` is Tirion writing the code, `demo-restart-*` is
the kill-and-resume, `degrade-check` is a run where the model quota was gone and the crew degraded
instead of dying. `runs/README.md` explains each one.

## What it does not do

- It does not merge or push. A human reviews what the night produced.
- It does not touch behaviour. The scout refuses anything that changes logic, error handling,
  interfaces, security or performance.
- It does not invent a report. If the gate reverted every fix, the morning report says exactly that.
- The public-page watcher is deliberately dumb: it reports that a page changed and shows an excerpt.
  It does not interpret the change.

## Licence

MIT. See LICENSE.
