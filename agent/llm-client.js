const { GoogleGenerativeAI } = require('@google/generative-ai');

let genAI = null;

function getGenAI() {
  if (!genAI) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY is required');
    genAI = new GoogleGenerativeAI(apiKey);
  }
  return genAI;
}

function getModel() {
  return getGenAI().getGenerativeModel({
    model: process.env.GEMINI_MODEL || 'gemini-2.0-flash-001'
  });
}

async function classifySeverity(context) {
  const model = getModel();
  const prompt = `You are an SRE classifying incident severity. Given the log data below, respond with EXACTLY ONE word: CRITICAL, HIGH, MEDIUM, or LOW.

Rules:
- CRITICAL: cascading failures, full service down, >100 errors
- HIGH: 50+ errors, multiple services affected, or revenue-critical path
- MEDIUM: 10-50 errors, single service, minor user impact
- LOW: <10 errors, isolated, known pattern

Log Summary:
- Total errors: ${context.total_errors}
- Services affected: ${context.services_affected}
- Error type details: ${JSON.stringify(context.error_types?.slice(0, 5))}
- Service breakdown: ${JSON.stringify(context.by_service?.slice(0, 5))}
- Region breakdown: ${JSON.stringify(context.by_region?.slice(0, 5))}`;

  const result = await model.generateContent(prompt);
  const text = result.response.text().trim().toUpperCase();
  const valid = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  return valid.includes(text) ? text.toLowerCase() : 'low';
}

async function generatePlainEnglish(logData) {
  const model = getModel();
  const prompt = `You are an expert SRE translating technical log data into plain English for non-technical managers. Given the following log summary, write a 2-3 sentence summary that includes:

1. WHAT failed and how many times
2. WHO was affected (services, regions)
3. LIKELY root cause (based on the patterns you see)
4. SEVERITY rating

Be specific with numbers. Sound like a human engineer, not a robot.

Log Data (last ${process.env.LOOKBACK_MINUTES || 5} minutes):
${JSON.stringify(logData, null, 2)}

Respond with JSON only:
{
  "summary": "2-3 sentence plain English explanation",
  "severity": "critical|high|medium|low",
  "likely_cause": "one sentence root cause guess",
  "affected_services": ["service1", "service2"],
  "affected_regions": ["region1", "region2"],
  "impact_level": "brief description of user/business impact"
}`;

  const result = await model.generateContent(prompt);
  const text = result.response.text();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      return JSON.parse(jsonMatch[0]);
    } catch (e) {
      console.error('Failed to parse LLM JSON response:', e.message);
    }
  }
  return {
    summary: `Detected ${logData.total_errors} errors across ${logData.services_affected} services in the last ${process.env.LOOKBACK_MINUTES || 5} minutes.`,
    severity: 'medium',
    likely_cause: 'Analysis unavailable',
    affected_services: [],
    affected_regions: [],
    impact_level: 'See log data for details'
  };
}

async function generateDigest(metrics24h, incidents24h) {
  const model = getModel();
  const prompt = `You are an SRE writing a daily operations digest. Given the following 24-hour data, write a concise 2-paragraph summary for the engineering team.

First paragraph: Overall system health, total errors, and key trends.
Second paragraph: Top 3 incidents and recommended actions.

24h Metrics:
${JSON.stringify(metrics24h.slice(-288), null, 2)}

24h Incidents:
${JSON.stringify(incidents24h, null, 2)}`;

  const result = await model.generateContent(prompt);
  return result.response.text();
}

module.exports = { classifySeverity, generatePlainEnglish, generateDigest };
