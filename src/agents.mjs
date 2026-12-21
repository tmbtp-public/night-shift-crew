/** The three roles in the crew. Each has one job, its own instructions, and no tools. */

export function scoutAgent(model) {
  return {
    id: 'scout', name: 'Scout', model: model.id, tools: [],
    instructions: [
      'You read a list of SonarQube issues from this repository and pick at most three that are safe to fix overnight without changing behaviour.',
      'Safe: naming, dead code, unused imports, duplicated string literals, missing await in tests, redundant checks.',
      'Not safe: anything that touches logic, error handling, public interfaces, security rules or performance.',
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
      'Never ask for refactors, new dependencies, behaviour changes or new files.',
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
      'If nothing was fixed, say so in the first line instead of hiding it.',
      'End with one line starting with "خاصك:" naming what the human must do next, or "خاصك: والو" if nothing.'
    ].join(' ')
  };
}

/** One turn with a role's instructions. */
export async function askModel({ model, agent, input, maxOutputTokens = 2500 }) {
  const response = await model.generate({
    messages: [{ role: 'system', content: agent.instructions }, { role: 'user', content: String(input ?? '') }],
    maxOutputTokens
  });
  const content = response?.content ?? response?.text ?? '';
  return typeof content === 'string' ? content : JSON.stringify(content);
}
