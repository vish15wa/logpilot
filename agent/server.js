require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const http = require('http');
const { runAgent } = require('./index');
const { generateDigest } = require('./digest');

const PORT = parseInt(process.env.PORT) || 8080;

function jsonResponse(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;

  if (req.method === 'POST' && path === '/') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const message = parsed.message?.data
          ? JSON.parse(Buffer.from(parsed.message.data, 'base64').toString())
          : {};

        if (message.type === 'digest') {
          console.log('📬 Digest trigger received');
          const result = await generateDigest();
          return jsonResponse(res, 200, { status: 'ok', digest: true, ...result });
        }

        console.log('▶️ Agent trigger received');
        const result = await runAgent();
        jsonResponse(res, 200, { status: 'ok', ...result });
      } catch (error) {
        console.error('❌ Handler failed:', error.message);
        jsonResponse(res, 500, { status: 'error', error: error.message });
      }
    });
    return;
  }

  if (req.method === 'GET' && path === '/health') {
    return jsonResponse(res, 200, { status: 'healthy', service: 'logpilot-agent', timestamp: new Date().toISOString() });
  }

  jsonResponse(res, 404, { error: 'Not found' });
});

server.listen(PORT, () => {
  console.log(`🔍 LogPilot Agent Server running on port ${PORT}`);
  console.log(`   Health: http://localhost:${PORT}/health`);
  console.log(`   Trigger: POST /`);
});
