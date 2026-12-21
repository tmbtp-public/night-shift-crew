# Omega API notes (checked against the installed packages, 21 Dec 2026)

Packages installed: @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.9.x).
Import everything from `@future-agi/omega-core`. These exports exist: defineWorkflow, inputStep,
outputStep, toolStep, agentStep, AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry,
tool, chatCompletionsModel.

## A live model over an OpenAI-compatible endpoint (OpenRouter)

```js
import { chatCompletionsModel } from "@future-agi/omega-core";

const model = chatCompletionsModel({
  id: "crew-model",                                  // the id agents name in their `model` field
  baseUrl: "https://openrouter.ai/api/v1",           // provider POSTs to `${baseUrl}/chat/completions`
  model: "nvidia/nemotron-3.5-lightning:free",       // the provider's own model id
  apiKey: process.env.OPENROUTER_API_KEY
});
```

## Tools

```js
import { tool } from "@future-agi/omega-core";

const sonarIssues = tool({
  name: "sonar_issues",
  description: "List open SonarQube issues for this repository.",
  inputSchema: { limit: "number" },          // plain field -> type map, not JSON Schema
  execute: async ({ limit }) => ({ issues: [], skipped: "sonar not configured" })
});
```

## Workflow and runner

```js
import {
  AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry,
  agentStep, defineWorkflow, inputStep, outputStep, tool, toolStep
} from "@future-agi/omega-core";

const spec = (model) => ({
  id: "triage",
  name: "Triage",
  instructions: "Pick the safe issues. Answer with strict JSON.",
  model: model.id,
  tools: []
});

const workflow = defineWorkflow({
  id: "cycle",
  name: "Night cycle",
  steps: [
    inputStep(),
    toolStep("scan", "sonar_issues", { arguments: { limit: 20 }, retry: { maxAttempts: 2, backoffMs: 2000 } }),
    agentStep("triage", spec(model), { input: "Issues: {{nodes.scan.content.issues}}" }),
    toolStep("fix", "tirion_fix", { arguments: { plan: "{{nodes.triage.content}}" } }),
    outputStep("final", { inputFrom: "nodes.fix.content" })
  ]
}).workflow;

const tools = new ToolRegistry();
tools.register(sonarIssues);
const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(model) });
const runner = new AgentWorkflowRunner({ runtime, agents: [spec(model)], onEvent });
const result = await runner.run(workflow, { input: { cycle: 1 } });
// result.status, result.output, result.steps[] each with nodeId, superstep, content
```

## Checkpoints and resume

`onEvent` receives events; the ones that matter are `event.kind === 'workflow.checkpointed'` with
`event.workflowRunId` and `event.checkpoint` = `{ phase, superstep, completedNodeIds, nextNodeIds,
state }`. The runner awaits onEvent, so writing the checkpoint synchronously in the handler means it
is on disk before the next superstep starts. To resume:

```js
const { checkpoint } = loadCheckpoint(file);
await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint });
```

Nodes that are in `completedNodeIds` are not run again; the resume starts at `nextNodeIds` with the
saved node outputs. This is what makes the pull-the-plug test real.

## Scheduling a nightly run (optional, CLI)

`omega durable-task due-run --spec omega.agent.json --schedule-file nightly.schedule.json --run-store .omega/runs.sqlite`
queues at most one run per night; `omega worker --run-store .omega/runs.sqlite` drains it. The crew
here schedules itself with its own loop in src/run.mjs, which is simpler to watch and to demo.
