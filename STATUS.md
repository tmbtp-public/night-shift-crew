# Status, 21 Dec 12:07 UTC

## Repo is live
https://github.com/tmbtp-public/night-shift-crew (public, MIT, 28 commits). Owner account tmbtp-public;
password reset with his authorisation and stored in the Vault. Temporary push tokens deleted.

Still to do, in order:
1. Repo secret OPENROUTER_API_KEY (needs the vault sandbox approval, link sent to main).
2. SonarQube Cloud: signed in as tmbtp-public. The SonarQubeCloud GitHub App IS installed on his
   account (installation_id 195605032), limited to the night-shift-crew repository. Main approved the
   install and requires it revoked at submission time, in the same session.
   STUCK at onboarding/create-organization (plan=oss): the review panel shows Name/Key tmbtp-public and
   the "Create OSS organization" button does nothing when clicked (JS click and ref click both). Next
   attempt: try the "Start free plan" button first, then Create OSS organization; if still stuck, create
   the organization from /organizations/create and then import the project from the installed app.
   Then: project key + token into .env and the CI vars, and a scanner step in the workflow.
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
2. SonarQube Cloud project: DONE 21 Dec. Org `night-shift-crew-oss`, project key
   `night-shift-crew`, gate OK on the first analysis, SONAR_TOKEN set as a repo secret.
3. Model quota: OpenRouter free tier is 50 requests/day per account, reset at 00:00 UTC (01:00 local).
   Options given to main: free Google AI Studio key (recommended, 500/day, no card), start the night
   at 01:00 local, or $10 OpenRouter credits (spends money, not recommended).
4. OPENROUTER_API_KEY as a GitHub repo secret for the CI run: waiting on the owner's
   one-click Vault approval to fill it straight into the GitHub form.

## Degradation, proven
With the model quota exhausted, a cycle fails at the scout step, the public-page watch still runs
(outside the model path), and the report falls back to the deterministic Darija summary. Run
`runs/degrade-check` shows exactly that.

## Next
- SonarQube is wired and green; the first real fix cycle runs tonight at 00:00 UTC.
- Demo video: first cut done (docs/demo-draft.mp4, 75s). Final cut after the real night, from the
  Actions log, with the same renderer (tools/capture.py + tools/render.py).
- Feedback form on Tirion and Omega: drafted in docs/feedback.md, ready to paste.
- Submit on the WeMakeDevs page before 23 Dec 19:29 Casablanca.
