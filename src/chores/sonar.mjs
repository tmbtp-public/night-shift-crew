/** A very small SonarQube Cloud client: open issues, and the quality gate of the main branch. */

export const available = ({ token, projectKey } = {}) => Boolean(token && projectKey);
const auth = (token) => ({ Authorization: `Bearer ${token}`, Accept: 'application/json' });

export async function listIssues({ host = 'https://sonarcloud.io', token, projectKey, limit = 20, types = 'CODE_SMELL,BUG', fetchImpl = fetch } = {}) {
  if (!available({ token, projectKey })) return { ok: false, skipped: true, error: 'sonar not configured', issues: [] };
  const params = new URLSearchParams({ componentKeys: projectKey, statuses: 'OPEN', types, ps: String(limit) });
  try {
    const response = await fetchImpl(`${host}/api/issues/search?${params}`, { headers: auth(token) });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}`, issues: [] };
    const body = await response.json();
    const issues = (body.issues ?? []).map((issue) => ({
      key: issue.key, rule: issue.rule, message: issue.message, component: issue.component,
      line: issue.line ?? null, severity: issue.severity, type: issue.type, effort: issue.effort ?? null
    }));
    return { ok: true, total: body.total ?? issues.length, issues };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error), issues: [] };
  }
}

export async function qualityGate({ host = 'https://sonarcloud.io', token, projectKey, fetchImpl = fetch } = {}) {
  if (!available({ token, projectKey })) return { ok: false, skipped: true, error: 'sonar not configured' };
  try {
    const response = await fetchImpl(`${host}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`, { headers: auth(token) });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    const body = await response.json();
    const status = body.projectStatus ?? {};
    return {
      ok: true, status: status.status,
      conditions: (status.conditions ?? []).map((c) => ({ metric: c.metricKey, status: c.status, actual: c.actualValue ?? null, threshold: c.errorThreshold ?? null }))
    };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  }
}
