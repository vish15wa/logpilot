require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Client } = require('@elastic/elasticsearch');
const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, '..', 'data');
const files = fs.readdirSync(dataDir).filter(f => f.startsWith('demo-logs-') && f.endsWith('.json'));
if (!files.length) {
  console.log('No demo log files found. Run: node log-generator.js batch 200 0.2');
  process.exit(1);
}

const latest = files.sort().pop();
const logs = JSON.parse(fs.readFileSync(path.join(dataDir, latest), 'utf-8'));
const lines = Array.isArray(logs) ? logs : [logs];

const cloudId = process.env.ELASTIC_CLOUD_ID;
const apiKey = process.env.ELASTIC_API_KEY;
const url = process.env.ELASTIC_URL;

const client = cloudId && apiKey
  ? new Client({ cloud: { id: cloudId }, auth: { apiKey } })
  : new Client({ node: url, auth: { apiKey } });

async function main() {
  const index = `demo-logs-${Date.now()}`;

  // Delete index if exists to start fresh
  try { await client.indices.delete({ index }); } catch (e) { /* ok */ }

  // Create with explicit mapping
  await client.indices.create({
    index,
    body: {
      settings: { number_of_shards: 1, number_of_replicas: 0 },
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          'log.level': { type: 'keyword' },
          'service.name': { type: 'keyword' },
          'geo.region': { type: 'keyword' },
          'error.type': { type: 'keyword' }
        }
      }
    }
  });

  const body = lines.flatMap((line, i) => [
    { index: { _index: index, _id: `log-${Date.now()}-${i}` } },
    {
      '@timestamp': line['@timestamp'] || new Date().toISOString(),
      'log.level': (line['log.level'] || 'INFO').toUpperCase(),
      'service.name': line['service.name'] || 'unknown',
      'message': line['message'] || '',
      'geo.region': line['geo.region'] || 'unknown',
      'error.type': line['error.type'] || null,
      'trace.id': line['trace.id'] || null,
      'host.name': line['host.name'] || null
    }
  ]);

  const response = await client.bulk({ body, refresh: true });
  const errored = response.items.filter(i => i.index?.error);
  if (errored.length) {
    console.error(`${errored.length} documents failed:`);
    errored.slice(0, 3).forEach(i => console.error(i.index.error));
  } else {
    console.log(`Indexed ${lines.length} log lines into ${index}`);
  }
}

main().catch(console.error);
