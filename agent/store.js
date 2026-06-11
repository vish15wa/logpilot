const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const INCIDENTS_FILE = path.join(DATA_DIR, 'incidents.json');
const METRICS_FILE = path.join(DATA_DIR, 'metrics.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJSON(file) {
  try {
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf-8'));
    }
  } catch (e) {
    console.error(`Error reading ${file}:`, e.message);
  }
  return [];
}

function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

let idCounter = 0;

function addIncident(incident) {
  const incidents = readJSON(INCIDENTS_FILE);
  incident.id = `INC-${Date.now()}-${++idCounter}`;
  incident.created_at = new Date().toISOString();
  incidents.push(incident);
  writeJSON(INCIDENTS_FILE, incidents);
  return incident;
}

function getIncidents(options = {}) {
  const { since, severity, limit = 50 } = options;
  let incidents = readJSON(INCIDENTS_FILE);
  if (since) {
    const sinceTime = new Date(since).getTime();
    incidents = incidents.filter(i => new Date(i.created_at).getTime() >= sinceTime);
  }
  if (severity) {
    const levels = { critical: 4, high: 3, medium: 2, low: 1 };
    incidents = incidents.filter(i => levels[i.severity] >= levels[severity]);
  }
  return incidents.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, limit);
}

function updateMetrics(cycleData) {
  const metrics = readJSON(METRICS_FILE);
  metrics.push({ ...cycleData, timestamp: new Date().toISOString() });
  if (metrics.length > 10080) metrics.splice(0, metrics.length - 10080);
  writeJSON(METRICS_FILE, metrics);
}

function getMetrics(since) {
  const all = readJSON(METRICS_FILE);
  if (since) {
    const sinceTime = new Date(since).getTime();
    return all.filter(m => new Date(m.timestamp).getTime() >= sinceTime);
  }
  return all;
}

function healthScore(metrics24h) {
  if (!metrics24h.length) return 100;
  const totalErrors = metrics24h.reduce((s, m) => s + (m.error_count || 0), 0);
  const highSeverity = metrics24h.filter(m => (m.severity === 'high' || m.severity === 'critical')).length;
  let score = 100;
  score -= Math.min(totalErrors * 0.5, 40);
  score -= Math.min(highSeverity * 5, 30);
  score = Math.max(0, Math.min(100, Math.round(score)));
  return score;
}

module.exports = { addIncident, getIncidents, updateMetrics, getMetrics, healthScore };
