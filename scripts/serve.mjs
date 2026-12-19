#!/usr/bin/env node
/**
 * Tiny zero-dependency static server for the built app.
 *
 *   npm run build && npm run serve     (or: npm run dev)
 *
 * Serves the project root so index.html can load ./style.css and ./dist/main.js.
 * ES modules require http(s), so open the printed URL rather than file://.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method Not Allowed\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname);
  } catch {
    send(res, 400, 'Bad Request\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  if (urlPath === '/') urlPath = '/index.html';
  // Resolve safely inside ROOT.
  const relative = urlPath.replace(/^\/+/, '');
  // Only expose the app itself; keep docs/, cookieclicker-src/, tests/, .analysis/
  // and the rest of the repository off the dev server.
  const allowed =
    relative === 'index.html' ||
    relative === 'style.css' ||
    relative === 'favicon.ico' ||
    relative.startsWith('dist/');
  if (!allowed) {
    send(res, 404, `Not found: ${urlPath}\n`, { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }
  const filePath = path.resolve(ROOT, relative);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    send(res, 403, 'Forbidden\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  fs.stat(filePath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      send(res, 404, `Not found: ${urlPath}\n`, { 'Content-Type': 'text/plain; charset=utf-8' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stats.size,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }
    fs.readFile(filePath, (readErr, data) => {
      if (readErr) {
        send(res, 500, 'Internal Server Error\n', { 'Content-Type': 'text/plain; charset=utf-8' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
      });
      res.end(data);
    });
  });
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Try: PORT=5174 npm run serve`);
  } else {
    console.error(err);
  }
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  const displayHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
  console.log(`Grimoire Route Checker serving ${ROOT}`);
  console.log(`Open http://${displayHost}:${PORT}/`);
});
