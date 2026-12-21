'use strict';

/**
 * `app://` — the privileged scheme that serves the built renderer.
 *
 * The Vite output is real ES modules, and Chromium refuses `type="module"`
 * scripts loaded from `file://` (opaque origin, CORS on every import). So the
 * bundle is served from a synthetic secure origin: `app://novus/index.html`.
 *
 * Two rules matter:
 *  - `registerSchemesAsPrivileged` must run before app is ready,
 *  - every request is resolved inside RENDERER_ROOT — no path traversal.
 */

const fs = require('node:fs');
const path = require('node:path');
const { protocol } = require('electron');

const SCHEME = 'app';
const HOST = 'novus';
const RENDERER_ROOT = path.join(__dirname, '..', '..', 'dist', 'renderer');
const INDEX_FILE = path.join(RENDERER_ROOT, 'index.html');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function registerNovusScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        codeCache: true,
      },
    },
  ]);
}

function notFound(detail) {
  return new Response(`not found: ${detail}`, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

/** Absolute path for a request URL, or null when it tries to leave the bundle. */
function resolveAsset(url) {
  const relative = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
  if (!relative || relative === 'index.html') return INDEX_FILE;
  const target = path.resolve(RENDERER_ROOT, relative);
  const root = path.resolve(RENDERER_ROOT);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return target;
}

function handleNovusScheme() {
  protocol.handle(SCHEME, async (request) => {
    const file = resolveAsset(request.url);
    if (!file) return notFound(new URL(request.url).pathname);
    try {
      const stat = fs.statSync(file);
      if (stat.isDirectory()) throw Object.assign(new Error('dir'), { code: 'EISDIR' });
      const body = fs.readFileSync(file);
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
          // Hash routing keeps everything on one document; caching is local anyway.
          'Cache-Control': 'no-cache',
        },
      });
    } catch {
      // Unknown extensionless path → the single-page document.
      if (path.extname(file) === '' && fs.existsSync(INDEX_FILE)) {
        return new Response(fs.readFileSync(INDEX_FILE), { status: 200, headers: { 'Content-Type': MIME['.html'] } });
      }
      return notFound(path.relative(RENDERER_ROOT, file) || 'index.html');
    }
  });
}

const NOVUS_URL = `${SCHEME}://${HOST}/index.html`;

function rendererBuilt() {
  return fs.existsSync(INDEX_FILE);
}

/** Plain-text fallback so a missing build is an instruction, not a blank window. */
function missingBuildHtml() {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Novus</title>
<style>body{background:#0b0f14;color:#e6edf3;font:14px/1.6 "Segoe UI",sans-serif;display:grid;place-items:center;height:100vh;margin:0}
div{max-width:520px;padding:28px 32px;border:1px solid #263041;border-radius:14px;background:#111722}
code{background:#1b2432;padding:2px 7px;border-radius:6px;color:#8ab4ff}h1{font-size:18px;margin:0 0 10px}</style></head>
<body><div><h1>Novus arayüzü derlenmemiş</h1>
<p>Renderer paketi bulunamadı (<code>dist/renderer/index.html</code>). Şu komutu çalıştır:</p>
<p><code>npm run build:renderer</code></p>
<p style="color:#8b98a9">Geliştirme sırasında otomatik derleme için: <code>npm run watch:renderer</code></p>
</div></body></html>`;
}

module.exports = { registerNovusScheme, handleNovusScheme, rendererBuilt, missingBuildHtml, NOVUS_URL, SCHEME, HOST };
