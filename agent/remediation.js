const { execSync } = require('child_process');

function isDryRun() {
  return process.argv.includes('--dry-run');
}

function isEnabled() {
  return process.env.REMEDIATION_ENABLED === 'true';
}

function getConfig() {
  return {
    enabled: isEnabled(),
    restartThreshold: process.env.REMEDIATE_ON || 'critical',
    maxActions: parseInt(process.env.REMEDIATE_MAX_ACTIONS) || 3,
    k8sNamespace: process.env.K8S_NAMESPACE || 'default',
    gcpProject: process.env.GCP_PROJECT,
    gcpRegion: process.env.GCP_REGION || 'us-central1'
  };
}

const severityLevels = { critical: 4, high: 3, medium: 2, low: 1, none: 0 };

function shouldRemediate(severity) {
  const config = getConfig();
  if (!config.enabled) return false;
  return severityLevels[severity] >= severityLevels[config.restartThreshold];
}

async function remediate(analysis, errors) {
  const config = getConfig();
  if (!config.enabled) {
    console.log('ℹ️  Auto-remediation disabled (set REMEDIATION_ENABLED=true to enable)');
    return { status: 'disabled', actions: [] };
  }

  if (!shouldRemediate(analysis.severity)) {
    console.log(`ℹ️  Severity "${analysis.severity}" below remediation threshold "${config.restartThreshold}"`);
    return { status: 'below_threshold', actions: [] };
  }

  const actions = [];
  const services = analysis.affected_services || [];
  const targetServices = services.slice(0, config.maxActions);

  for (const service of targetServices) {
    if (actions.length >= config.maxActions) break;

    const restartAction = await restartService(service);
    if (restartAction) actions.push(restartAction);

    const scaleAction = await scaleService(service, 3);
    if (scaleAction) actions.push(scaleAction);

    const queueAction = await clearQueue(service);
    if (queueAction) actions.push(queueAction);
  }

  if (actions.length === 0) {
    console.log('ℹ️  No remediation actions taken');
    return { status: 'no_actions', actions: [] };
  }

  console.log(`✅ Remediation completed: ${actions.length} action(s) taken`);
  return { status: 'completed', actions };
}

async function restartService(serviceName) {
  if (isDryRun()) {
    console.log(`  [DRY-RUN] Would restart service: ${serviceName}`);
    return { type: 'restart', service: serviceName, dryRun: true };
  }

  const config = getConfig();

  try {
    if (process.env.K8S_ENABLED === 'true') {
      execSync(`kubectl rollout restart deployment/${serviceName} -n ${config.k8sNamespace}`, { timeout: 30000 });
      console.log(`  Restarted K8s deployment: ${serviceName}`);
      return { type: 'restart', service: serviceName, method: 'k8s' };
    }

    if (config.gcpProject && process.env.GCLOUD_SERVICE_KEY) {
      execSync(`gcloud run services update ${serviceName} --region=${config.gcpRegion} --project=${config.gcpProject} --no-traffic`, { timeout: 30000 });
      execSync(`gcloud run services update-traffic ${serviceName} --region=${config.gcpRegion} --project=${config.gcpProject} --to-latest`, { timeout: 30000 });
      console.log(`  Restarted Cloud Run service: ${serviceName}`);
      return { type: 'restart', service: serviceName, method: 'cloud-run' };
    }

    console.log(`  [SIMULATED] Restarted service: ${serviceName}`);
    return { type: 'restart', service: serviceName, method: 'simulated' };
  } catch (error) {
    console.error(`  Failed to restart ${serviceName}: ${error.message}`);
    return { type: 'restart', service: serviceName, status: 'failed', error: error.message };
  }
}

async function scaleService(serviceName, replicas = 3) {
  if (isDryRun()) {
    console.log(`  [DRY-RUN] Would scale ${serviceName} to ${replicas} replicas`);
    return { type: 'scale', service: serviceName, replicas, dryRun: true };
  }

  try {
    if (process.env.K8S_ENABLED === 'true') {
      const config = getConfig();
      execSync(`kubectl scale deployment/${serviceName} --replicas=${replicas} -n ${config.k8sNamespace}`, { timeout: 30000 });
      console.log(`  Scaled ${serviceName} to ${replicas} replicas`);
      return { type: 'scale', service: serviceName, replicas, method: 'k8s' };
    }

    console.log(`  [SIMULATED] Scaled ${serviceName} to ${replicas} replicas`);
    return { type: 'scale', service: serviceName, replicas, method: 'simulated' };
  } catch (error) {
    console.error(`  Failed to scale ${serviceName}: ${error.message}`);
    return { type: 'scale', service: serviceName, status: 'failed', error: error.message };
  }
}

async function clearQueue(serviceName) {
  const queueName = serviceName.replace(/-service$/, '') + '-queue';

  if (isDryRun()) {
    console.log(`  [DRY-RUN] Would clear queue: ${queueName}`);
    return { type: 'clear_queue', queue: queueName, dryRun: true };
  }

  try {
    if (process.env.GCP_PROJECT) {
      const config = getConfig();
      execSync(`gcloud pubsub subscriptions seek ${queueName}-sub --time-to-live=0 --project=${config.gcpProject}`, { timeout: 15000 });
      console.log(`  Cleared Pub/Sub queue: ${queueName}`);
      return { type: 'clear_queue', queue: queueName, method: 'pubsub' };
    }

    console.log(`  [SIMULATED] Cleared queue: ${queueName}`);
    return { type: 'clear_queue', queue: queueName, method: 'simulated' };
  } catch (error) {
    console.error(`  Failed to clear queue ${queueName}: ${error.message}`);
    return { type: 'clear_queue', queue: queueName, status: 'failed', error: error.message };
  }
}

module.exports = { remediate, restartService, scaleService, clearQueue, isEnabled, shouldRemediate };
