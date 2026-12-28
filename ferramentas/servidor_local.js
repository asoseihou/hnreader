// npm run dev: o site no PC, em http://localhost:4181, com um Postgres embutido no lugar do Neon.
// Imita o que a Vercel faz: middleware, arquivos de static/ e as rotas de vercel.json.
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), conf = JSON.parse(fs.readFileSync(root + '/vercel.json', 'utf8'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

async function start({ port = 4181, data } = {}) {
  process.env.DATABASE_URL ||= 'banco-local-' + require('crypto').randomUUID();
  process.env.LEITOR_PASSWORD ||= 'convite-local';
  const { PGlite } = require('@electric-sql/pglite'), pg = await PGlite.create(data);
  const db = require('../api/_db');
  db.use(async (text, params) => (await pg.query(text, params)).rows);
  const handler = require('../api/index.js'), { default: middleware } = await import('../middleware.js');
  const server = http.createServer(async (req, res) => {
    try {
      const host = 'http://' + req.headers.host, { pathname } = new URL(req.url, host);
      for (const h of conf.headers) if (h.source === '/(.*)' || h.source === pathname) for (const { key, value } of h.headers) res.setHeader(key, value.replace('https://*.workers.dev', `https://*.workers.dev ${process.env.IMG_URL || ''}`));
      const stop = await middleware(new Request(host + req.url, { headers: req.headers }));
      if (stop) { res.writeHead(stop.status, Object.fromEntries(stop.headers)); return res.end(await stop.text()); }
      if (/^\/(api\/|capa$|page$)/.test(pathname)) {
        const parts = []; for await (const c of req) parts.push(c);
        const text = Buffer.concat(parts).toString(), type = req.headers['content-type'] || '';
        req.body = type.includes('json') ? JSON.parse(text || 'null') : type.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(text)) : text;
        res.status = n => { res.statusCode = n; return res; };
        res.json = v => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(v)); return res; };
        res.send = v => { res.end(v); return res; };
        return await handler(req, res);
      }
      const file = path.join(root, 'static', path.normalize(pathname === '/' ? 'index.html' : pathname));
      if (!file.startsWith(path.join(root, 'static') + path.sep) || !fs.existsSync(file)) { res.statusCode = 404; return res.end('404'); }
      res.setHeader('Content-Type', (TYPES[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(fs.readFileSync(file));
    } catch (e) { console.error(e); if (!res.headersSent) res.statusCode = 500; res.end('erro'); }
  });
  await new Promise(ok => server.listen(port, '127.0.0.1', ok));
  return { server, pg, url: 'http://127.0.0.1:' + server.address().port };
}
module.exports = { start };
if (require.main === module) start({ data: path.join(root, 'dados/banco_local') }).then(({ server }) => console.log(`http://localhost:${server.address().port}  (senha do convite: a de LEITOR_PASSWORD ou "convite-local")`));
