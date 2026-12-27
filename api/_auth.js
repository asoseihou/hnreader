// Senha só na variável LEITOR_PASSWORD da Vercel; sem ela, ninguém entra.
const crypto = require('crypto');

const DAYS_30 = 30 * 24 * 60 * 60;

const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
const same = (a, b) => crypto.timingSafeEqual(hmac('c', a), hmac('c', b));
const session = () => hmac(process.env.LEITOR_PASSWORD, 'leitor-sessao').toString('hex');

function isAuthorized(req) {
  const got = /(?:^|;\s*)leitor_auth=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  return !!process.env.LEITOR_PASSWORD && !!got && same(got, session());
}

const STYLE = 'body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px system-ui,sans-serif;background:#fff;color:#111}form{border:3px solid #111;padding:28px 24px;width:min(320px,86vw);box-sizing:border-box}h1{margin:0 0 12px;font-size:24px}label{display:block;margin-bottom:6px}input,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;border:2px solid #111}button{margin-top:12px;background:#111;color:#fff;font-weight:700}p{margin:14px 0 0;color:#b3130f;font-weight:600}';
function page(res, status, message = '') {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'sha256-${crypto.createHash('sha256').update(STYLE).digest('base64')}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  res.end(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Entrar</title><style>${STYLE}</style><form method="post" action="/api/auth"><h1>Acesso privado</h1><label for="s">Senha</label><input id="s" name="password" type="password" required autofocus autocomplete="current-password"><button>Entrar</button>${message && `<p role="alert">${message}</p>`}</form></html>`);
}

async function login(req, res) {
  if (req.method === 'GET') return page(res, 200);
  if (req.method !== 'POST') return page(res, 405, 'Pedido inválido.');
  const password = process.env.LEITOR_PASSWORD;
  if (!password) return page(res, 503, 'Falta configurar a senha na Vercel.');
  let body = req.body;
  if (typeof body === 'string') body = Object.fromEntries(new URLSearchParams(body));
  const typed = typeof body?.password === 'string' ? body.password.trim() : '';
  if (!typed || !same(typed, password.trim())) {
    // shortcut: só atrasa quem chuta, sem bloquear; se houver abuso, usar o firewall da Vercel
    await new Promise(r => setTimeout(r, 1000));
    return page(res, 401, 'Senha incorreta.');
  }
  const life = `Path=/; Secure; SameSite=Lax; Max-Age=${DAYS_30}`;
  res.setHeader('Set-Cookie', [`leitor_auth=${session()}; HttpOnly; ${life}`, `leitor_web=1; ${life}`]);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', '/');
  res.statusCode = 303;
  res.end();
}

module.exports = { isAuthorized, login };
