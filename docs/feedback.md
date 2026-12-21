# Feedback: Tirion and Omega, from one night of building

Written from what actually happened while building this crew on 21 December 2026, on Linux, headless,
with a free OpenRouter model. Nothing here is theoretical; each line cost me time or saved it.

## Tirion 0.5.0

**What worked**
- `curl install.sh | sh` on a Linux box with no display installed the CLI alone and said so, instead
  of failing on the desktop app. That is the right behaviour and it was clear.
- `tirion --prompt "..." --format jsonl` is a genuinely usable headless mode. I could run it from a
  Node tool step, parse the stream, and get a final answer plus a cost line.
- `--prompt-permission-mode auto-approve-ask` with `--access workspace` gave an unattended run that
  still stayed inside the workspace. No prompts, no stalls.
- The JSONL stream separates reasoning deltas, tool calls, the completed answer and a run outcome, so
  a supervisor can show progress instead of one opaque blob.
- Pointing it at a provider with `--build-provider-profile openrouter --build-base-model <model>` just
  worked, and the cost reported was honest (zero on a free model).

**What broke or cost me time**
- There is no `--model` flag. Model choice lives in `--build-base-model` plus a provider profile, and
  the naming (`build`) reads like a mode, not like "the model to use". I lost a while looking for it.
- Configuring an OpenAI-compatible endpoint is TOML-only and undocumented in `tirion help providers`:
  `provider_profiles.*` accepts `authentication`, `client_certificate`, `judge_prompt` and
  `upstream_providers` in the schema, with no `base_url` in sight. I gave up on my own endpoint and
  used a named provider. A `--base-url` flag, or one line in `tirion help providers` saying where the
  base URL lives, would fix this.
- The stream is extremely chatty: about 1,400 `reasoning_delta` events for one small task, which made
  logs large and parsing slower than it needed to be. A `--format jsonl --quiet-reasoning` would help.
- A trivial task (one small file) took about 100 seconds with a reasoning model. Not Tirion's fault,
  but there is no visible progress signal on stderr during long silent stretches, so a supervisor
  cannot tell "thinking" from "hung". A heartbeat event would solve it.
- `tirion auth set openrouter --value <key>` works, but the resulting `auth status` prints the
  environment variable name in a form that looks like a secret (`TIRION_CREDENTIAL_<hash>`), which is
  confusing when you are checking whether a key is stored.

## Omega 1.9.0

**What worked**
- `defineWorkflow` plus `AgentWorkflowRunner` with `onEvent` is a clean way to get crash safety: the
  runner awaits the handler, so writing the checkpoint synchronously in `workflow.checkpointed` means
  it is on disk before the next superstep starts. That is exactly what the pull-the-plug test needs.
- `runner.resume(workflow, input, { checkpoint })` does what it says: completed nodes are skipped and
  the run continues from `nextNodeIds`.
- `FileOmegaDurableTaskJournalStore` solved the "tools re-run on resume" problem completely once I
  found it, and the warning that pointed me at it (`OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`) was the reason
  I found it at all. Good warning.
- The cookbook recipes 39 (crash-safe workflow), 41 (nightly scheduled agent) and 52 (supervise CLI
  subagents) were the fastest path to a working design. Recipe 52 is why I treat Tirion as a worker
  rather than as a library.

**What broke or cost me time**
- `ProviderRegistry.register(model)` accepts a model object and silently registers nothing: the
  registry stays empty and the next agent step fails with "No provider is registered for model X".
  Passing `{ id, supports: ['text'], generate }` works. Two things would fix it: reject a model object
  with a clear error at registration time, and mention `supports` in the error message, because the
  real failure was `[...provider.supports]` throwing on undefined and being reported as "missing".
- That error message says "registry.register(model)", which is exactly the call that does not work.
  Following the message costs another loop.
- `AgentWorkflowRunner` needs the agents array to match the `agentStep` ids, but the failure is
  "Workflow node X references unknown agent: X" with no hint that the runner's `agents` option is the
  place to fix it.
- The distinction between a tool step, an agent step and a "role" is not obvious when your agents have
  no tools: I first built the roles as tools that call the model, then moved them to `agentStep` once
  the provider registration was right. The docs would benefit from one sentence: "an agent with no
  tools is still an agent, and it gets retries, checkpoints and a contract".
- Checkpoint events carry the whole state, so a long cycle writes a large file every superstep. Fine
  for a night, worth knowing for a week.

## What I would ask for next

- A `--base-url` (or documented TOML) path for OpenAI-compatible endpoints in Tirion.
- A heartbeat event in Tirion's JSONL while the model is thinking.
- `ProviderRegistry.register` that refuses a bare model object loudly, and an error message that
  names `supports`.
- A one-page "supervise a CLI coding agent from an Omega workflow" guide that combines recipes 39 and
  52, since that combination is the whole point of this hackathon.
