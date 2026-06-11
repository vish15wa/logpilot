const { Client } = require('@elastic/elasticsearch');

function createClient() {
  const cloudId = process.env.ELASTIC_CLOUD_ID;
  const apiKey = process.env.ELASTIC_API_KEY;
  const url = process.env.ELASTIC_URL;

  if (cloudId && apiKey) {
    return new Client({ cloud: { id: cloudId }, auth: { apiKey } });
  }
  if (url) {
    return new Client({ node: url, auth: { apiKey } });
  }
  throw new Error('Set ELASTIC_CLOUD_ID + ELASTIC_API_KEY or ELASTIC_URL');
}

const INDEX_PREFIX = process.env.ELASTIC_INDEX_PREFIX || 'logs-';
function searchIndex() { return INDEX_PREFIX ? `${INDEX_PREFIX}*` : '*'; }
const SEARCH_PATTERN = INDEX_PREFIX ? `${INDEX_PREFIX}*` : '*';

async function queryErrors({ minutes, services, regions }) {
  const client = createClient();
  const must = [
    { range: { '@timestamp': { gte: `now-${minutes || 5}m` } } },
    { terms: { 'log.level': ['ERROR', 'CRITICAL', 'FATAL', 'error', 'critical', 'fatal'] } }
  ];
  if (services && services.length) {
    must.push({ terms: { 'service.name': services } });
  }
  if (regions && regions.length) {
    must.push({ terms: { 'geo.region': regions } });
  }

  const response = await client.search({
    index: searchIndex(),
    size: 0,
    body: {
      query: { bool: { must } },
      aggs: {
        by_service: { terms: { field: 'service.name', size: 20 } },
        by_region: { terms: { field: 'geo.region', size: 20 } },
        by_level: { terms: { field: 'log.level', size: 10 } },
        error_types: { terms: { field: 'error.type.keyword', size: 20 } },
        timeline: {
          date_histogram: { field: '@timestamp', fixed_interval: '1m' }
        }
      }
    }
  });

  const aggs = response.body ? response.body.aggregations : response.aggregations;
  const totalErrors = aggs?.by_service?.buckets?.reduce((s, b) => s + b.doc_count, 0) || 0;
  const servicesAffected = aggs?.by_service?.buckets?.length || 0;

  return {
    total_errors: totalErrors,
    services_affected: servicesAffected,
    by_service: aggs?.by_service?.buckets || [],
    by_region: aggs?.by_region?.buckets || [],
    by_level: aggs?.by_level?.buckets || [],
    error_types: aggs?.error_types?.buckets || [],
    timeline: aggs?.timeline?.buckets || [],
    raw: response.body || response
  };
}

async function queryRecentLogLines({ minutes, size = 10, services }) {
  const client = createClient();
  const must = [
    { range: { '@timestamp': { gte: `now-${minutes || 5}m` } } },
    { terms: { 'log.level': ['ERROR', 'CRITICAL', 'FATAL', 'error', 'critical', 'fatal'] } }
  ];
  if (services && services.length) {
    must.push({ terms: { 'service.name': services } });
  }

  const response = await client.search({
    index: searchIndex(),
    size,
    body: {
      query: { bool: { must } },
      sort: [{ '@timestamp': { order: 'desc' } }],
      _source: ['@timestamp', 'service.name', 'log.level', 'message', 'geo.region', 'error.type', 'trace.id']
    }
  });

  const hits = response.body ? response.body.hits.hits : response.hits.hits;
  return hits.map(h => h._source);
}

module.exports = { queryErrors, queryRecentLogLines };
