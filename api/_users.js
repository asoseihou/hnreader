// Perfil, foto, Social e sincronização. Nada aqui consulta o banco em laço: ele dorme quando ninguém usa.
const db = require('./_db');
const catalog = () => require('./_catalog'); // só quando houver título para mostrar
const { limit, newCode, alive, named: readName, clear, BAD_NAME } = require('./_auth');

const ICONS = ['gato', 'onigiri', 'lua', 'espada', 'fantasma', 'peixe', 'fuji', 'livro', 'daruma', 'flor', 'raio', 'cha'];
const PHOTO = 40000, ROWS = 200, DOC = 150000, TITLES = 5000, SPACE = 15e6; // o banco grátis tem 1 GB para todos
const KEY = /^(meta|avisos|mal:\d{1,9}|ext:[a-z]{1,20}:[^\0\p{Cs}]{1,200})$/u;
// texto que o jsonb recusa, como o JSON o escreve: caractere nulo e metade de emoji
const ODD = /\\(u0000|ud[89a-f][0-9a-f]{2}|.)/g, storable = text => text.replace(ODD, (all, x) => x.length > 1 ? '' : all);
const FRESH = `m.quando > now() - interval '6 hours'`; // mensagem mais velha que isso não aparece e é apagada
// Não lidas do chat geral, contadas até 10: a tela mostra "9+". Conta nova não recebe o passado como novidade.
const UNREAD = `(select count(*)::int from (select 1 from geral g where g.nome_antes is null and g.apagada is null and g.de <> $1::int and g.id > coalesce((select ate from geral_lida where usuario = $1::int), 0)
  and g.quando > (select criado from usuarios where id = $1::int) limit 10) n)`;
const int = v => Number.isInteger(v) && v >= 0 && v < 2 ** 31;

const kind = b => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp'
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.toString('hex', 0, 8) === '89504e470d0a1a0a' ? 'image/png' : '';

// Título e capa vêm do catálogo; o banco guarda só o identificador.
function named(rows) {
  const ids = rows.filter(r => r.key?.startsWith('mal:')).map(r => r.key.slice(4));
  if (!ids.length) return rows;
  const info = new Map(catalog().many(ids).map(m => [m.id, m]));
  return rows.map(r => { const m = r.key?.startsWith('mal:') && info.get(+r.key.slice(4)); return m ? { ...r, title: m.title, title_en: m.title_en, title_ja: m.title_ja, cover: m.cover } : r; });
}
// Quem se escondeu só aparece para quem recebeu mensagem dele, e sem leitura nem horário.
const PUBLIC = `u.id, u.nome, u.icone, u.foto_v, case when u.mostra_online and u.aparece then extract(epoch from now() - u.visto)::int end as visto`;

async function sync(me, body) {
  const rows = body?.rows, since = body?.since;
  if (body?.conta != null && body.conta !== me) throw db.fail('A conta mudou em outra aba.', 409); // aba antiga misturaria duas contas
  if (!Array.isArray(rows) || rows.length > ROWS || !int(since)) throw db.fail('Pedido inválido.', 400);
  const seen = new Set();
  const clean = rows.flatMap(row => {
    const [key, base, doc] = Array.isArray(row) ? row : [];
    if (typeof key !== 'string' || !KEY.test(key) || seen.has(key) || !int(base) || !doc || typeof doc !== 'object' || Array.isArray(doc)) throw db.fail('Leitura inválida.', 400);
    seen.add(key);
    const text = JSON.stringify(doc), at = Number(doc.p?.updated);
    if (text.length > DOC) return []; // fica no aparelho, sem travar as outras
    return [{ key, base, doc: JSON.parse(storable(text)), lido: Number.isFinite(at) && at > 0 ? at : null }];
  });
  // Só grava por cima da versão que este aparelho conhecia; o resto volta para ele juntar.
  // Um comando só: a linha da conta fica travada até o fim, e dois aparelhos ao mesmo tempo entram em fila sem perder revisão.
  const [account] = await db.query(`with c as (
      update usuarios set visto = now(), rev = rev + (jsonb_array_length($2::jsonb) > 0)::int where id = $1::int returning rev),
    g as (insert into leituras(usuario, chave, doc, lido, rev)
      select $1::int, i.key, i.doc, i.lido, c.rev from c, jsonb_to_recordset($2::jsonb) as i(key text, base int, doc jsonb, lido float8)
      where (select coalesce(sum(pg_column_size(doc)), 0) from leituras where usuario = $1::int) < ${SPACE}
        and (exists(select 1 from leituras l where l.usuario = $1::int and l.chave = i.key) or (select count(*) from leituras where usuario = $1::int) < ${TITLES})
      on conflict(usuario, chave) do update set doc = excluded.doc, lido = excluded.lido, rev = excluded.rev
      where leituras.rev = (select b.base from jsonb_to_recordset($2::jsonb) as b(key text, base int) where b.key = leituras.chave)
      returning chave)
    select c.rev, coalesce((select jsonb_agg(chave) from g), '[]') as ok,
      (select count(*)::int from mensagens m where m.para = $1::int and not m.lida and ${FRESH}) + ${UNREAD} as novas from c`, [me, JSON.stringify(clean)]);
  if (!account) throw db.fail('Esta conta não existe mais.', 401);
  const { ok } = account;
  const fresh = await db.query('select chave, rev, doc from leituras where usuario = $1 and rev > $2 and not (chave = any($3::text[])) order by rev', [me, since, ok]);
  await usage(body.uso).catch(console.error); // é só acompanhamento: não pode derrubar a sincronização
  return { rev: account.rev, ok, novas: account.novas, rows: fresh.map(r => [r.chave, r.rev, r.doc]) };
}

// O navegador mede o que baixou de cada fonte e manda junto; serve só para acompanhar o consumo.
async function usage(list) {
  if (!Array.isArray(list)) return;
  const { SOURCES } = require('./_sources');
  for (const [source, via, bytes, count] of list.slice(0, 12).filter(Array.isArray)) {
    if (typeof source !== 'string' || !Object.hasOwn(SOURCES, source) || !['vercel', 'cloudflare'].includes(via) || !int(bytes) || !int(count) || count > 10000) continue;
    await db.query(`insert into uso values(to_char(now(), 'YYYY-MM'), $1, $2, $3, $4) on conflict(mes, fonte, via) do update set bytes = uso.bytes + excluded.bytes, paginas = least(uso.paginas::bigint + excluded.paginas, 2147483647)`, [source, via, bytes, count]);
  }
}

// Quem já está com a conversa aberta também recebe o que foi apagado há pouco.
const GONE = `apagada > now() - interval '1 hour'`;
// Conversa entre duas contas: só texto, some em 6 horas.
async function chat(me, other, after) {
  const id = /^\d{1,9}$/.test(other || '') ? +other : 0, since = /^\d{1,9}$/.test(after || '') ? +after : 0;
  await db.query('update mensagens set lida = true where para = $1 and de = $2 and not lida', [me, id]);
  // volta 20 números: duas mensagens simultâneas podem ser gravadas fora de ordem; a tela ignora as repetidas
  const rows = await db.query(`select id, de, texto, quando, apagada from (select m.id, m.de, m.texto, m.apagada is not null as apagada, extract(epoch from m.quando)::float8 as quando from mensagens m
    where ((m.de = $1 and m.para = $2) or (m.de = $2 and m.para = $1)) and (m.id > $3 or m.${GONE}) and ${FRESH} order by m.id desc limit 100) t order by id`, [me, id, Math.max(0, since - 20)]);
  return rows.map(m => ({ id: m.id, minha: m.de === me, texto: m.texto, quando: m.quando, apagada: m.apagada }));
}
// Cada um apaga só a própria; em conversa, a apagada deixa de contar como não lida.
async function erase(table, me, id) {
  if (!int(id)) throw db.fail('Mensagem inválida.', 400);
  await db.query(`update ${table} set texto = '', apagada = now()${table === 'mensagens' ? ', lida = true' : ''} where id = $1 and de = $2 and apagada is null${table === 'geral' ? ' and nome_antes is null' : ''}`, [id, me]);
  return { ok: true };
}
async function say(me, body) {
  if (body?.apagar != null) return erase('mensagens', me, body.apagar);
  const text = typeof body?.texto === 'string' ? body.texto.trim() : '';
  if (!text || text.length > 500) throw db.fail('Escreva de 1 a 500 caracteres.', 400);
  if (!int(body.para) || body.para === me) throw db.fail('Conta inválida.', 400);
  await limit('msg:' + me, 200);
  // quem se escondeu do Social só recebe resposta de quem ele mesmo chamou
  const [m] = await db.query(`insert into mensagens(de, para, texto) select $1::int, u.id, $3::text from usuarios u where u.id = $2::int
    and (u.aparece or exists(select 1 from mensagens m where m.de = u.id and m.para = $1::int and ${FRESH})) returning id, extract(epoch from quando)::float8 as quando`, [me, body.para, text]);
  if (!m) throw db.fail('Esta conta não recebe mensagens.', 404);
  await db.query(`delete from mensagens where quando < now() - interval '6 hours'`);
  return { id: m.id, minha: true, texto: text, quando: m.quando };
}

// Chat geral: todas as contas, mensagens permanentes. Abre com as 50 últimas; "antes" busca as mais antigas.
const NAME = `coalesce((select texto from geral where nome_antes is not null order by id desc limit 1), 'Chat geral')`;
const LINE = `g.id, g.de, g.texto, g.nome_antes, g.apagada is not null as apagada, extract(epoch from g.quando)::float8 as quando, u.nome, u.icone, u.foto_v`;
async function general(me, q) {
  const n = v => /^\d{1,9}$/.test(v || '') ? +v : 0, before = n(q.antes), since = n(q.desde);
  const rows = await db.query(`select * from (select ${LINE} from geral g join usuarios u on u.id = g.de where ${before ? 'g.id < $1' : `(g.id > $1 or g.${GONE})`} order by g.id desc limit ${since ? 100 : 50}) t order by id`, [before || Math.max(0, since - 20)]);
  if (!before && rows.length) await db.query('insert into geral_lida values($1, $2) on conflict(usuario) do update set ate = excluded.ate where geral_lida.ate < excluded.ate', [me, rows.at(-1).id]);
  return rows.map(r => ({ ...r, minha: r.de === me }));
}
async function sayAll(me, body) {
  if (body?.apagar != null) return erase('geral', me, body.apagar);
  if (body?.limpar === true) {
    await admin(me);
    const [m] = await db.query(`with n as (select ${NAME} as nome), d as (delete from geral), g as (insert into geral(de, texto, nome_antes, apagada) select $1::int, nome, nome, now() from n returning *) select ${LINE} from g join usuarios u on u.id = g.de`, [me]);
    return { ...m, minha: true };
  }
  const rename = body?.nome != null, text = rename ? (typeof body.nome === 'string' ? body.nome.replace(/\s+/g, ' ').trim() : '') : typeof body?.texto === 'string' ? body.texto.trim() : '';
  if (!text || text.length > (rename ? 30 : 500)) throw db.fail(rename ? 'O nome precisa ter de 1 a 30 caracteres.' : 'Escreva de 1 a 500 caracteres.', 400);
  await limit('geral:' + me, 200);
  const [m] = await db.query(`with g as (insert into geral(de, texto, nome_antes) select $1::int, $2::text, case when $3::boolean then ${NAME} end where not $3::boolean or ${NAME} <> $2::text returning *) select ${LINE} from g join usuarios u on u.id = g.de`, [me, text, rename]);
  if (!m) throw db.fail('O chat já tem este nome.', 400);
  return { ...m, minha: true };
}

async function photo(me, body) {
  let bytes = null;
  if (body?.data != null) {
    bytes = typeof body.data === 'string' && body.data.length < PHOTO * 1.4 ? Buffer.from(body.data, 'base64') : Buffer.alloc(0);
    if (!kind(bytes) || bytes.length > PHOTO) throw db.fail('Use uma imagem PNG, JPEG ou WebP.', 400);
  }
  await db.query(`update usuarios set foto = decode($2, 'base64'), foto_v = case when $2::text is null then 0 else (extract(epoch from now())::int) end where id = $1`, [me, bytes && bytes.toString('base64')]);
}

const self = async me => {
  const [u] = await db.query('select id, nome, icone, foto_v, aparece, mostra_online, exists(select 1 from admins where usuario = id) as admin from usuarios where id = $1', [me]);
  if (!u) throw db.fail('Esta conta não existe mais.', 401);
  return u;
};

const summary = async me => (await db.query(`select ${UNREAD} as novas, coalesce((select ate from geral_lida where usuario = $1::int), 0) as lida, ${NAME} as nome,
  (select u.nome || case when g.apagada is null then ': ' || left(g.texto, 80) else ' apagou uma mensagem' end from geral g join usuarios u on u.id = g.de where g.nome_antes is null order by g.id desc limit 1) as ultima`, [me]))[0];

// O login é um cookie assinado que vale 30 dias; isto corta quem foi removido e os logins de antes de uma troca de senha. Guarda a resposta por 5 minutos para não consultar o banco a cada página.
async function exists(me, since) {
  const hit = alive.get(me);
  if (hit?.until > Date.now() && since >= hit.from) return true;
  let row;
  try { [row] = await db.query('select coalesce(senha_em, 0) as desde from usuarios where id = $1', [me]); } catch { return true; } // banco fora do ar não derruba a leitura
  if (row) alive.set(me, { until: Date.now() + 300e3, from: row.desde });
  return !!row && since >= row.desde;
}
async function admin(me) {
  if (!(await self(me)).admin) throw db.fail('Só para quem administra.', 403);
}
async function manage(me, body) {
  await admin(me);
  if (!int(body?.id) || typeof body.nome !== 'string') throw db.fail('Conta inválida.', 400);
  if (body.codigo === true) {
    const { shown, saved } = newCode();
    const [c] = await db.query(`insert into codigos select id, $3, now() + interval '24 hours' from usuarios where id = $1 and nome = $2 and not exists(select 1 from admins where usuario = $1)
      on conflict(usuario) do update set codigo = excluded.codigo, ate = excluded.ate returning usuario`, [body.id, body.nome, saved]);
    if (!c) throw db.fail('Código não gerado: a conta não existe mais ou é de administrador.', 409);
    return { codigo: shown };
  }
  // nome e número precisam bater; quem administra não some por aqui
  const [u] = await db.query('delete from usuarios where id = $1 and nome = $2 and not exists(select 1 from admins where usuario = $1) returning nome', [body.id, body.nome]);
  if (!u) throw db.fail('Não removida: a conta não existe mais ou é de administrador.', 409);
  alive.delete(body.id);
  return u;
}

// Muda também o nome usado para entrar; histórico, conversas e login continuam, porque são ligados ao número da conta.
async function rename(me, text) {
  const { name, key, ok } = readName(typeof text === 'string' ? text : '');
  if (!ok || !clear(name)) throw db.fail(BAD_NAME, 400);
  const [u] = await db.query('update usuarios set nome = $2, chave = $3 where id = $1 and not exists(select 1 from usuarios where chave = $3 and id <> $1) returning id', [me, name, key])
    .catch(e => { if (e.code === '23505') return []; throw e; }); // duas pessoas pedindo o mesmo nome juntas
  if (!u) throw db.fail('Esse nome já existe. Escolha outro.', 409);
}

const routes = {
  'POST /api/sync': (me, q, body) => sync(me, body),
  'GET /api/me': me => self(me),
  'POST /api/me': async (me, q, body) => {
    const b = body || {}, flag = v => typeof v === 'boolean' ? v : null;
    if (b.nome != null) await rename(me, b.nome);
    if (b.icone != null && !ICONS.includes(b.icone)) throw db.fail('Ícone inválido.', 400);
    await db.query('update usuarios set icone = coalesce($2, icone), aparece = coalesce($3, aparece), mostra_online = coalesce($4, mostra_online) where id = $1', [me, b.icone ?? null, flag(b.aparece), flag(b.mostra_online)]);
    return self(me);
  },
  'POST /api/foto': async (me, q, body) => { await photo(me, body); return self(me); },
  'GET /api/chat': (me, q) => chat(me, q.u, q.desde),
  'POST /api/chat': (me, q, body) => say(me, body),
  'GET /api/geral': (me, q) => q.resumo ? summary(me) : general(me, q),
  'POST /api/geral': (me, q, body) => sayAll(me, body),
  'GET /api/social': async me => named((await db.query(`select ${PUBLIC}, l.chave as key, l.titulo as title, coalesce(r.n, 0) as novas from usuarios u
    left join (select m.de, count(*) filter (where not m.lida)::int as n from mensagens m where m.para = $1 and ${FRESH} group by m.de) r on r.de = u.id
    left join lateral (select chave, left(doc->'p'->>'title', 200) as titulo from leituras where usuario = u.id and u.aparece and lido is not null order by lido desc limit 1) l on true
    where u.aparece or r.de is not null order by visto nulls last, u.id limit 50`, [me])).map(u => ({ ...u, eu: u.id === me }))),
  'GET /api/perfil': async (me, q) => {
    const id = /^\d{1,9}$/.test(q.u || '') ? +q.u : 0;
    const [u] = await db.query(`select ${PUBLIC} from usuarios u where u.id = $1 and (u.aparece or u.id = $2)`, [id, me]);
    if (!u) throw db.fail('Perfil não encontrado.', 404);
    // só o mangá: capítulo e página ficam com quem leu
    const rows = await db.query(`select chave as key, left(doc->'p'->>'title', 200) as title from leituras where usuario = $1 and lido is not null order by lido desc limit 200`, [id]);
    return { ...u, lidos: named(rows) };
  },
  'GET /api/admin': async me => {
    await admin(me);
    return db.query(`select u.id, u.nome, u.icone, u.foto_v, extract(epoch from now() - u.visto)::int as visto, extract(epoch from u.criado)::float8 as criado,
      exists(select 1 from admins where usuario = u.id) as admin, (select count(*)::int from leituras where usuario = u.id and lido is not null) as lidos from usuarios u order by lower(u.nome), u.id`);
  },
  'POST /api/admin': (me, q, body) => manage(me, body),
  'GET /api/uso': () => db.query('select mes, fonte, via, bytes::float8 as bytes, paginas, round(bytes / 1024.0 / greatest(paginas, 1))::int as kb_por_pagina from uso order by mes desc, bytes desc limit 200'),
};

// Erro sem status é do banco ou do código: vai para o registro da Vercel, não para a tela.
const handle = (...args) => serve(...args).catch(e => {
  if (e.status) throw e;
  console.error(e);
  throw db.fail('Não deu para concluir agora. Tente de novo.', 502);
});

// Devolve false quando a rota não é daqui.
async function serve(req, res, path, me) {
  if (path === '/api/foto' && req.method === 'GET') {
    const id = /^\d{1,9}$/.test(req.query.u || '') ? +req.query.u : 0;
    const [r] = await db.query(`select encode(foto, 'base64') as foto from usuarios where id = $1 and foto is not null and (aparece or id = $2)`, [id, me]);
    if (!r) { res.status(404).json({ error: 'Sem foto.' }); return true; }
    const bytes = Buffer.from(r.foto, 'base64');
    res.setHeader('Content-Type', kind(bytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=2592000, immutable');
    res.status(200).send(bytes);
    return true;
  }
  const route = routes[`${req.method} ${path}`];
  if (!route) return false;
  res.status(200).json(await route(me, req.query, req.body));
  return true;
}

module.exports = { handle, exists };
