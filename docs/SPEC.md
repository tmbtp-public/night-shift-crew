# night-shift-crew: build spec

An overnight Omega agent crew. It runs unattended for hours, fixes small issues in its own
repository by handing each fix to Tirion (Sonar's coding agent, headless), keeps a change only when
the tests and the SonarQube quality gate pass, watches a few public pages, and writes one short
morning report in Moroccan Darija.

Everything here is Node 22 ESM, no dependencies except the three Omega packages already in
package.json. Tests use node:test. Do not add npm packages.

## Hard rules

- Crash-safe: every superstep is checkpointed to disk before the next one starts. A restarted
  process resumes from the checkpoint and never repeats a finished step.
- No secrets in code or logs. Read configuration from environment variables (see src/config.mjs).
- Every action appends a timestamped line to runs/night-shift.log and a JSON object to
  runs/<epoch>/events.jsonl. The log must be readable hour by hour by a human.
- Failures are logged, never thrown past the cycle boundary. A broken SonarQube, a dead Tirion, a
  404 page: the cycle records the error and continues.
- Nothing is committed to git by the crew. It leaves the working tree changed and reports what it
  did; a human reviews.

## Files to write

### src/config.mjs
`loadConfig({env = process.env, root = process.cwd()})` returns:
`{ root, runsDir, epoch, model, backend, tirion:{bin, model, provider}, sonar:{host, token, projectKey, enabled}, cycleMinutes, runUntil, watchTargets }`.
It must read `.env` from the repo root if present (simple KEY=VALUE parser, ignore comments and
blank lines, do not override variables already set in the environment). `sonar.enabled` is true only
when both token and projectKey are non-empty. `watchTargets` is the array from src/chores/watch.mjs.

### src/log.mjs
`createLogger({runsDir, epoch, now = () => new Date()})` returns an object with:
- `event(obj)` appends `{ts, ...obj}` to runs/<epoch>/events.jsonl.
- `line(text, fields = {})` appends one human line to runs/night-shift.log:
  `2026-12-21T22:04:11.000Z 23:04 crew cycle=3 event=tirion.done ok=true` (UTC ISO, then local
  Africa/Casablanca HH:MM, then the text, then sorted key=value pairs). Also emits `event` with
  `kind:'line'`.
- `child(fields)` returns a logger that merges those fields into every call.
- `readEvents()` returns the parsed events array for this epoch.
Create runs/ and runs/<epoch>/ if missing. Never throw on log failure.

### src/state.mjs
- `atomicWriteJson(file, value)`: write to `<file>.tmp`, fsync not required, rename over.
- `readJson(file, fallback)`.
- `createState({runsDir, epoch})` returns `{ load(), save(), markCycleDone(n), isCycleDone(n),
  get(key, fallback), set(key, value) }` backed by runs/<epoch>/state.json
  `{ cyclesDone: [], values: {} }`.
- `checkpointFile(runsDir, epoch, cycle)` returns the path of the cycle checkpoint.
- `saveCheckpoint(file, payload)` / `loadCheckpoint(file)` using atomicWriteJson.

### src/chores/watch.mjs
`defaultTargets()` returns an array of `{id, url, label}`: the public pages the crew watches. Use
these five, ids in this order: `competitions` (https://www.wemakedevs.org/hackathons), `aiart`
(https://aicontest.info/), `visa-pt` (https://morocco.blsportugal.com/), `visa-es`
(https://morocco.blsinternational.com/), `repo` (https://github.com/future-agi/omega).

`checkTargets({targets, snapshotDir, fetchImpl = fetch, logger, timeoutMs = 20000})` fetches each
target with a timeout, normalizes the body to text (strip tags, collapse whitespace), hashes it with
sha256, and compares with the saved snapshot at `<snapshotDir>/<id>.json`. It returns an array of
`{id, url, ok, status, changed, hash, previousHash, title, bytes, error}`. On the first run there is
no previous hash, so `changed` is false and `first: true`. A failed fetch returns `ok:false` with the
error message and leaves the previous snapshot untouched. Save the new snapshot only when the fetch
succeeded.

### src/chores/sonar.mjs
Small client for SonarQube Cloud, token in `Authorization: Bearer <token>`.
- `listIssues({host, token, projectKey, limit = 20, types = 'CODE_SMELL', fetchImpl = fetch})`
  calls `/api/issues/search?componentKeys=...&statuses=OPEN&types=...&ps=<limit>` and returns
  `[{key, rule, message, component, line, severity, type, effort}]`.
- `qualityGate({host, token, projectKey, fetchImpl = fetch})` calls
  `/api/qualitygates/project_status?projectKey=...` and returns `{status, conditions:[{metric, status, actualValue, errorThreshold}]}`.
- Both return `{ok:false, error}` instead of throwing on HTTP or network errors.
- `available({token, projectKey})` returns a boolean.

### src/chores/tirion.mjs
`runTirion({prompt, cwd, config, logFile, timeoutMs = 600000, spawnImpl = spawn})` runs
`<bin> --prompt <prompt> --format jsonl --access workspace --prompt-permission-mode auto-approve-ask
--build-provider-profile <provider> --build-base-model <model> -C <cwd>` and returns
`{ok, text, costUsd, inputTokens, outputTokens, durationMs, timedOut, stderr}`.
Parse stdout line by line as JSON; keep the last event with `type === 'completed'` (its
`data.text` is the answer, `data.cost` holds tokens and cost), and the last `run_outcome`. Write the
raw JSONL to `logFile` when given. On timeout kill the child and set `timedOut: true`.

`gitChangedFiles({cwd})` returns the list of paths from `git status --porcelain`.
`gitDiff({cwd, maxChars = 4000})` returns the trimmed `git diff` text.

### src/chores/gate.mjs
- `runTests({cwd, timeoutMs = 300000})` runs `npm test --silent` and returns `{ok, code, output}`.
- `revertWorktree({cwd})` runs `git checkout -- .` and `git clean -fd -- src test` so a failed fix
  leaves no half-change behind. Return `{ok, output}`.
- `gatePassed(gate)` true when `gate.status === 'OK'`.
- `checkGate({config, logger})` wraps sonar.qualityGate and returns `{checked, status, conditions, error}`;
  when Sonar is not configured it returns `{checked:false, status:'not-configured'}`.

### src/agents.mjs
Export three agent specs as plain objects with `id`, `name`, `instructions`, `model`, `tools: []`.
- `scoutAgent(model)`: reads a JSON list of SonarQube issues and picks at most three that are safe
  to fix without changing behaviour (naming, dead code, unused imports, missing await in tests,
  duplicated string literals). Answers with strict JSON: `{"picks":[{"key":"...","why":"..."}]}`.
- `fixerAgent(model)`: given one issue plus the diff-free context, writes the exact instruction to
  hand to Tirion: one short paragraph, imperative, naming the file and the smallest change, and
  ending with "Do not change anything else." Answers with the instruction text only.
- `scribeAgent(model)`: given the night's facts as JSON, writes the morning report in Moroccan
  Darija (Arabic script), at most 150 words, honest about failures, ending with one line starting
  "خاصك:" listing what needs the human. No invented facts.

### src/workflow.mjs
Build Omega workflows with `defineWorkflow`, `inputStep`, `toolStep`, `agentStep`, `outputStep`,
`AgentWorkflowRunner`, `OmegaRuntime`, `ProviderRegistry`, `ToolRegistry`, `tool` from
`@future-agi/omega-core` (see docs/omega-notes.md for the exact shapes).

`cycleWorkflow({agents, tools, model})`: steps
1. `inputStep()`
2. `toolStep('scan', 'sonar_issues', ...)` (skips cleanly when Sonar is off)
3. `agentStep('triage', scoutAgent)` with the issue list as input
4. `toolStep('fix', 'tirion_fix', {arguments:{issue:'{{nodes.triage.content}}'}, retry:{maxAttempts:2,backoffMs:5000}})`
5. `toolStep('gate', 'run_gate', ...)`
6. `agentStep('note', scribeAgent)` is NOT in the cycle; the cycle's `outputStep` returns the facts object.
`reportWorkflow({agents, model})`: input facts, one `agentStep('report', scribeAgent)`, output.

`createRunner({tools, agents, model, onEvent})` returns an `AgentWorkflowRunner` wired to an
`OmegaRuntime` with a `ToolRegistry` and `ProviderRegistry`.

### src/run.mjs
The entry point. `node src/run.mjs [--until HH:MM] [--cycle-minutes N] [--once] [--report-only] [--epoch ID]`.
1. Load config, create the logger, write a `run.start` line with pid, node version, model, hostname,
   and the resolved `until` time.
2. Register the tools: `sonar_issues`, `tirion_fix`, `run_gate`, `watch_pages`, `write_report`.
3. Loop: while `now < until` and not `--once`, run one cycle per `cycleMinutes`:
   - if a checkpoint for this cycle exists, resume it; else start it. Either way mark the cycle done
     in state only after the workflow finishes.
   - between cycles write a `cycle.heartbeat` line with the cycle number, elapsed minutes and what
     the last cycle did.
4. After the loop (or with `--report-only`), build the facts object from state and events, run the
   report workflow, write `runs/<epoch>/morning-report.md` and copy it to `runs/morning-report.md`.
   Also append `run.end` with total duration.
5. Exit code 0 even when chores failed; the report says what failed.

### src/demo/restart.mjs
The pull-the-plug test, for the demo and for CI: start `src/run.mjs --once` in a child process with a
fake slow Tirion (`TIRION_BIN=test/fixtures/slow-tirion.mjs`), wait until the child has written a
`tirion.start` event, SIGKILL it, print what was checkpointed, then start a new process with the same
`--epoch` and show that the finished steps are not repeated and the cycle completes. Print a short
report: the killed step, the resumed step, the number of times each tool ran.

## Tests (test/)
- `config.test.mjs`: .env parsing, env precedence, sonar.enabled.
- `log.test.mjs`: a line lands in both files with the right fields.
- `state.test.mjs`: atomic write, cycle bookkeeping, checkpoint round trip.
- `watch.test.mjs`: first run is not a change, a changed body is, a failed fetch keeps the old snapshot.
- `sonar.test.mjs`: parses issues and gate from canned JSON, returns `{ok:false}` on 500.
- `tirion.test.mjs`: parses JSONL, picks the completed text and cost, times out cleanly (use a fixture
  script as the bin).
- `gate.test.mjs`: `runTests` maps exit codes, `revertWorktree` is called on failure.
- `workflow.test.mjs`: one full cycle against fakes (fake fetch, fake tirion, echo model) and one
  resume-from-checkpoint test that proves the scan step does not run twice.

Aim for real assertions, not smoke tests. `npm test` must pass offline: no network in tests.
