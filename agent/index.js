require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const elastic = require('./elastic-client');
const llm = require('./llm-client');
const gitlab = require('./gitlab-client');
const slack = require('./slack-client');
const remediation = require('./remediation');
const severity = require('./severity');
const store = require('./store');

const LOOKBACK = parseInt(process.env.LOOKBACK_MINUTES) || 5;
const SEVERITY_THRESHOLD = process.env.SEVERITY_THRESHOLD || 'medium';
const IS_DEMO = process.argv.includes('--demo');
const IS_DRY_RUN = process.argv.includes('--dry-run');

const severityLevels = { critical: 4, high: 3, medium: 2, low: 1, none: 0 };

function loadDryRunErrors() {
  const dataDir = path.join(__dirname, '..', 'data');
  if (!fs.existsSync(dataDir)) return null;

  const files = fs.readdirSync(dataDir).filter(f => f.endsWith('.json') && !['incidents.json', 'metrics.json'].includes(f));
  if (!files.length) return null;

  const latest = files.map(f => ({ name: f, time: fs.statSync(path.join(dataDir, f)).mtimeMs })).sort((a, b) => b.time - a.time)[0].name;
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, latest), 'utf-8'));
  const lines = Array.isArray(raw) ? raw : [raw];

  const byService = {};
  const byRegion = {};
  const byLevel = {};
  const errorTypes = {};

  for (const line of lines) {
    const svc = line['service.name'] || 'unknown';
    const reg = line['geo.region'] || 'unknown';
    const lvl = line['log.level'] || 'ERROR';
    const errType = line['error.type'] || 'UnknownError';

    byService[svc] = (byService[svc] || 0) + 1;
    byRegion[reg] = (byRegion[reg] || 0) + 1;
    byLevel[lvl] = (byLevel[lvl] || 0) + 1;
    errorTypes[errType] = (errorTypes[errType] || 0) + 1;
  }

  return {
    total_errors: lines.length,
    services_affected: Object.keys(byService).length,
    by_service: Object.entries(byService).map(([k, v]) => ({ key: k, doc_count: v })),
    by_region: Object.entries(byRegion).map(([k, v]) => ({ key: k, doc_count: v })),
    by_level: Object.entries(byLevel).map(([k, v]) => ({ key: k, doc_count: v })),
    error_types: Object.entries(errorTypes).map(([k, v]) => ({ key: k, doc_count: v })),
    timeline: [{ key_as_string: new Date().toISOString(), doc_count: lines.length }]
  };
}

async function runAgent() {
  console.log(`\n🔍 LogPilot Agent — Cycle started at ${new Date().toISOString()}`);
  console.log(`   Lookback: ${LOOKBACK}m | Threshold: ${SEVERITY_THRESHOLD}`);
  if (IS_DRY_RUN) console.log('   Mode: DRY RUN (loading local incident files)\n');
  else console.log('');

  try {
    let errors;

    if (IS_DRY_RUN) {
      errors = loadDryRunErrors();
      if (!errors) {
        console.log('⚠️  No incident files found in data/. Generate some first:');
        console.log('   node log-generator.js incident payment-service 47 in-mumbai 60');
        store.updateMetrics({ error_count: 0, severity: 'none', services_affected: 0, action: 'none' });
        return { status: 'ok', action: 'none', message: 'No incident data files found' };
      }
      console.log(`📂 Loaded ${errors.total_errors} errors from local incident files`);
    } else {
      errors = await elastic.queryErrors({ minutes: IS_DEMO ? 1440 : LOOKBACK });
      console.log(`📊 Found ${errors.total_errors} errors across ${errors.services_affected} services`);
    }

    if (errors.total_errors === 0) {
      console.log('✅ No errors detected. Nothing to do.');
      store.updateMetrics({ error_count: 0, severity: 'none', services_affected: 0, action: 'none' });
      return { status: 'ok', action: 'none', message: 'No errors detected' };
    }

    const sev = severity.classifySeverity(
      errors.total_errors,
      errors.services_affected,
      errors.by_service?.some(b => b.key?.includes('payment') || b.key?.includes('auth')),
      errors.by_region?.length || 0
    );
    console.log(`🏷️  Rule-based severity: ${sev}`);

    if (severityLevels[sev] < severityLevels[SEVERITY_THRESHOLD]) {
      console.log(`ℹ️  Severity (${sev}) below threshold (${SEVERITY_THRESHOLD}). Logging only.`);
      store.updateMetrics({ error_count: errors.total_errors, severity: sev, services_affected: errors.services_affected, action: 'logged' });
      return { status: 'ok', action: 'logged', severity: sev };
    }

    if (IS_DRY_RUN) {
      const analysis = {
        summary: `Detected ${errors.total_errors} errors on ${errors.by_service?.[0]?.key || 'unknown service'} in the last hour, primarily affecting ${errors.by_region?.[0]?.key || 'unknown region'}. Root cause appears to be ${errors.error_types?.[0]?.key || 'a system failure'} - ${errors.error_types?.[1]?.key || 'contributing factor'} also detected.`,
        severity: sev,
        likely_cause: errors.error_types?.[0]?.key || 'System failure under investigation',
        affected_services: errors.by_service?.map(b => b.key) || [],
        affected_regions: errors.by_region?.map(b => b.key) || [],
        impact_level: sev === 'critical' ? 'Service is down or severely degraded' : sev === 'high' ? 'Major feature impact' : 'Minor user impact'
      };
      console.log(`\n📝 Plain English Summary (dry-run):`);
      console.log(`   ${analysis.summary}\n`);

      const ticket = await gitlab.createIncident(analysis);

      const incident = store.addIncident({
        severity: analysis.severity,
        summary: analysis.summary,
        likely_cause: analysis.likely_cause,
        services: analysis.affected_services,
        regions: analysis.affected_regions,
        error_count: errors.total_errors,
        ticket
      });

      store.updateMetrics({
        error_count: errors.total_errors,
        severity: analysis.severity,
        services_affected: errors.services_affected,
        action: ticket ? 'ticket_created' : 'incident_logged',
        ticket_url: ticket?.ticket_url
      });

      await slack.sendIncidentAlert(analysis, incident.id, ticket);
      await remediation.remediate(analysis, errors);

      console.log(`\n✅ Cycle complete. Incident: ${incident.id}${ticket ? ` | Ticket: ${ticket.ticket_url}` : ''}`);
      return { status: 'incident_created', incident: incident.id, ticket, summary: analysis.summary };
    }

    console.log('🤖 Asking Gemini for plain-English analysis...');
    let analysis;
    try {
      analysis = await llm.generatePlainEnglish({
        total_errors: errors.total_errors,
        services_affected: errors.services_affected,
        by_service: errors.by_service,
        by_region: errors.by_region,
        error_types: errors.error_types,
        timeline: errors.timeline
      });
    } catch (llmError) {
      console.warn(`⚠️  Gemini failed (${llmError.message}), using rule-based summary`);
      analysis = {
        summary: `Detected ${errors.total_errors} errors across ${errors.by_service?.map(b => b.key).join(', ') || 'multiple services'}, primarily affecting ${errors.by_region?.map(b => b.key).join(', ') || 'multiple regions'}. Top errors: ${errors.error_types?.slice(0, 3).map(b => `${b.key} (${b.doc_count})`).join(', ')}.`,
        severity: sev,
        likely_cause: errors.error_types?.[0]?.key || 'Under investigation',
        affected_services: errors.by_service?.map(b => b.key) || [],
        affected_regions: errors.by_region?.map(b => b.key) || [],
        impact_level: sev === 'critical' ? 'Service is down or severely degraded' : sev === 'high' ? 'Major feature impact' : 'Minor user impact'
      };
    }
    console.log(`\n📝 Plain English Summary:`);
    console.log(`   ${analysis.summary}\n`);

    console.log(`🚨 Creating GitLab incident ticket...`);
    const ticket = await gitlab.createIncident(analysis);

    const incident = store.addIncident({
      severity: analysis.severity,
      summary: analysis.summary,
      likely_cause: analysis.likely_cause,
      services: analysis.affected_services,
      regions: analysis.affected_regions,
      error_count: errors.total_errors,
      ticket
    });

    store.updateMetrics({
      error_count: errors.total_errors,
      severity: analysis.severity,
      services_affected: errors.services_affected,
      action: ticket ? 'ticket_created' : 'incident_logged',
      ticket_url: ticket?.ticket_url
    });

    await slack.sendIncidentAlert(analysis, incident.id, ticket);
    await remediation.remediate(analysis, errors);

    console.log(`\n✅ Cycle complete. Incident: ${incident.id}${ticket ? ` | Ticket: ${ticket.ticket_url}` : ''}`);
    return { status: 'incident_created', incident: incident.id, ticket, summary: analysis.summary };

  } catch (error) {
    console.error(`\n❌ Agent cycle failed:`, error.message);
    if (IS_DEMO) throw error;
    return { status: 'error', error: error.message };
  }
}

if (require.main === module) {
  runAgent().then(result => {
    console.log('\n--- Result ---');
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  }).catch(err => {
    console.error('Fatal:', err);
    process.exit(1);
  });
}

module.exports = { runAgent };
