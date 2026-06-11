const fs = require('fs');
const path = require('path');

const SERVICES = ['payment-service', 'auth-service', 'api-gateway', 'user-service', 'notification-service', 'order-service'];
const REGIONS = ['in-mumbai', 'in-delhi', 'us-east', 'eu-west', 'ap-singapore'];
const LOG_LEVELS = ['INFO', 'WARN', 'ERROR', 'CRITICAL'];

const ERROR_MESSAGES = {
  'payment-service': [
    'Database connection pool exhausted — timeout after 30s',
    'Payment gateway timeout: upstream service did not respond',
    'Transaction rollback due to optimistic lock failure',
    'Insufficient funds: account balance check failed',
    'Duplicate transaction detected: idempotency key reused',
    'Credit card declined by processor: do_not_honor',
    'Refund processing failed: order already refunded',
    'Currency conversion rate expired for INR-USD pair'
  ],
  'auth-service': [
    'Token validation failed: JWT signature mismatch',
    'Rate limit exceeded for user: too many login attempts',
    'OAuth provider returned invalid grant',
    'Session expired but refresh token also invalid',
    'MFA verification timeout: user did not complete in 5 minutes',
    'Password reset token already used or expired',
    'LDAP connection failed: directory server unreachable'
  ],
  'api-gateway': [
    'Upstream service timeout: 504 from payment-service',
    'Circuit breaker opened for order-service after 15 failures',
    'Request body too large: exceeded 10MB limit',
    'SSL handshake failed: certificate expired',
    'Rate limiter threshold exceeded for IP 103.xxx.xxx.xx',
    'DNS resolution failed for internal service endpoint',
    'WebSocket connection dropped: unexpected frame received'
  ],
  'user-service': [
    'Database query timeout: unoptimized join on users table',
    'Profile image upload failed: S3 bucket access denied',
    'Elasticsearch indexing failed: cluster yellow status',
    'Cache invalidation race condition detected',
    'Batch job failed: NullPointerException in UserAggregator',
    'Kafka produce failed: topic partition leader unavailable'
  ],
  'notification-service': [
    'SMTP relay rejected connection: too many concurrent sends',
    'Push notification FCM token expired for device',
    'SMS gateway returned error: insufficient credits',
    'Email template rendering failed: undefined variable'
  ],
  'order-service': [
    'Inventory lock timeout: product ID 48392 contended',
    'Order state machine transition invalid: PAID -> REFUNDING not allowed',
    'Shipping label generation failed: address validation error',
    'Fraud check service returned HTTP 503',
    'Invoice PDF generation timed out after 15 seconds'
  ]
};

const HEALTHY_MESSAGES = {
  'payment-service': ['Payment processed successfully', 'Refund completed for order', 'Payment method updated'],
  'auth-service': ['User authenticated successfully', 'Token refreshed for session', 'MFA challenge completed'],
  'api-gateway': ['Request routed to service', 'Response cached for endpoint', 'WebSocket connection established'],
  'user-service': ['User profile updated', 'Account created for new user', 'Password changed successfully'],
  'notification-service': ['Email sent to user', 'Push notification delivered', 'SMS queued for delivery'],
  'order-service': ['Order created successfully', 'Order status updated to SHIPPED', 'Order cancellation processed']
};

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function generateTimestamp(base) {
  const d = new Date(base.getTime() + randInt(-5000, 5000));
  return d.toISOString();
}

function generateLog(baseTime, injectError = false) {
  const service = pick(SERVICES);
  const region = pick(REGIONS);

  if (injectError) {
    const level = pick(['ERROR', 'CRITICAL']);
    const message = pick(ERROR_MESSAGES[service]);
    const traceId = `trace-${randInt(100000, 999999)}-${randInt(1000, 9999)}`;

    return {
      '@timestamp': generateTimestamp(baseTime),
      'log.level': level,
      'service.name': service,
      'geo.region': region,
      'message': message,
      'error.type': message.split(':')[0].trim(),
      'trace.id': traceId,
      'severity': level === 'CRITICAL' ? 'high' : 'medium',
      'host.hostname': `pod-${service}-${randInt(1, 6)}`,
      'process.thread': `thread-${randInt(1, 20)}`
    };
  }

  return {
    '@timestamp': generateTimestamp(baseTime),
    'log.level': pick(['INFO', 'INFO', 'INFO', 'WARN']),
    'service.name': service,
    'geo.region': region,
    'message': pick(HEALTHY_MESSAGES[service]),
    'trace.id': `trace-${randInt(100000, 999999)}-${randInt(1000, 9999)}`,
    'host.hostname': `pod-${service}-${randInt(1, 6)}`,
    'process.thread': `thread-${randInt(1, 20)}`
  };
}

function generateBatch({ totalLines = 1000, errorRate = 0.12, burstInterval = null, outputFile }) {
  const now = new Date();
  const lines = [];

  for (let i = 0; i < totalLines; i++) {
    let isError = Math.random() < errorRate;

    if (burstInterval) {
      const [start, end] = burstInterval;
      const minuteOfHour = now.getMinutes();
      if (minuteOfHour >= start && minuteOfHour < end) {
        isError = Math.random() < 0.6;
      }
    }

    lines.push(generateLog(now, isError));
  }

  lines.sort((a, b) => new Date(a['@timestamp']) - new Date(b['@timestamp']));

  const output = outputFile || path.join(__dirname, 'data', `demo-logs-${Date.now()}.json`);

  if (!fs.existsSync(path.dirname(output))) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
  }

  fs.writeFileSync(output, JSON.stringify(lines, null, 2));
  console.log(`✅ Generated ${lines.length} log lines`);
  console.log(`   Errors: ${lines.filter(l => l['log.level'] === 'ERROR' || l['log.level'] === 'CRITICAL').length} (${(lines.filter(l => l['log.level'] === 'ERROR' || l['log.level'] === 'CRITICAL').length / lines.length * 100).toFixed(1)}%)`);
  console.log(`   Warnings: ${lines.filter(l => l['log.level'] === 'WARN').length}`);
  console.log(`   Info: ${lines.filter(l => l['log.level'] === 'INFO').length}`);
  console.log(`   File: ${output}`);
  console.log(`   Burst: ${burstInterval ? `minute ${burstInterval[0]}-${burstInterval[1]} (high error rate)` : 'uniform'}`);

  return { file: output, lineCount: lines.length, stats: { errorCount: lines.filter(l => l['log.level'] === 'ERROR' || l['log.level'] === 'CRITICAL').length } };
}

function simulateCascade({ primaryService, errorCount, region, minutes }) {
  const now = new Date();
  const lines = [];
  const dependentServices = {
    'payment-service': ['order-service', 'notification-service'],
    'auth-service': ['api-gateway', 'user-service'],
    'api-gateway': ['payment-service', 'order-service', 'user-service'],
    'order-service': ['payment-service', 'notification-service'],
  };
  const deps = dependentServices[primaryService] || [];

  for (let i = 0; i < errorCount; i++) {
    const ts = new Date(now.getTime() - (minutes * 60 * 1000) + randInt(0, minutes * 60 * 1000));
    const msg = pick(ERROR_MESSAGES[primaryService]);
    lines.push({
      '@timestamp': ts.toISOString(),
      'log.level': 'CRITICAL',
      'service.name': primaryService,
      'geo.region': region,
      'message': `[CASCADE] ${msg}`,
      'error.type': `CascadeFailure:${msg.split(':')[0].trim()}`,
      'trace.id': `trace-${randInt(100000, 999999)}-${randInt(1000, 9999)}`,
      'host.hostname': `pod-${primaryService}-${randInt(1, 6)}`,
      'process.thread': `thread-${randInt(1, 20)}`
    });
  }

  for (const dep of deps) {
    const depCount = Math.floor(errorCount * 0.6);
    for (let i = 0; i < depCount; i++) {
      const ts = new Date(now.getTime() - (minutes * 60 * 1000) + randInt(0, minutes * 60 * 1000) + 120000);
      const msg = pick(ERROR_MESSAGES[dep]);
      lines.push({
        '@timestamp': ts.toISOString(),
        'log.level': i % 3 === 0 ? 'CRITICAL' : 'ERROR',
        'service.name': dep,
        'geo.region': region,
        'message': `[CASCADE from ${primaryService}] ${msg}`,
        'error.type': `DownstreamFailure:${msg.split(':')[0].trim()}`,
        'trace.id': `trace-${randInt(100000, 999999)}-${randInt(1000, 9999)}`,
        'host.hostname': `pod-${dep}-${randInt(1, 6)}`,
        'process.thread': `thread-${randInt(1, 20)}`
      });
    }
  }

  lines.sort((a, b) => new Date(a['@timestamp']) - new Date(b['@timestamp']));

  const output = path.join(__dirname, 'data', `cascade-${primaryService}-${Date.now()}.json`);
  if (!fs.existsSync(path.dirname(output))) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
  }
  fs.writeFileSync(output, JSON.stringify(lines, null, 2));

  const totalLines = lines.length;
  const criticalCount = lines.filter(l => l['log.level'] === 'CRITICAL').length;
  console.log(`💥 Cascade failure: ${primaryService} → ${deps.join(', ') || '(no dependents)'}`);
  console.log(`   ${totalLines} total errors (${criticalCount} critical) in ${minutes} min — ${region}`);
  console.log(`   File: ${output}`);
  return { file: output, totalLines, service: primaryService, dependencies: deps };
}

function simulateIncident({ service, errorCount, region, minutes }) {
  const now = new Date();
  const lines = [];
  for (let i = 0; i < errorCount; i++) {
    const ts = new Date(now.getTime() - (minutes * 60 * 1000) + randInt(0, minutes * 60 * 1000));
    const msg = pick(ERROR_MESSAGES[service]);
    lines.push({
      '@timestamp': ts.toISOString(),
      'log.level': i % 5 === 0 ? 'CRITICAL' : 'ERROR',
      'service.name': service,
      'geo.region': region,
      'message': msg,
      'error.type': msg.split(':')[0].trim(),
      'trace.id': `trace-${randInt(100000, 999999)}-${randInt(1000, 9999)}`,
      'host.hostname': `pod-${service}-${randInt(1, 6)}`,
      'process.thread': `thread-${randInt(1, 20)}`
    });
  }
  lines.sort((a, b) => new Date(a['@timestamp']) - new Date(b['@timestamp']));

  const output = path.join(__dirname, 'data', `incident-${service}-${Date.now()}.json`);
  if (!fs.existsSync(path.dirname(output))) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
  }
  fs.writeFileSync(output, JSON.stringify(lines, null, 2));

  console.log(`🚨 Incident simulation: ${service} — ${errorCount} errors in ${minutes} min — ${region}`);
  console.log(`   File: ${output}`);
  return { file: output, errorCount, service, region };
}

const command = process.argv[2];

if (command === 'batch') {
  generateBatch({
    totalLines: parseInt(process.argv[3]) || 1000,
    errorRate: parseFloat(process.argv[4]) || 0.12,
    burstInterval: process.argv[5] ? process.argv[5].split('-').map(Number) : null
  });
} else if (command === 'incident') {
  simulateIncident({
    service: process.argv[3] || 'payment-service',
    errorCount: parseInt(process.argv[4]) || 47,
    region: process.argv[5] || 'in-mumbai',
    minutes: parseInt(process.argv[6]) || 60
  });
} else if (command === 'cascade') {
  simulateCascade({
    primaryService: process.argv[3] || 'payment-service',
    errorCount: parseInt(process.argv[4]) || 80,
    region: process.argv[5] || 'in-mumbai',
    minutes: parseInt(process.argv[6]) || 30
  });
} else {
  console.log(`
LogPilot Log Generator — Generate realistic demo logs

Commands:
  node log-generator.js batch [lines] [errorRate] [burstInterval]
    lines: number of log lines (default: 1000)
    errorRate: 0-1 fraction of errors (default: 0.12)
    burstInterval: minute range like "45-55" for concentrated errors

  node log-generator.js incident [service] [count] [region] [minutes]
    service: which service fails (default: payment-service)
    count: number of errors (default: 47)
    region: affected region (default: in-mumbai)
    minutes: time window in minutes (default: 60)

Examples:
  node log-generator.js batch 500          ← 500 lines, 12% errors
  node log-generator.js batch 1000 0.05     ← 1000 lines, 5% errors
  node log-generator.js batch 2000 0.2 45-55 ← 2000 lines, burst at minute 45-55
  node log-generator.js incident payment-service 47 in-mumbai 60 ← payment service outage
  node log-generator.js cascade payment-service 80 in-mumbai 30 ← cascading failure demo
`);
}
