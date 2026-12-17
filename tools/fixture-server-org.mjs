// Owner decision 117: serves the fixtures with real-org markup (test-pages-org/) on their own port, 4312. The baseline
// server (tools/fixture-server.mjs, ports 4310 and 4311) is part of the archived benchmark and stays as it is.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pagesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../test-pages-org');
const FILES = { 'app.html': 'text/html; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8', 'app.css': 'text/css; charset=utf-8' };

async function handler(req, res) {
  const { pathname } = new URL(req.url, 'http://x');
  const name = pathname.startsWith('/test-pages-org/') ? pathname.slice('/test-pages-org/'.length) : pathname === '/' || pathname.startsWith('/lightning/') ? 'app.html' : '';
  if (!Object.hasOwn(FILES, name)) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
  const body = await readFile(path.join(pagesDir, name));
  res.writeHead(200, { 'Content-Type': FILES[name], 'Cache-Control': 'no-store' }).end(body);
}

/**
 * Start the org fixture server.
 * @param {number} [port]
 * @returns {Promise<{port:number, close:()=>Promise<void>}>}
 */
export async function startOrgFixtureServer(port = 4312) {
  const s = http.createServer((req, res) => { handler(req, res).catch(() => { res.writeHead(500).end(); }); });
  await new Promise((ok, fail) => { s.once('error', fail); s.listen(port, '127.0.0.1', ok); });
  return { port: s.address().port, close: () => new Promise((r) => { s.close(() => r()); s.closeAllConnections(); }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const s = await startOrgFixtureServer();
  console.log(`Org fixtures: http://localhost:${s.port}/`);
}
