# Demo video, 3 minutes or less (shot list)

The video has to show three things: Tirion building the project, the agents working, and the
pull-the-plug test. Keep it to real terminal output; no slides.

1. **0:00-0:20 — what it is.** One sentence over the README: an overnight crew that fixes its own
   SonarQube issues with Tirion and leaves a Darija report. Show the repo tree.
2. **0:20-0:55 — Tirion builds.** Replay a real session from `runs/build/`: the prompt, the files it
   wrote, the cost line at the end (`estimated_usd_micros: 0`).
3. **0:55-1:35 — the crew works.** `node src/run.mjs --once`, then the log scrolling: `sonar.scanned`,
   `scout.picked`, `fixer.instructed`, `tirion.start`, `tirion.done`, `gate.kept`. Point at the gate
   line: the change stayed because tests and the quality gate passed.
4. **1:35-2:20 — pull the plug.** `node src/demo/restart.mjs`: the SIGKILL, the checkpoint contents,
   the restart, and the final `PASS: nothing that finished before the kill ran again.`
5. **2:20-2:50 — the morning report.** The Darija report, read on screen, including the line that says
   what needs the human.
6. **2:50-3:00 — SonarQube.** The project page with the quality gate passing on main.

Rules: no cut that hides a failure, no re-recorded take pretending to be the first, and if a step
failed that night, the video shows the failure and the revert line.
