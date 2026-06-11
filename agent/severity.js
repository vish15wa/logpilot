function classifySeverity(errorCount, servicesAffected, isCriticalPath, userImpactPct) {
  if (errorCount > 100 || (errorCount > 50 && servicesAffected > 2)) return 'critical';
  if (errorCount > 50 || (errorCount > 20 && servicesAffected > 1) || (isCriticalPath && errorCount > 10)) return 'high';
  if (errorCount > 10 || userImpactPct > 5 || servicesAffected > 1) return 'medium';
  if (errorCount > 0) return 'low';
  return 'none';
}

function severityScore(severity) {
  const levels = { critical: 4, high: 3, medium: 2, low: 1, none: 0 };
  return levels[severity] || 0;
}

module.exports = { classifySeverity, severityScore };
