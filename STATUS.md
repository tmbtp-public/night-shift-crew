# Status, 21 Dec 12:07 UTC

## Repo is live
https://github.com/tmbtp-public/night-shift-crew (public, MIT, 28 commits). Owner account tmbtp-public;
password reset with his authorisation and stored in the Vault. Temporary push tokens deleted.

Still to do, in order:
1. Repo secret OPENROUTER_API_KEY (needs the vault sandbox approval, link sent to main).
2. SonarQube Cloud: signed in with GitHub as tmbtp-public (session saved in the browser). I took the
   manual route to avoid installing the SonarQube GitHub App on his account without asking. Stuck at
   onboarding/create-organization (plan=oss): name and key filled, the page sits on a review state and
   Confirm does not advance. Resume there next run, or ask main whether installing the SonarQube
   GitHub App (the recommended import path) is acceptable on his account.
3. Tonight 00:00-07:00 UTC: the CI night shift runs by itself. Watch the first slice.
4. Final demo video from the real night; submission form before 23 Dec 19:29 Casablanca.


## Working
- Repo /workspace/night-shift-crew, 15 commits, `npm test` green (16 tests).
- Crew: Omega workflow with three real agents (scout, fixer, scribe) handing work to each other,
  Tirion headless doing every code change, tests + SonarQube quality gate deciding what stays.
- Crash safety: checkpoint per superstep + a file-backed tool journal per cycle.
  `node src/demo/restart.mjs` passes: resumed true, cycle finished true, no step ran twice.
- Logs: runs/night-shift.log (human, UTC + Casablanca) and runs/<epoch>/events.jsonl (machine).
- Degradation: a rate-limited or dead model records the failure and the cycle finishes; the report
  falls back to a deterministic Darija summary from the facts instead of an empty page.
- CI: .github/workflows/night-shift.yml, two chained ~3h20 slices at 22:00 UTC, log committed back.
- README for judges, docs/DEMO.md shot list, docs/SPEC.md, docs/omega-notes.md.

## Blocked on the owner
1. GitHub connect (repo + Actions host). Link sent 21 Dec, still not connected.
2. SonarQube Cloud project (SONAR_TOKEN + SONAR_PROJECT_KEY in .env and CI secrets).
3. Model quota: OpenRouter free tier is 50 requests/day per account, reset at 00:00 UTC (01:00 local).
   Options given to main: free Google AI Studio key (recommended, 500/day, no card), start the night
   at 01:00 local, or $10 OpenRouter credits (spends money, not recommended).
4. OPENROUTER_API_KEY as a GitHub repo secret for the CI run (copy link sent to main).

## Degradation, proven
With the model quota exhausted, a cycle fails at the scout step, the public-page watch still runs
(outside the model path), and the report falls back to the deterministic Darija summary. Run
`runs/degrade-check` shows exactly that.

## Next
- Wire SonarQube the moment the project exists; run the first real fix cycle.
- Demo video: first cut done (docs/demo-draft.mp4, 75s). Final cut after the real night, from the
  Actions log, with the same renderer (tools/capture.py + tools/render.py).
- Feedback form on Tirion and Omega: drafted in docs/feedback.md, ready to paste.
- Submit on the WeMakeDevs page before 23 Dec 19:29 Casablanca.
