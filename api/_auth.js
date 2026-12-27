// Cada pessoa entra com nome e senha próprios. LEITOR_PASSWORD, na Vercel, é o convite para criar conta.
const crypto = require('crypto');
const scrypt = require('util').promisify(crypto.scrypt);
const db = require('./_db');

const DAYS_30 = 30 * 24 * 60 * 60;
// O endereço do banco é segredo do servidor e assina as sessões; o convite não serve, porque os convidados o conhecem.
const secret = () => process.env.DATABASE_URL || '';
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
const same = (a, b) => crypto.timingSafeEqual(hmac('c', a), hmac('c', b));
const sign = text => hmac(secret(), 'leitor:' + text).toString('hex');

// Mesma regra do middleware.js: "usuário.validade.assinatura"
function userOf(req) {
  const m = /(?:^|;\s*)leitor_auth=(\d+)\.(\d+)\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return secret() && m && +m[2] > Date.now() / 1000 && same(m[3], sign(`${m[1]}.${m[2]}`)) ? +m[1] : null;
}

async function hash(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${(await scrypt(password.normalize('NFKC'), salt, 32)).toString('hex')}`;
}
const matches = async (password, saved) => same(await hash(password, saved.split(':')[0]), saved);

// Conta a tentativa antes de conferir a senha; a contagem recomeça depois de 15 minutos.
async function limit(key, max) {
  const [{ n }] = await db.query(`insert into tentativas(chave, n) values($1, 1) on conflict(chave) do update set
    n = case when tentativas.desde < now() - interval '15 minutes' then 1 else tentativas.n + 1 end,
    desde = case when tentativas.desde < now() - interval '15 minutes' then now() else tentativas.desde end returning n`, [key]);
  if (n > max) throw db.fail('Muitas tentativas. Espere 15 minutos.', 429);
}

const STYLE = 'body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px Bahnschrift,"Roboto Condensed",system-ui,sans-serif;background:#fff;color:#111}form{border:4px solid #111;padding:26px 24px;width:min(380px,90vw);box-sizing:border-box}h1{margin:0 0 14px;font-size:32px;line-height:1.1}label{display:block;margin:12px 0 4px}input,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;border:2px solid #111;border-radius:0}button{margin-top:18px;background:#d5281e;color:#fff;font-weight:700;cursor:pointer}p{margin:14px 0 0}.e{color:#b3130f;font-weight:600}a{color:#111;display:inline-block;padding:10px 0}small{color:#595959}';
const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
function page(res, status, create, message = '', name = '') {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'sha256-${crypto.createHash('sha256').update(STYLE).digest('base64')}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  const title = create ? 'Criar conta' : 'Entrar';
  res.end(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${STYLE}</style><form method="post" action="/api/auth${create ? '?criar=1' : ''}"><h1>${title}</h1>${message && `<p class="e" role="alert">${message}</p>`}<label for="n">Nome</label><input id="n" name="nome" value="${esc(name)}" required maxlength="16" autocapitalize="none" autocomplete="username"${create ? ' aria-describedby="r"' : ''}>${create ? '<small id="r">De 3 a 16 letras ou números, sem espaço. As outras pessoas veem este nome.</small>' : ''}<label for="s">Senha</label><input id="s" name="senha" type="password" required ${create ? 'minlength="8" ' : ''}maxlength="200" autocomplete="${create ? 'new' : 'current'}-password">${create ? '<label for="c">Senha do convite</label><input id="c" name="convite" type="password" required autocomplete="off">' : ''}<button>${title}</button><a href="/api/auth${create ? '">Já tenho conta' : '?criar=1">Criar uma conta'}</a></form></html>`);
}

function cookies(res, id) {
  const exp = Math.floor(Date.now() / 1000) + DAYS_30, life = `Path=/; Secure; SameSite=Lax; Max-Age=${id ? DAYS_30 : 0}`;
  res.setHeader('Set-Cookie', [`leitor_auth=${id ? `${id}.${exp}.${sign(`${id}.${exp}`)}` : ''}; HttpOnly; ${life}`, `leitor_web=${id || ''}; ${life}`]);
  res.setHeader('Cache-Control', 'no-store');
}

async function login(req, res) {
  const create = req.query.criar === '1';
  if (req.method === 'GET') return page(res, 200, create);
  if (req.method !== 'POST') return page(res, 405, create, 'Pedido inválido.');
  let body = req.body;
  if (typeof body === 'string') body = Object.fromEntries(new URLSearchParams(body));
  const field = k => typeof body?.[k] === 'string' ? body[k] : '';
  const name = field('nome').trim().normalize('NFKC'), key = name.toLowerCase(), password = field('senha');
  try {
    if (!/^[\p{L}\p{N}_]{3,16}$/u.test(name)) return page(res, 400, create, 'Nome de 3 a 16 letras ou números, sem espaço.', name.slice(0, 16));
    if (password.length > 200) return page(res, 400, create, 'Senha longa demais.', name);
    // a Vercel escreve x-forwarded-for; quem acessa não consegue forjar
    await limit('ip:' + String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(), 30);
    let id;
    if (create) {
      const invite = (process.env.LEITOR_PASSWORD || '').trim();
      if (!invite || !same(field('convite').trim(), invite)) return page(res, 401, create, 'Senha do convite incorreta.', name);
      if (password.length < 8) return page(res, 400, create, 'A senha precisa de pelo menos 8 caracteres.', name);
      const [row] = await db.query('insert into usuarios(nome, chave, senha) values($1, $2, $3) on conflict(chave) do nothing returning id', [name, key, await hash(password)]);
      if (!row) return page(res, 409, create, 'Esse nome já existe. Escolha outro.', name);
      id = row.id;
    } else {
      await limit('nome:' + key, 10);
      const [row] = await db.query('select id, senha from usuarios where chave = $1', [key]);
      if (!row || !await matches(password, row.senha)) return page(res, 401, create, 'Nome ou senha incorretos.', name);
      id = row.id;
      await db.query(`delete from tentativas where chave = $1 or desde < now() - interval '1 day'`, ['nome:' + key]);
    }
    cookies(res, id);
    res.setHeader('Location', '/');
    res.statusCode = 303;
    res.end();
  } catch (e) {
    if (!e.status) console.error(e);
    page(res, e.status || 502, create, e.status ? e.message : 'O banco não respondeu. Tente de novo.', name);
  }
}

module.exports = { userOf, login, limit, logout: res => cookies(res, null) };
