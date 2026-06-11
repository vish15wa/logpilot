const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_DIR = path.join(os.tmpdir(), 'logpilot-test-' + Date.now());

function cleanDataDir() {
  for (const f of ['incidents.json', 'metrics.json']) {
    const fp = path.join(DATA_DIR, f);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  }
}

beforeAll(() => {
  process.env.DATA_DIR = DATA_DIR;
  fs.mkdirSync(DATA_DIR, { recursive: true });
});

afterAll(() => {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

describe('store', () => {
  let store;

  beforeEach(() => {
    cleanDataDir();
    jest.resetModules();
    store = require('../agent/store');
  });

  test('addIncident stores and returns an incident with id and timestamp', () => {
    const incident = store.addIncident({
      severity: 'high',
      summary: 'Payment service failing',
      error_count: 47,
    });

    expect(incident.id).toMatch(/^INC-/);
    expect(incident.created_at).toBeDefined();
    expect(incident.severity).toBe('high');
    expect(incident.summary).toBe('Payment service failing');
  });

  test('getIncidents returns incidents sorted by most recent', () => {
    const i1 = store.addIncident({ severity: 'low', summary: 'First' });
    const i2 = store.addIncident({ severity: 'high', summary: 'Second' });

    const incidents = store.getIncidents({ limit: 5 });
    expect(incidents.length).toBe(2);
    expect(incidents[0].summary).toBe('Second');
  });

  test('getIncidents filters by severity threshold', () => {
    store.addIncident({ severity: 'low', summary: 'Low severity' });
    store.addIncident({ severity: 'high', summary: 'High severity' });

    const highOnly = store.getIncidents({ severity: 'high', limit: 10 });
    expect(highOnly.length).toBe(1);
    expect(highOnly[0].severity).toBe('high');
    expect(highOnly[0].summary).toBe('High severity');
  });

  test('updateMetrics stores cycle data with timestamp', () => {
    store.updateMetrics({ error_count: 10, severity: 'medium', action: 'logged' });

    const metrics = store.getMetrics();
    expect(metrics.length).toBe(1);
    expect(metrics[0].error_count).toBe(10);
    expect(metrics[0].timestamp).toBeDefined();
  });

  test('getMetrics filters by since date', () => {
    store.updateMetrics({ error_count: 5, severity: 'low', action: 'logged' });
    const future = new Date(Date.now() + 86400000).toISOString();
    const metrics = store.getMetrics(future);
    expect(metrics.length).toBe(0);
  });

  test('healthScore returns 100 for no metrics', () => {
    expect(store.healthScore([])).toBe(100);
  });

  test('healthScore degrades with errors', () => {
    const score = store.healthScore([
      { error_count: 50, severity: 'high' },
      { error_count: 30, severity: 'critical' },
    ]);
    expect(score).toBeLessThan(100);
    expect(score).toBeGreaterThanOrEqual(0);
  });

  test('healthScore stays within 0-100', () => {
    const score = store.healthScore([
      { error_count: 5000, severity: 'critical' },
      { error_count: 5000, severity: 'critical' },
    ]);
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(100);
  });
});
