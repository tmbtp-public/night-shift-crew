# What is in here

Two kinds of evidence, both written by the crew itself while it worked.

- `night-shift.log` — the human log, one line per event, UTC timestamp then Casablanca local time.
  Read it top to bottom and you can follow the night hour by hour.
- `<epoch>/events.jsonl` — the same events as JSON, one object per line, for machines.
- `<epoch>/checkpoint-cycle-N.json` — the checkpoint written after every workflow superstep. This is
  what a restarted process resumes from.
- `<epoch>/journal-cycle-N.json` — the tool journal. It is why a resumed cycle does not run a tool a
  second time.
- `<epoch>/tirion/fix-N.jsonl` — the raw stream from Tirion for each fix it was asked to make.
- `<epoch>/snapshots/` — the hash of each watched page from the last successful fetch.
- `<epoch>/morning-report.md` — the Darija report, and `morning-report.md` at the top level is a copy
  of the most recent one.

Epochs in this repo:

- `demo-restart-*` — the pull-the-plug test: the process was killed with SIGKILL mid-cycle and
  restarted on the same epoch.
- `loop-test` — a two-minute bounded shift used to check the sleep and stop logic.
- `smoke-*` — early single cycles while the crew was being built; keep them, they show the failures.
- `build/` — the Tirion sessions that wrote this repository, before the crew itself existed.
