/**
 * The model the crew thinks with, wrapped so the night knows what it spent and why it stopped.
 * A 429 is recorded here, once, with the provider's own words: the workflow runtime reports a
 * failed step without the reason, and the reason is the only thing worth reading in the morning.
 */
export function budgetedModel({ base, budget, logger } = {}) {
  const state = { requests: 0, quotaHit: false, lastError: null };
  const quotaPattern = /429|rate.?limit|free-models-per-day|quota|insufficient credits/i;

  const model = {
    id: base.id,
    generate: async (request) => {
      if (budget && !budget.canSpendCrew()) {
        const error = new Error('night budget: the model request budget for tonight is spent');
        error.code = 'night-budget';
        state.lastError = error.message;
        throw error;
      }
      if (budget) budget.spendCrew(1);
      state.requests += 1;
      try {
        return await base.generate(request);
      } catch (error) {
        const message = error?.message ?? String(error);
        state.lastError = message;
        if (quotaPattern.test(message)) {
          state.quotaHit = true;
          budget?.noteQuota(message);
          logger?.line('model.rate_limited', { error: message.slice(0, 300) });
        }
        throw error;
      }
    }
  };

  return { model, state };
}
