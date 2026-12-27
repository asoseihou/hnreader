// Senha só na variável LEITOR_PASSWORD da Vercel; sem ela, ou sem o banco de tentativas, ninguém entra.
const crypto = require('crypto');

const TRIES = 3;
const BLOCK = 24 * 60 * 60;
const DAYS_30 = 30 * 24 * 60 * 60;

const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
const same = (a, b) => crypto.timingSafeEqual(hmac('c', a), hmac('c', b));
const session = () => hmac(process.env.LEITOR_PASSWORD, 'leitor-sessao').toString('hex');

function isAuthorized(req) {
  const got = /(?:^|;\s*)leitor_auth=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  return !!process.env.LEITOR_PASSWORD && !!got && same(got, session());
}

async function redis(...command) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('sem banco de tentativas');
  const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(command), signal: AbortSignal.timeout(5000) });
  const v = await r.json();
  if (!r.ok || v.error) throw new Error('banco de tentativas indisponível');
  return v.result;
}

// Conta antes de conferir, num passo só: pedidos simultâneos não ganham tentativas extras.
const COUNT = `local n=redis.call('INCR',KEYS[1]) if n<=${TRIES} then redis.call('EXPIRE',KEYS[1],${BLOCK}) end return n`;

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
  // x-real-ip é preenchido pela Vercel; o visitante não consegue trocar
  const key = 'leitor:erros:' + hmac(password, req.headers['x-real-ip'] || 'sem-ip').toString('hex').slice(0, 32);
  let tries;
  try { tries = await redis('EVAL', COUNT, 1, key); } catch { return page(res, 503, 'Login indisponível agora. Tente mais tarde.'); }
  const blocked = 'Acesso bloqueado por 24 horas depois de 3 erros.';
  if (tries > TRIES) return page(res, 429, blocked);
  if (!typed || !same(typed, password.trim())) {
    const left = TRIES - tries;
    return left ? page(res, 401, `Senha incorreta. ${left === 1 ? 'Resta 1 tentativa.' : `Restam ${left} tentativas.`}`) : page(res, 429, blocked);
  }
  await redis('DEL', key).catch(() => {});
  const life = `Path=/; Secure; SameSite=Lax; Max-Age=${DAYS_30}`;
  res.setHeader('Set-Cookie', [`leitor_auth=${session()}; HttpOnly; ${life}`, `leitor_web=1; ${life}`]);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', '/');
  res.statusCode = 303;
  res.end();
}

module.exports = { isAuthorized, login };
