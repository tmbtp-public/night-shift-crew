import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry, defineWorkflow, inputStep, outputStep, toolStep } from '@future-agi/omega-core';

/** One night cycle: read the issues, decide what is safe, ask Tirion, keep only what passes the gate. */
export function cycleWorkflow() {
  return defineWorkflow({
    id: 'night-cycle',
    name: 'Night cycle',
    steps: [
      inputStep(),
      toolStep('scan', 'sonar_issues', { arguments: { limit: 20 }, retry: { maxAttempts: 2, backoffMs: 2000 } }),
      toolStep('triage', 'triage_issues', { arguments: { issues: '{{nodes.scan.content.issues}}' } }),
      toolStep('instruct', 'write_instruction', { arguments: { picks: '{{nodes.triage.content.picks}}' } }),
      toolStep('fix', 'tirion_fix', { arguments: { instruction: '{{nodes.instruct.content.instruction}}', issueKey: '{{nodes.triage.content.picks}}' }, retry: { maxAttempts: 2, backoffMs: 5000 } }),
      toolStep('gate', 'run_gate', { arguments: { issueKey: '{{nodes.triage.content.picks}}' } }),
      toolStep('watch', 'watch_pages', { arguments: {} }),
      outputStep('final', { inputFrom: 'nodes.gate.content' })
    ]
  }).workflow;
}

/** The handover: one short Darija report from the night's facts. */
export function reportWorkflow() {
  return defineWorkflow({
    id: 'morning-report',
    name: 'Morning report',
    steps: [
      inputStep(),
      toolStep('report', 'write_report', { arguments: { facts: '{{input.facts}}' } }),
      outputStep('final', { inputFrom: 'nodes.report.content.report' })
    ]
  }).workflow;
}

export function createRunner({ tools, model, onEvent, journal }) {
  const registry = new ToolRegistry();
  for (const definition of tools) registry.register(definition);
  const providers = new ProviderRegistry();
  providers.register({ id: model.id, generate: (request) => model.generate(request) });
  const runtime = new OmegaRuntime({ tools: registry, providers, ...(journal ? { journal } : {}) });
  return new AgentWorkflowRunner({ runtime, agents: [], ...(onEvent ? { onEvent } : {}) });
}
