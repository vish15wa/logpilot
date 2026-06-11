const axios = require('axios');

function getConfig() {
  return {
    baseURL: process.env.GITLAB_URL || 'https://gitlab.com',
    projectId: process.env.GITLAB_PROJECT_ID,
    token: process.env.GITLAB_ACCESS_TOKEN
  };
}

async function createIncident(analysis) {
  const config = getConfig();
  if (!config.projectId || !config.token) {
    console.warn('GitLab not configured — skipping ticket creation');
    return null;
  }

  const now = new Date().toISOString();
  const title = `[${analysis.severity.toUpperCase()}] ${analysis.summary.split('.')[0].substring(0, 80)}`;

  const description = `## Incident Summary

${analysis.summary}

---

### Details

| Field | Value |
|-------|-------|
| **Severity** | ${analysis.severity.toUpperCase()} |
| **Time** | ${now} |
| **Affected Services** | ${analysis.affected_services?.join(', ') || 'Unknown'} |
| **Affected Regions** | ${analysis.affected_regions?.join(', ') || 'Unknown'} |

### Likely Root Cause
${analysis.likely_cause || 'Under investigation'}

### Impact
${analysis.impact_level || 'Impact assessment pending'}

### Suggested Next Steps
- [ ] Investigate ${analysis.affected_services?.[0] || 'affected service'} logs
- [ ] Check recent deployments
- [ ] Verify dependent service health
- [ ] Notify stakeholders if not already done

---

*Automatically created by LogPilot AI Agent*
`;

  try {
    const response = await axios.post(
      `${config.baseURL}/api/v4/projects/${encodeURIComponent(config.projectId)}/issues`,
      {
        title: title.substring(0, 200),
        description,
        labels: `incident,${analysis.severity}-severity${analysis.affected_services?.length ? ',' + analysis.affected_services.map(s => s.replace(/\s+/g, '-')).join(',') : ''}`,
        created_at: now
      },
      {
        headers: {
          'PRIVATE-TOKEN': config.token,
          'Content-Type': 'application/json'
        }
      }
    );

    console.log(`GitLab issue created: ${response.data.web_url}`);
    return {
      ticket_id: response.data.iid,
      ticket_url: response.data.web_url,
      ticket_title: response.data.title
    };
  } catch (error) {
    console.error('GitLab issue creation failed:', error.response?.data || error.message);
    return null;
  }
}

async function getOnCallEngineer() {
  return process.env.ON_CALL_ENGINEER || null;
}

module.exports = { createIncident, getOnCallEngineer };
