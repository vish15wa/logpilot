require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const store = require('./store');
const llm = require('./llm-client');
const slack = require('./slack-client');

async function generateDigest() {
  console.log('📬 Generating daily digest...');

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const metrics24h = store.getMetrics(since);
  const incidents24h = store.getIncidents({ since });

  const score = store.healthScore(metrics24h);
  const totalErrors = metrics24h.reduce((s, m) => s + (m.error_count || 0), 0);
  const totalIncidents = incidents24h.length;
  const ticketsCreated = incidents24h.filter(i => i.ticket?.ticket_url).length;

  const summary = {
    date: new Date().toISOString().split('T')[0],
    health_score: score,
    total_errors_24h: totalErrors,
    total_incidents: totalIncidents,
    tickets_created: ticketsCreated,
    avg_errors_per_cycle: metrics24h.length ? Math.round(totalErrors / metrics24h.length) : 0,
    status: score >= 80 ? 'healthy' : score >= 50 ? 'degraded' : 'critical'
  };

  let aiDigest = 'AI digest unavailable';
  try {
    aiDigest = await llm.generateDigest(metrics24h, incidents24h);
  } catch (e) {
    console.error('AI digest generation failed:', e.message);
  }

  const html = buildDigestHTML(summary, incidents24h, aiDigest);
  console.log(`\n📊 Health Score: ${summary.health_score}/100 (${summary.status})`);

  sendDigest({ html, text: aiDigest, summary });
  await slack.sendDigest(summary, incidents24h, aiDigest);
  store.updateMetrics({ action: 'digest_sent', health_score: score, total_errors_24h: totalErrors, incidents: totalIncidents });

  return { summary, digest_preview: aiDigest.substring(0, 200) };
}

function buildDigestHTML(summary, incidents, aiDigest) {
  const statusColor = summary.status === 'healthy' ? '#059669' : summary.status === 'degraded' ? '#D97706' : '#DC2626';
  const incidentRows = incidents.slice(0, 5).map(i => `
    <tr>
      <td style="padding:10px;border-bottom:1px solid #E5E7EB;color:#1F2937">${new Date(i.created_at).toLocaleTimeString()}</td>
      <td style="padding:10px;border-bottom:1px solid #E5E7EB"><span style="background:${i.severity === 'critical' ? '#FEE2E2' : i.severity === 'high' ? '#FEF3C7' : '#DBEAFE'};padding:2px 8px;border-radius:4px;font-size:12px;font-weight:600">${i.severity}</span></td>
      <td style="padding:10px;border-bottom:1px solid #E5E7EB;color:#1F2937;font-size:13px">${i.summary?.substring(0, 80)}...</td>
      <td style="padding:10px;border-bottom:1px solid #E5E7EB">${i.ticket?.ticket_url ? `<a href="${i.ticket.ticket_url}" style="color:#2563EB;text-decoration:none">#${i.ticket.ticket_id}</a>` : '—'}</td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#F3F4F6;margin:0;padding:20px">
<div style="max-width:640px;margin:0 auto;background:#FFFFFF;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1)">
  <div style="background:#0F172A;padding:30px;text-align:center">
    <h1 style="color:#FFFFFF;margin:0;font-size:24px">🔍 LogPilot Daily Digest</h1>
    <p style="color:#93C5FD;margin:8px 0 0;font-size:14px">${summary.date}</p>
  </div>
  <div style="padding:24px">
    <div style="display:flex;gap:12px;margin-bottom:24px">
      <div style="flex:1;background:#F0FDF4;border-radius:8px;padding:16px;text-align:center">
        <div style="font-size:14px;color:#6B7280;margin-bottom:4px">Health Score</div>
        <div style="font-size:32px;font-weight:700;color:${statusColor}">${summary.health_score}</div>
      </div>
      <div style="flex:1;background:#FEF2F2;border-radius:8px;padding:16px;text-align:center">
        <div style="font-size:14px;color:#6B7280;margin-bottom:4px">Errors (24h)</div>
        <div style="font-size:32px;font-weight:700;color:#DC2626">${summary.total_errors_24h}</div>
      </div>
      <div style="flex:1;background:#EFF6FF;border-radius:8px;padding:16px;text-align:center">
        <div style="font-size:14px;color:#6B7280;margin-bottom:4px">Incidents</div>
        <div style="font-size:32px;font-weight:700;color:#2563EB">${summary.total_incidents}</div>
      </div>
    </div>

    <div style="background:#F9FAFB;border-radius:8px;padding:16px;margin-bottom:20px">
      <h3 style="margin:0 0 8px;font-size:14px;color:#374151">🤖 AI Summary</h3>
      <p style="font-size:13px;color:#4B5563;line-height:1.6;margin:0">${aiDigest.replace(/\n/g, '<br>')}</p>
    </div>

    ${incidents24h.length ? `
    <h3 style="font-size:14px;color:#374151;margin:0 0 12px">Recent Incidents</h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr style="background:#F9FAFB">
        <th style="padding:10px;text-align:left;color:#6B7280;font-weight:600;border-bottom:1px solid #E5E7EB">Time</th>
        <th style="padding:10px;text-align:left;color:#6B7280;font-weight:600;border-bottom:1px solid #E5E7EB">Severity</th>
        <th style="padding:10px;text-align:left;color:#6B7280;font-weight:600;border-bottom:1px solid #E5E7EB">Summary</th>
        <th style="padding:10px;text-align:left;color:#6B7280;font-weight:600;border-bottom:1px solid #E5E7EB">Ticket</th>
      </tr></thead>
      <tbody>${incidentRows}</tbody>
    </table>` : `<p style="color:#6B7280;font-size:13px;text-align:center;padding:20px">No incidents in the last 24 hours 🎉</p>`}

    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #E5E7EB;text-align:center;font-size:12px;color:#9CA3AF">
      Generated by LogPilot — Google Cloud Agent Hackathon 2026
    </div>
  </div>
</div></body></html>`;
}

async function sendDigest({ html, text, summary }) {
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const digestTo = process.env.DIGEST_TO;

  if (!smtpUser || !smtpPass || !digestTo) {
    console.log('📧 Email not configured. Digest output printed above.');
    const fs = require('fs');
    const path = require('path');
    const digestFile = path.join(__dirname, '..', 'data', `digest-${summary.date}.html`);
    if (!fs.existsSync(path.dirname(digestFile))) {
      fs.mkdirSync(path.dirname(digestFile), { recursive: true });
    }
    fs.writeFileSync(digestFile, html);
    console.log(`💾 Digest saved to ${digestFile}`);
    return;
  }

  try {
    const nodemailer = require('nodemailer');
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.SMTP_PORT) || 587,
      secure: false,
      auth: { user: smtpUser, pass: smtpPass }
    });

    const info = await transporter.sendMail({
      from: `"LogPilot" <${smtpUser}>`,
      to: digestTo,
      subject: `🔍 LogPilot Digest — ${summary.date} (Health: ${summary.health_score}/100)`,
      html,
      text
    });

    console.log(`📧 Digest emailed: ${info.messageId}`);
  } catch (error) {
    console.error('Email send failed:', error.message);
  }
}

if (require.main === module) {
  generateDigest().then(r => {
    console.log('\n--- Digest Result ---');
    console.log(JSON.stringify(r, null, 2));
    process.exit(0);
  }).catch(err => {
    console.error('Fatal:', err);
    process.exit(1);
  });
}

module.exports = { generateDigest };
