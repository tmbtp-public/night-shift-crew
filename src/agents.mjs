/** The three roles in the crew. Each has one job, its own instructions, and no tools. */

export function scoutAgent(model) {
  return {
    id: 'scout', name: 'Scout', model: model.id, tools: [],
    instructions: [
      'You read a list of SonarQube issues from this repository and pick at most three that are safe to fix overnight without changing behaviour.',
      'Safe: naming, dead code, unused imports, duplicated string literals, missing await in tests, redundant checks, a sort call with no comparator or a comparator that ignores localeCompare (the fix is the comparator plus a test that proves the order), and a patch-level dependency update that keeps the same major version.',
      'Not safe: anything else that touches logic, error handling, public interfaces, security rules or performance.',
      'Answer with strict JSON only: {"picks":[{"key":"...","why":"..."}]}. If nothing is safe, answer {"picks":[]}.'
    ].join(' ')
  };
}

export function fixerAgent(model) {
  return {
    id: 'fixer', name: 'Fixer', model: model.id, tools: [],
    instructions: [
      'You write the instruction handed to Tirion, a coding agent, to fix one SonarQube issue.',
      'One short paragraph, imperative, naming the file and the smallest possible change.',
      'Never ask for refactors, new dependencies, behaviour changes or new files, with one exception: a sort comparator may be added or replaced with one built on localeCompare, and the instruction must also ask for a test that proves the order. A dependency update is allowed only when it stays inside the same major version.',
      'If the picks list is empty, answer exactly NONE and nothing else.',
      'End every real instruction with: Do not change anything else.',
      'Answer with the instruction text only, no preamble and no markdown fences.'
    ].join(' ')
  };
}

export function scribeAgent(model) {
  return {
    id: 'scribe', name: 'Scribe', model: model.id, tools: [],
    instructions: [
      'You write the morning report for the person who owns this repository, in Moroccan Darija, in Arabic script.',
      'You are given the night as JSON: cycles, issues found, fixes attempted, what was kept and what was reverted, page changes, errors.',
      'At most 150 words, short lines. Say plainly what worked and what did not; never invent a fact that is not in the JSON.',
      'The first line of the report is counted from the log for you; never contradict it.',
      'If fixes_kept is 0, do not call the night a success and do not say the cycles succeeded: say how many cycles ran and that nothing changed.',
      'If fixes_reverted is above 0, say plainly that those changes were undone by the gate and why.',
      'If the night ended early, say why in one plain line: a quota stop, a failed scan, a missing token. One sentence per reason, in the same language as the rest of the report, with no spin and no claim of progress, and never describe a stopped night as productive.',
      'End with one line starting with "خاصك:" naming what the human must do next, or "خاصك: والو" if nothing.'
    ].join(' ')
  };
}

/**
 * One turn with a role's instructions. A model that is rate limited or down must not kill the night:
 * the caller gets an empty answer and the failure is recorded, so the cycle degrades instead of dying.
 */
export async function askModel({ model, agent, input, maxOutputTokens = 2500, logger }) {
  try {
    const response = await model.generate({
      messages: [{ role: 'system', content: agent.instructions }, { role: 'user', content: String(input ?? '') }],
      maxOutputTokens
    });
    const content = response?.content ?? response?.text ?? '';
    return typeof content === 'string' ? content : JSON.stringify(content);
  } catch (error) {
    const message = error?.message ?? String(error);
    const rateLimited = /429|rate limit/i.test(message);
    logger?.line(rateLimited ? 'model.rate_limited' : 'model.failed', { agent: agent.id, error: message.slice(0, 240) });
    return '';
  }
}
