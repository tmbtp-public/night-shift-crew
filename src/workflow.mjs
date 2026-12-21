import {
  AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry,
  agentStep, defineWorkflow, inputStep, outputStep, toolStep
} from '@future-agi/omega-core';
import { fixerAgent, scoutAgent, scribeAgent } from './agents.mjs';

/**
 * One night cycle. Three agents hand work to each other: the scout picks, the fixer writes the
 * instruction, and Tirion does the change; the gate decides whether the change stays.
 */
export function cycleWorkflow({ model }) {
  return defineWorkflow({
    id: 'night-cycle',
    name: 'Night cycle',
    steps: [
      inputStep(),
      toolStep('scan', 'sonar_issues', { arguments: { limit: 20 }, retry: { maxAttempts: 2, backoffMs: 2000 } }),
      agentStep('triage', scoutAgent(model), {
        input: 'Open SonarQube issues, as JSON: {{nodes.scan.content.issues}}'
      }),
      agentStep('instruct', fixerAgent(model), {
        input: 'The scout picked these issues: {{nodes.triage.content}}. Write the single instruction for Tirion.'
      }),
      toolStep('fix', 'tirion_fix', {
        arguments: { instruction: '{{nodes.instruct.content}}', issueKey: '{{nodes.triage.content}}' },
        retry: { maxAttempts: 2, backoffMs: 5000 }
      }),
      toolStep('gate', 'run_gate', { arguments: { issueKey: '{{nodes.triage.content}}' } }),
      toolStep('watch', 'watch_pages', { arguments: {} }),
      outputStep('final', { inputFrom: 'nodes.gate.content' })
    ]
  }).workflow;
}

/** The handover: one short Darija report from the night's facts. */
export function reportWorkflow({ model }) {
  return defineWorkflow({
    id: 'morning-report',
    name: 'Morning report',
    steps: [
      inputStep(),
      agentStep('report', scribeAgent(model), { input: 'The night, as JSON: {{input.facts}}' }),
      outputStep('final', { inputFrom: 'nodes.report.content' })
    ]
  }).workflow;
}

export function crewAgents(model) {
  return [scoutAgent(model), fixerAgent(model), scribeAgent(model)];
}

export function createRunner({ tools, model, agents = [], onEvent, journal }) {
  const registry = new ToolRegistry();
  for (const definition of tools) registry.register(definition);
  const providers = new ProviderRegistry();
  // A provider must advertise its modalities; the agent contract reads them.
  providers.register({ id: model.id, supports: ['text'], generate: (request) => model.generate(request) });
  const runtime = new OmegaRuntime({ tools: registry, providers, ...(journal ? { journal } : {}) });
  return new AgentWorkflowRunner({ runtime, agents, ...(onEvent ? { onEvent } : {}) });
}
