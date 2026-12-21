# How the crew is put together

```
                    ┌──────────────────────────────────────────────┐
   every 30 min     │  src/run.mjs  (the night)                    │
   ────────────────▶│  loop · sleep · checkpoint · stop at 08:00   │
                    └───────────────┬──────────────────────────────┘
                                    │ one cycle = one Omega workflow
                                    ▼
   ┌────────────────────────────────────────────────────────────────────┐
   │  cycle workflow (src/workflow.mjs)                                 │
   │                                                                    │
   │  scan ──▶ triage ──▶ instruct ──▶ fix ──▶ gate ──▶ output          │
   │  tool     scout       fixer       tirion   tests+                    │
   │  Sonar    agent       agent       tool     quality gate             │
   └────────────────────────────────────────────────────────────────────┘
        │                       │                     │
        │ SonarQube API         │ model               │ tirion --prompt
        ▼                       ▼                     ▼
   open issues            three roles           headless coding agent
   quality gate           (scout/fixer/scribe)  writes the change
```

Outside the workflow, because it must run even when the model is rate limited: the public-page watch
(`watch_pages`), once per cycle.

## Why it survives a kill

1. The Omega runner calls `onEvent` for every superstep and awaits it. `src/run.mjs` writes the
   checkpoint to `runs/<epoch>/checkpoint-cycle-N.json` inside that handler, atomically (temp file,
   then rename). A kill mid-write leaves the previous checkpoint intact.
2. Each cycle also has a file-backed tool journal (`journal-cycle-N.json`). On resume, a tool that
   already finished is not called again; the journal is what makes that true rather than hopeful.
3. `state.json` records which cycles finished, so a restart never redoes a whole cycle.
4. `git stash push --include-untracked -- src test` is how a rejected change is undone: recoverable,
   and it never touches the logs.

The proof is `src/demo/restart.mjs`: it kills the process with SIGKILL mid-cycle, restarts on the same
epoch, and prints how many times each step ran before and after.

## Why a change stays or goes

- `runTests` runs `npm test`. A red suite means the change is stashed, whatever SonarQube says.
- `checkGate` asks SonarQube for the quality gate of the main branch. Not configured is not a failure;
  a failing gate is.
- When both pass, the crew asks SonarQube for the issue list again and records the delta, so the report
  says "the issue count moved from 6 to 5" rather than "I fixed it".

## The three roles

| Role | Sees | Answers with | Never does |
| --- | --- | --- | --- |
| scout | the open issue list as JSON | `{"picks":[{key,why}]}`, at most three | touch code |
| fixer | the scout's picks | one imperative instruction ending "Do not change anything else." | ask for refactors or new files |
| scribe | the night's facts as JSON | at most 150 words of Darija, ending with what needs the human | invent a fact |

The roles have no tools. Tirion is the only thing that writes code, and it is called by the `fix`
tool, not by an agent, so the crew's hands and its judgement stay separate.
