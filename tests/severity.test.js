const { classifySeverity, severityScore } = require('../agent/severity');

describe('severity classification', () => {
  test('returns none when no errors', () => {
    expect(classifySeverity(0, 0, false, 0)).toBe('none');
  });

  test('returns low for few errors', () => {
    expect(classifySeverity(1, 1, false, 0)).toBe('low');
    expect(classifySeverity(5, 1, false, 0)).toBe('low');
    expect(classifySeverity(10, 1, false, 0)).toBe('low');
  });

  test('returns medium for moderate errors', () => {
    expect(classifySeverity(11, 1, false, 0)).toBe('medium');
    expect(classifySeverity(20, 2, false, 0)).toBe('medium');
    expect(classifySeverity(30, 1, false, 0)).toBe('medium');
  });

  test('returns high for many errors', () => {
    expect(classifySeverity(51, 1, false, 0)).toBe('high');
    expect(classifySeverity(25, 2, false, 0)).toBe('high');
    expect(classifySeverity(30, 2, false, 0)).toBe('high');
  });

  test('returns high for critical path with >10 errors', () => {
    expect(classifySeverity(15, 1, true, 0)).toBe('high');
    expect(classifySeverity(5, 1, true, 0)).toBe('low');
  });

  test('returns critical for massive failures', () => {
    expect(classifySeverity(101, 1, false, 0)).toBe('critical');
    expect(classifySeverity(60, 3, false, 0)).toBe('critical');
    expect(classifySeverity(55, 3, false, 0)).toBe('critical');
  });

  test('returns medium when user impact > 5%', () => {
    expect(classifySeverity(0, 0, false, 6)).toBe('medium');
  });
});

describe('severityScore', () => {
  test('maps severity levels to numeric scores', () => {
    expect(severityScore('critical')).toBe(4);
    expect(severityScore('high')).toBe(3);
    expect(severityScore('medium')).toBe(2);
    expect(severityScore('low')).toBe(1);
    expect(severityScore('none')).toBe(0);
  });

  test('returns 0 for unknown severity', () => {
    expect(severityScore('unknown')).toBe(0);
  });
});
