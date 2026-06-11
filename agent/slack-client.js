const axios = require('axios');

function getConfig() {
  return {
    webhookUrl: process.env.SLACK_WEBHOOK_URL,
    channel: process.env.SLACK_CHANNEL || '#alerts',
    username: process.env.SLACK_USERNAME || 'LogPilot'
  };
}

async function sendMessage(options) {
  const config = getConfig();
  if (!config.webhookUrl) {
    console.warn('Slack not configured — skipping Slack notification');
    return null;
  }

  const payload = {
    channel: config.channel,
    username: config.username,
    icon_emoji: ':mag:',
    ...options
  };

  try {
    const response = await axios.post(config.webhookUrl, payload, {
      headers: { 'Content-Type': 'application/json' }
    });
    console.log('Slack notification sent');
    return { status: 'sent', ts: response.data || null };
  } catch (error) {
    console.error('Slack notification failed:', error.response?.data || error.message);
    return null;
  }
}

async function sendIncidentAlert(analysis, incidentId, ticket) {
  const sevColors = {
    critical: '#DC2626',
    high: '#D97706',
    medium: '#2563EB',
    low: '#059669'
  };
  const color = sevColors[analysis.severity] || '#6B7280';
  const emoji = analysis.severity === 'critical' ? ':rotating_light:' : analysis.severity === 'high' ? ':warning:' : ':heavy_exclamation_mark:';

  const fields = [];
  if (analysis.affected_services?.length) {
    fields.push({ title: 'Services', value: analysis.affected_services.join(', '), short: true });
  }
  if (analysis.affected_regions?.length) {
    fields.push({ title: 'Regions', value: analysis.affected_regions.join(', '), short: true });
  }
  if (analysis.likely_cause) {
    fields.push({ title: 'Likely Cause', value: analysis.likely_cause, short: false });
  }
  if (analysis.impact_level) {
    fields.push({ title: 'Impact', value: analysis.impact_level, short: false });
  }

  return sendMessage({
    attachments: [{
      color,
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: `${emoji} Incident ${incidentId} — ${analysis.severity.toUpperCase()}`, emoji: true }
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: analysis.summary }
        },
        ...(fields.length ? [{
          type: 'section',
          fields: fields.map(f => ({
            type: 'mrkdwn',
            text: `*${f.title}:*\n${f.value}`
          }))
        }] : []),
        ...(ticket ? [{
          type: 'actions',
          elements: [{
            type: 'button',
            text: { type: 'plain_text', text: 'View Ticket', emoji: true },
            url: ticket.ticket_url,
            style: 'primary'
          }]
        }] : []),
        {
          type: 'context',
          elements: [{ type: 'mrkdwn', text: `🆔 ${incidentId} | LogPilot AI Agent` }]
        }
      ]
    }]
  });
}

async function sendDigest(summary, incidents24h, aiDigest) {
  const statusEmoji = summary.status === 'healthy' ? ':large_green_circle:' : summary.status === 'degraded' ? ':large_yellow_circle:' : ':red_circle:';

  const incidentText = incidents24h.slice(0, 5).map(i =>
    `• *${i.severity.toUpperCase()}* — ${(i.summary || '').substring(0, 100)}... ${i.ticket?.ticket_url ? `<${i.ticket.ticket_url}|Ticket #${i.ticket.ticket_id}>` : ''}`
  ).join('\n') || 'No incidents in the last 24 hours :tada:';

  return sendMessage({
    attachments: [{
      color: summary.status === 'healthy' ? '#059669' : summary.status === 'degraded' ? '#D97706' : '#DC2626',
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: ':mag: LogPilot Daily Digest', emoji: true }
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `${statusEmoji} *Health Score: ${summary.health_score}/100 — ${summary.status.toUpperCase()}*` }
        },
        {
          type: 'section',
          fields: [
            { type: 'mrkdwn', text: `*Errors (24h)*\n${summary.total_errors_24h}` },
            { type: 'mrkdwn', text: `*Incidents*\n${summary.total_incidents}` },
            { type: 'mrkdwn', text: `*Tickets Created*\n${summary.tickets_created}` },
            { type: 'mrkdwn', text: `*Avg Errors/Cycle*\n${summary.avg_errors_per_cycle}` }
          ]
        },
        ...(aiDigest ? [{
          type: 'section',
          text: { type: 'mrkdwn', text: `*AI Summary*\n${aiDigest.substring(0, 500)}` }
        }] : []),
        ...(incidentText ? [{
          type: 'section',
          text: { type: 'mrkdwn', text: `*Recent Incidents*\n${incidentText}` }
        }] : []),
        {
          type: 'context',
          elements: [{ type: 'mrkdwn', text: `📅 ${summary.date} | LogPilot AI Agent` }]
        }
      ]
    }]
  });
}

module.exports = { sendMessage, sendIncidentAlert, sendDigest };
