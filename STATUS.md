# Status, 21 Dec 10:35 UTC (build in progress)

Working now:
- src/config.mjs, log.mjs, state.mjs, chores/{watch,sonar,tirion,gate}.mjs, agents.mjs, tools.mjs, workflow.mjs, run.mjs.
- `npm test` passes, 9 tests (logger, state, checkpoints, watch diffing, sonar parsing, tirion JSONL parsing, timezone scheduling).
- One real cycle ran end to end against OpenRouter (free model) and the public pages: sonar skipped (not configured yet),
  triage + instruction through the model, Tirion skipped because there was nothing to fix, gate reverted because `npm test`
  failed at that moment (no test dir yet), five watch targets checked, cycle succeeded, report written.
- Tirion 0.5.0 installed and authenticated against OpenRouter; Omega 1.9.0 installed; zero-credit OpenRouter key created.

Open, in order:
1. GitHub repo + SonarQube Cloud project (waiting on the owner). Then set SONAR_TOKEN / SONAR_PROJECT_KEY in .env,
   import the repo, and let the crew read real issues.
2. Report body came out empty on the first real cycle: check `write_report` templating and the scribe output length.
3. `run.start` line was missing from events.jsonl on that cycle; the human log had it. Check createLogger ordering.
4. The Omega warning "tool calls re-run on resume: no durable tool journal" must be resolved for a genuine
   pull-the-plug test: either a tool journal or effects moved out of tool steps.
5. Demo harness src/demo/restart.mjs not written yet.
6. Overnight run: 23:00-06:00 Casablanca tonight, `node src/run.mjs --until 06:00 --cycle-minutes 20`.
