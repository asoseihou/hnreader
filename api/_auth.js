// Cada pessoa entra com nome e senha próprios. LEITOR_PASSWORD, na Vercel, é o convite para criar conta.
const crypto = require('crypto');
const scrypt = require('util').promisify(crypto.scrypt);
const db = require('./_db');

const DAYS_30 = 30 * 24 * 60 * 60;
const ACCOUNTS = 50; // cada conta guarda até 15 MB e o banco grátis tem 1 GB
// O endereço do banco é segredo do servidor e assina as sessões; o convite não serve, porque os convidados o conhecem.
const secret = () => process.env.DATABASE_URL || '';
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
const same = (a, b) => crypto.timingSafeEqual(hmac('c', a), hmac('c', b));
const sign = text => hmac(secret(), 'leitor:' + text).toString('hex');

// Mesma regra do middleware.js: "usuário.validade.assinatura"
const claim = req => /(?:^|;\s*)leitor_auth=(\d+)\.(\d+)\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '');
function userOf(req) {
  const m = claim(req);
  return secret() && m && +m[2] > Date.now() / 1000 && same(m[3], sign(`${m[1]}.${m[2]}`)) ? +m[1] : null;
}

// O nome aparece para os outros; a chave, sem diferença de maiúsculas, é a que não se repete e serve para entrar.
const BAD_NAME = 'Nome de 3 a 16 letras ou números, sem espaço.';
function named(text) {
  const name = text.trim().normalize('NFKC');
  return { name, key: name.toLowerCase(), ok: /^[\p{L}\p{N}_]{3,16}$/u.test(name) };
}
// Nome novo só com letras latinas ou japonesas: o "А" russo é igual ao "A" e serviria para se passar por outra pessoa.
const clear = name => /^[\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー0-9_]+$/u.test(name);

async function hash(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${(await scrypt(password.normalize('NFKC'), salt, 32)).toString('hex')}`;
}
const matches = async (password, saved) => same(await hash(password, saved.split(':')[0]), saved);

const NOBODY = hash(crypto.randomBytes(16).toString('hex')); // para nome que não existe a conta demora igual e não se denuncia

// Quem tem IPv6 recebe uma rede inteira e trocaria de endereço a cada tentativa: vale o começo dele, que é a rede.
function network(ip) {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail = ''] = ip.split('::'), a = head.split(':').filter(Boolean), b = tail.split(':').filter(Boolean);
  return [...a, ...(ip.includes('::') ? Array(Math.max(0, 8 - a.length - b.length)).fill('0') : []), ...b].slice(0, 4).map(x => parseInt(x, 16).toString(16)).join(':');
}

// Conta a tentativa antes de conferir a senha; a contagem recomeça depois de 15 minutos, ou de um dia.
async function limit(key, max, day = false) {
  const [{ n }] = await db.query(`insert into tentativas(chave, n) values($1, 1) on conflict(chave) do update set
    n = case when tentativas.desde < now() - $2::interval then 1 else tentativas.n + 1 end,
    desde = case when tentativas.desde < now() - $2::interval then now() else tentativas.desde end returning n`, [key, day ? '1 day' : '15 minutes']);
  if (n > max) throw db.fail(day ? 'Muitas contas novas nesta rede. Tente amanhã.' : 'Muitas tentativas. Espere 15 minutos.', 429);
}

// 10 erros por nome em cada rede: quem erra de propósito não tranca o dono, que está em outra. O teto por nome segura quem usa muitas redes.
async function guess(what, net) {
  await limit(`${what} ${net}`, 10);
  await limit(what, 100);
}

const STYLE = 'body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px Bahnschrift,"Roboto Condensed",system-ui,sans-serif;background:#fff;color:#111}form{border:4px solid #111;padding:26px 24px;width:min(380px,90vw);box-sizing:border-box}h1{margin:0 0 14px;font-size:32px;line-height:1.1}label{display:block;margin:12px 0 4px}input,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;border:2px solid #111;border-radius:0}button{margin-top:18px;background:#d5281e;color:#fff;font-weight:700;cursor:pointer}p{margin:14px 0 0}.e{color:#b3130f;font-weight:600}a{color:#111;display:inline-block;padding:10px 0}small{color:#595959}';
const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const FORMS = {
  entrar: { title: 'Entrar', query: '', links: [['?criar=1', 'Criar uma conta'], ['?esqueci=1', 'Esqueci minha senha']] },
  criar: { title: 'Criar conta', query: '?criar=1', links: [['', 'Já tenho conta']] },
  esqueci: { title: 'Criar senha nova', query: '?esqueci=1', links: [['', 'Voltar para entrar']] },
};
function page(res, status, mode, message = '', name = '') {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'sha256-${crypto.createHash('sha256').update(STYLE).digest('base64')}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  const { title, query, links } = FORMS[mode], create = mode === 'criar', fresh = mode !== 'entrar';
  res.end(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${STYLE}</style><form method="post" action="/api/auth${query}"><h1>${title}</h1>${message && `<p class="e" role="alert">${message}</p>`}`
    + (mode === 'esqueci' ? '<p>Peça um código a quem te convidou. Ele vale por 24 horas e só pode ser usado uma vez.</p>' : '')
    + `<label for="n">Nome</label><input id="n" name="nome" value="${esc(name)}" required maxlength="16" autocapitalize="none" autocomplete="username"${create ? ' aria-describedby="r"' : ''}>${create ? '<small id="r">De 3 a 16 letras ou números, sem espaço. As outras pessoas veem este nome.</small>' : ''}`
    + (mode === 'esqueci' ? '<label for="k">Código</label><input id="k" name="codigo" required maxlength="20" autocapitalize="characters" autocomplete="off" spellcheck="false">' : '')
    + `<label for="s">${mode === 'esqueci' ? 'Senha nova' : 'Senha'}</label><input id="s" name="senha" type="password" required ${fresh ? 'minlength="8" ' : ''}maxlength="200" autocomplete="${fresh ? 'new' : 'current'}-password">`
    + (create ? '<label for="c">Senha do convite</label><input id="c" name="convite" type="password" required autocomplete="off">' : '')
    + `<button>${title}</button>${links.map(([q, t]) => `<a href="/api/auth${q}">${t}</a>`).join('<br>')}</form></html>`);
}

// Código de uso único que quem administra entrega a quem esqueceu a senha. O banco guarda só o resumo dele.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem I, O, 0 e 1, que se confundem
const digest = code => crypto.createHash('sha256').update(code).digest('hex');
const newCode = () => { const c = Array.from({ length: 10 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''); return { shown: c.slice(0, 5) + '-' + c.slice(5), saved: digest(c) }; };

function cookies(res, id, at = Math.floor(Date.now() / 1000)) {
  const exp = at + DAYS_30, life = `Path=/; Secure; SameSite=Lax; Max-Age=${id ? DAYS_30 : 0}`;
  res.setHeader('Set-Cookie', [`leitor_auth=${id ? `${id}.${exp}.${sign(`${id}.${exp}`)}` : ''}; HttpOnly; ${life}`, `leitor_web=${id || ''}; ${life}`]);
  res.setHeader('Cache-Control', 'no-store');
}

const alive = new Map(); // logins conferidos há pouco; ver exists em _users.js
async function login(req, res) {
  const create = req.query.criar === '1', reset = !create && req.query.esqueci === '1', mode = create ? 'criar' : reset ? 'esqueci' : 'entrar';
  if (req.method === 'GET') return page(res, 200, mode);
  if (req.method !== 'POST') return page(res, 405, mode, 'Pedido inválido.');
  let body;
  try { body = req.body; } catch { return page(res, 400, mode, 'Pedido inválido.'); } // a Vercel só lê o corpo aqui, e corpo quebrado dá erro
  if (typeof body === 'string') body = Object.fromEntries(new URLSearchParams(body));
  const field = k => typeof body?.[k] === 'string' ? body[k].slice(0, 300) : '';
  const { name, key, ok } = named(field('nome')), password = field('senha');
  try {
    if (!ok) return page(res, 400, mode, BAD_NAME, name.slice(0, 16));
    if (password.length > 200) return page(res, 400, mode, 'Senha longa demais.', name);
    // a Vercel escreve x-forwarded-for; quem acessa não consegue forjar
    const net = network(String(req.headers['x-forwarded-for'] || '').split(',')[0].trim());
    await limit('ip:' + net, 30);
    // hora de antes de ler a senha: login com a senha antiga no meio de uma troca não passa por mais novo que ela
    let id, at = Math.floor(Date.now() / 1000);
    if (create) {
      await limit('convite', 300); // teto somando todas as redes: o convite é um só
      const invite = (process.env.LEITOR_PASSWORD || '').trim();
      if (!invite || !same(field('convite').trim(), invite)) return page(res, 401, mode, 'Senha do convite incorreta.', name);
      if (!clear(name)) return page(res, 400, mode, BAD_NAME, name);
      if (password.length < 8) return page(res, 400, mode, 'A senha precisa de pelo menos 8 caracteres.', name);
      await limit('conta:' + net, 10, true); // uma pessoa com o convite não ocupa todas as vagas
      const [row] = await db.query('insert into usuarios(nome, chave, senha, senha_em) select $1, $2, $3, $4 where (select count(*) from usuarios) < $5 on conflict(chave) do nothing returning id', [name, key, await hash(password), at, ACCOUNTS]);
      if (!row && !(await db.query('select 1 from usuarios where chave = $1', [key])).length) return page(res, 403, mode, 'O site chegou ao limite de contas.', name);
      if (!row) return page(res, 409, mode, 'Esse nome já existe. Escolha outro.', name);
      id = row.id;
    } else if (reset) {
      await guess('codigo:' + key, net);
      if (password.length < 8) return page(res, 400, mode, 'A senha precisa de pelo menos 8 caracteres.', name);
      // gasta o código e troca a senha em um comando só: dois pedidos juntos não usam o mesmo código
      const [row] = await db.query(`with c as (delete from codigos using usuarios u where u.id = codigos.usuario and u.chave = $1 and codigos.codigo = $2 and codigos.ate > now() returning codigos.usuario)
        update usuarios set senha = $3, senha_em = extract(epoch from clock_timestamp())::int + 2 from c where usuarios.id = c.usuario returning usuarios.id, senha_em`, [key, digest(field('codigo').toUpperCase().replace(/[^A-Z0-9]/g, '')), await hash(password)]);
      if (!row) return page(res, 401, mode, 'Nome ou código incorreto, ou o código venceu. Peça outro.', name);
      id = row.id;
      at = row.senha_em;
      alive.delete(id);
      await db.query('delete from tentativas where chave = any($1::text[])', [['nome:' + key, 'codigo:' + key, `nome:${key} ${net}`, `codigo:${key} ${net}`]]);
    } else {
      await guess('nome:' + key, net);
      const [row] = await db.query('select id, senha from usuarios where chave = $1', [key]);
      if (!await matches(password, row?.senha || await NOBODY) || !row) return page(res, 401, mode, 'Nome ou senha incorretos.', name);
      id = row.id;
      await db.query(`delete from tentativas where chave = any($1::text[]) or desde < now() - interval '1 day'`, [['nome:' + key, `nome:${key} ${net}`]]);
    }
    cookies(res, id, at);
    res.setHeader('Location', '/');
    res.statusCode = 303;
    res.end();
  } catch (e) {
    if (!e.status) console.error(e);
    page(res, e.status || 502, mode, e.status ? e.message : 'O banco não respondeu. Tente de novo.', name);
  }
}

// Quando o login deste pedido foi feito. Lê o mesmo cookie que userOf conferiu: um cookie falso na frente não muda a data.
const since = req => +claim(req)?.[2] - DAYS_30;

module.exports = { named, clear, BAD_NAME, userOf, since, newCode, alive, login, limit, logout: res => cookies(res, null) };
