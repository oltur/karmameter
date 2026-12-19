// Serves the real production bundle and proxies /api to the real API, the
// same shape nginx presents in production.
//
// Deliberately serves the built output rather than running webpack-dev-server:
// the tests then exercise the actual artefact that gets deployed, and start in
// a second rather than waiting on a webpack-3 build each run.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.WEB_PORT || 3102);
const API_TARGET_PORT = Number(process.env.API_PORT || 3101);
const ROOT = process.env.DIST_DIR || path.join(__dirname, '..', '.tmp-dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function proxyToApi(req, res) {
  // nginx strips the /api prefix before proxying; mirror that exactly, or
  // every route would 404 and the tests would be testing the wrong thing.
  const upstreamPath = req.url.replace(/^\/api/, '') || '/';
  const proxyReq = http.request({
    host: '127.0.0.1',
    port: API_TARGET_PORT,
    method: req.method,
    path: upstreamPath,
    headers: { ...req.headers, host: `127.0.0.1:${API_TARGET_PORT}` },
  }, (proxyRes) => {
    res.writeHead(proxyRes.statusCode, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxyReq.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: `api unreachable: ${err.message}` }));
  });
  req.pipe(proxyReq);
}

http.createServer((req, res) => {
  if (req.url.startsWith('/api')) {
    proxyToApi(req, res);
    return;
  }

  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  // Resolve inside ROOT only - a served path must never escape the dist dir.
  const resolved = path.resolve(ROOT, `.${urlPath}`);
  const candidate = resolved.startsWith(path.resolve(ROOT))
    ? resolved
    : path.join(ROOT, 'index.html');

  fs.stat(candidate, (err, stat) => {
    // Single-page app: anything that isn't a real file falls back to the
    // shell, which is what the hash router expects.
    const file = (err || !stat.isFile()) ? path.join(ROOT, 'index.html') : candidate;
    fs.readFile(file, (readErr, body) => {
      if (readErr) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    });
  });
}).listen(PORT, () => {
  process.stdout.write(`web server listening on ${PORT} serving ${ROOT}\n`);
});
