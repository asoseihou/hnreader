// node ferramentas/teste_perfis.js: contas, sessão, sincronização entre aparelhos, privacidade, foto e link das imagens.
const assert = require('assert'), fs = require('fs'), vm = require('vm'), crypto = require('crypto');
const { start } = require('./servidor_local');
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  process.env.LEITOR_PASSWORD = 'convite-de-teste';
  const { server, pg, url } = await start({ port: 0 });
  const form = (path, o, ip = '1.1.1.1') => fetch(url + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip }, body: new URLSearchParams(o) });
  const jar = r => r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  let net = 0; const create = (nome, senha = 'senha-longa-1', convite = 'convite-de-teste', ip = `1.1.1.${++net}`) => form('/api/auth?criar=1', { nome, senha, convite }, ip);
  const get = (path, cookie) => fetch(url + path, { headers: { cookie } });
  const send = (path, cookie, body) => fetch(url + path, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  // sem login, nada abre
  for (const p of ['/app.js', '/social.js', '/api/me', '/api/social', '/api/foto?u=1', '/page?source=mangadex&chapter=x&n=1']) assert.equal((await get(p, '')).status, 401, p);
  for (const p of ['/app.webmanifest', '/icone.png']) assert.equal((await get(p, '')).status, 200, p); // ícone e nome do app não pedem login
  assert.equal((await fetch(url + '/', { redirect: 'manual', headers: { accept: 'text/html' } })).headers.get('location'), '/api/auth');

  // contas
  assert.equal((await create('Ana', 'senha-longa-1', 'errado')).status, 401);
  assert.equal((await create('a b')).status, 400);
  assert.equal((await create('Ana', 'curta')).status, 400);
  const a = await create('Ana'); assert.equal(a.status, 303);
  assert.equal((await create('ANA')).status, 409);
  const ana = jar(a), beto = jar(await create('Beto'));
  assert.equal((await form('/api/auth', { nome: 'ana', senha: 'senha-longa-1' })).status, 303);
  assert.equal((await form('/api/auth', { nome: 'ana', senha: 'errada-mesmo' })).status, 401);
  assert.ok(!JSON.stringify((await pg.query('select * from usuarios')).rows).includes('senha-longa-1'));
  // ataques: letra russa igual à latina, pedido vindo de outro site, tentativas trocando de IPv6 na mesma rede, nome inexistente que responde mais rápido
  for (const n of ['\u0410na', '\u0391na']) assert.equal((await create(n)).status, 400, n);
  assert.equal((await create('\u1d2c\u207f\u1d43')).status, 409); const kana = await create('ルイス'); assert.equal(kana.status, 303);
  assert.equal((await send('/api/me', ana, { nome: '\u0410nna' })).status, 400);
  const outside = h => fetch(url + '/api/geral', { method: 'POST', headers: { cookie: ana, 'Content-Type': 'application/json', ...h }, body: '{"apagar":1}' }).then(r => r.status);
  assert.deepEqual(await Promise.all([{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://mal.exemplo' }, { 'sec-fetch-site': 'same-origin', origin: 'null' }, { origin: 'null' }, { origin: url }].map(outside)), [403, 403, 200, 200, 200]);
  let six; for (let i = 0; i < 31; i++) six = (await form('/api/auth', { nome: 'rede' + i, senha: 'x' }, `2001:db8:1:2:${i + 1}::1`)).status; assert.equal(six, 429);
  assert.equal((await form('/api/auth', { nome: 'outra', senha: 'x' }, '2001:db8:1:3::1')).status, 401);
  const slow = async nome => { const t = performance.now(); await form('/api/auth', { nome, senha: 'errada-1' }, '3.3.3.3'); return performance.now() - t; };
  { let real = 1e9, none = 1e9; for (let i = 0; i < 4; i++) { real = Math.min(real, await slow('kana' + 'x'.repeat(i))); none = Math.min(none, await slow('ルイス')); } assert.ok(real > none / 3, `nome inexistente responde rápido demais: ${real} x ${none}`); }
  for (const p of ['/capa?id=x', '/page?n=0']) assert.match((await get(p, ana)).headers.get('content-security-policy'), /sandbox/);
  await pg.query('delete from tentativas');
  // conta, chat, sincronização e filtros não abrem o catálogo; a busca abre, e os filtros prontos batem com ele
  const opened = () => !!require.cache[require.resolve('../api/_catalog')];
  for (const p of ['/api/me', '/api/geral', '/api/social']) assert.equal((await get(p, ana)).status, 200, p);
  assert.equal((await send('/api/sync', ana, { since: 0, rows: [] })).status, 200);
  const filters = await (await get('/api/facets', ana)).json(); assert.equal(opened(), false);
  assert.ok((await (await get('/api/search?q=berserk', ana)).json()).total > 0); assert.equal(opened(), true);
  assert.deepEqual(filters, require('../api/_catalog').facets());
  // sessão adulterada, vencida ou assinada com o convite não entra
  const [, id, exp, sig] = /leitor_auth=(\d+)\.(\d+)\.(\w+)/.exec(ana);
  const forge = (key, u, e) => `leitor_auth=${u}.${e}.${crypto.createHmac('sha256', key).update(`leitor:${u}.${e}`).digest('hex')}`;
  for (const c of [`leitor_auth=${+id + 1}.${exp}.${sig}`, forge('convite-de-teste', id, exp), forge(process.env.DATABASE_URL, id, 1000)]) assert.equal((await get('/api/me', c)).status, 401);
  // excesso de tentativas
  let last; for (let i = 0; i < 12; i++) last = (await form('/api/auth', { nome: 'beto', senha: 'chute-' + i }, '2.2.2.2')).status;
  assert.equal(last, 429); assert.equal((await form('/api/auth', { nome: 'beto', senha: 'senha-longa-1' }, '2.2.3.1')).status, 303, 'quem erra em uma rede não tranca o dono em outra');
  await pg.query("insert into tentativas values('nome:beto', 100)"); assert.equal((await form('/api/auth', { nome: 'beto', senha: 'x' }, '2.2.3.2')).status, 429, 'teto por nome'); await pg.query('delete from tentativas');
  // limite de contas
  await pg.query("insert into usuarios(nome, chave, senha) select 'cheio' || i, 'cheio' || i, 'x' from generate_series(1, 60) i");
  assert.equal((await create('Sobra')).status, 403); assert.equal((await create('Ana')).status, 409); await pg.query("delete from usuarios where chave like 'cheio%'");

  // cada aparelho é um navegador de mentira rodando static/web.js
  const code = fs.readFileSync(__dirname + '/../static/web.js', 'utf8');
  function device(cookie, stored = {}, vendor = 'Google Inc.') {
    const box = new Map(Object.entries(stored)), uid = /leitor_web=(\d+)/.exec(cookie)[1], hide = [];
    const node = () => ({ append() {} });
    const w = { console, setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return t; }, clearTimeout, URL, URLSearchParams, Date, JSON, Math, location: { hash: '#/x', origin: url }, route() {},
      localStorage: { getItem: k => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: k => box.delete(k) },
      document: { cookie: 'leitor_web=' + uid, visibilityState: 'visible', addEventListener: (n, f) => hide.push(f), head: node(), createElement: node }, addEventListener() {}, offline: false,
      call: async (path, o = {}) => { if (w.offline) throw Error('sem rede'); const r = await fetch(url + path, { ...o, headers: { ...o.headers, cookie } }), v = await r.json(); if (!r.ok) throw Error(v.error); return v; } };
    w.navigator = { vendor }; w.PerformanceObserver = class { constructor(f) { w.measure = list => f({ getEntries: () => list }); } observe() {} };
    w.window = w; vm.runInNewContext(code, w);
    assert.ok(!('count' in w) && !('sync' in w), 'web.js não pode criar nomes globais');
    const data = () => JSON.parse(box.get('leitor_dados:' + uid) || '{}');
    const readTo = (key, canon, n, pages = 20, title = 'Título') => { for (let i = 0; i < n; i++) w.WEB['POST /api/progress']({ key, canon, chapter: canon, first: i, page: i, pages, title, label: canon, source: 'mangadex', lang: 'en' }); };
    return { w, box, data, readTo, sync: () => w.WEB.sync(), list: (id, list) => w.WEB['POST /api/list']({ id, list }) };
  }
  const old = { list: { 2: { list: 'lendo', added: 100 } }, prog: { 'mal:2': { key: 'mal:2', canon: 'n:1', page: 4, pages: 20, updated: 100, title: 'Berserk' } }, seen: { 'mal:2': { 'n:1': { 0: '2026-01-01', 1: '2026-01-01', 2: '2026-01-02' } } }, done: { 'mal:2': { 'n:0': '' } } };
  const pc = device(ana, { leitor_dados: JSON.stringify(old) }), cel = device(ana);
  assert.ok(!pc.box.has('leitor_dados') && pc.box.has('leitor_dados_antigo'));
  await pc.sync(); await cel.sync();
  for (const k of ['list', 'prog', 'done', 'seen']) for (const id in old[k]) assert.deepEqual(k === 'list' ? cel.data()[k][id].list : cel.data()[k][id], k === 'list' ? 'lendo' : old[k][id], k);
  // leitura nos dois ao mesmo tempo, sem rede: soma, e vale a posição mais recente
  pc.readTo('mal:2', 'n:2', 20); await wait(20); cel.readTo('mal:2', 'n:3', 5);
  await Promise.all([pc.sync(), cel.sync()]); await pc.sync(); await cel.sync(); await pc.sync();
  for (const d of [pc, cel]) { const x = d.data(); assert.equal(x.prog['mal:2'].canon, 'n:3'); assert.equal(Object.keys(x.seen['mal:2']['n:2']).length, 20); assert.equal(Object.keys(x.seen['mal:2']['n:3']).length, 5); assert.ok('n:2' in x.done['mal:2'] && 'n:0' in x.done['mal:2']); }
  // tirar da lista e desmarcar também passam para o outro aparelho, sem voltar
  await cel.list(2, ''); await cel.sync(); await pc.sync(); await cel.sync();
  assert.ok(!pc.data().list[2] && !cel.data().list[2]);
  await pc.list(13, 'quero'); await pc.sync(); await cel.sync(); assert.equal(cel.data().list[13].list, 'quero');
  await cel.w.WEB['POST /api/read']({ key: 'mal:2', marks: [] }); await cel.sync(); await pc.sync(); assert.ok(!('n:0' in (pc.data().done['mal:2'] || {})));
  await pc.w.WEB['POST /api/goal']({ pages: 30 }); await pc.sync(); await cel.sync(); assert.equal(cel.data().goal, 30);
  // aviso visto ou apagado em um aparelho vale no outro, e apagar vence ver
  pc.w.WEB.mark(['r1', 'r2'], 1); cel.w.WEB.mark(['r2', 'r3'], 2); await Promise.all([pc.sync(), cel.sync()]); await pc.sync(); await cel.sync();
  for (const d of [pc, cel]) { assert.deepEqual(d.w.WEB.marks(1).sort().join(), 'r1,r2,r3'); assert.equal(d.w.WEB.marks(2).sort().join(), 'r2,r3'); }
  const news = d => { const x = d.data(); x.news = { 'mal:2': [{ chapter: 'c-' + Math.random(), canon: 'n:50', label: 'Cap. 50', lang: 'en', source: 'mangadex', found: 1 }] }; d.box.set('leitor_dados:' + id, JSON.stringify(x)); };
  const rows = async d => { d.w.titles = null; return (await d.w.WEB['GET /api/news'](new URLSearchParams())).rows.length; };
  news(pc); news(cel); assert.equal(await rows(cel), 1);
  await pc.w.WEB['POST /api/news']({ clear: true }); await pc.sync(); await cel.sync(); assert.equal(await rows(cel), 0);
  // apagar o histórico: some do outro aparelho e do perfil, a estante fica, e só volta o que for lido depois
  await pc.list(30, 'lendo'); pc.readTo('mal:30', 'n:1', 20); pc.readTo('mal:31', 'n:1', 5); await pc.sync(); await cel.sync();
  cel.w.offline = true; cel.readTo('mal:30', 'n:2', 4); cel.w.offline = false; await wait(20); // leitura antiga ainda não enviada
  await pc.w.WEB['POST /api/history']({ key: 'mal:30' }); await cel.sync(); await pc.sync();
  for (const d of [pc, cel]) { const x = d.data(); assert.ok(!x.prog['mal:30'] && !x.seen['mal:30'] && !x.done['mal:30']); assert.equal(x.list[30].list, 'lendo'); assert.ok(x.prog['mal:31']); }
  assert.ok(!JSON.stringify((await pg.query("select doc from leituras where chave = 'mal:30'")).rows).includes('n:1'));
  await wait(20); cel.readTo('mal:30', 'n:3', 2); await cel.sync(); await pc.sync();
  assert.equal(pc.data().prog['mal:30'].canon, 'n:3'); assert.ok(!pc.data().seen['mal:30']['n:1']);
  { const id2 = jar(await create('Clara')), x = device(id2), y = device(id2); for (const n of [40, 41]) x.readTo('mal:' + n, 'n:1', 3); await x.sync(); await y.sync();
    await y.w.WEB['POST /api/history']({}); await x.sync(); assert.equal(Object.keys(x.data().prog).length, 0);
    assert.equal((await (await get('/api/perfil?u=' + /leitor_web=(\d+)/.exec(id2)[1], ana)).json()).lidos.length, 0); }
  await pc.w.WEB['POST /api/history']({ key: 'mal:30' }); await pc.w.WEB['POST /api/history']({ key: 'mal:31' }); await pc.list(30, ''); await pc.sync(); await cel.sync();
  // sem rede nada se perde
  cel.w.offline = true; cel.readTo('ext:mangadex:abc', 'n:1', 3, 3, 'Fora do catálogo'); await assert.rejects(cel.sync()); cel.w.offline = false; await cel.sync(); await pc.sync();
  assert.equal(pc.data().prog['ext:mangadex:abc'].title, 'Fora do catálogo');
  // parado, não grava de novo
  const rev = async () => (await pg.query('select rev from usuarios where id = $1', [id])).rows[0].rev, r0 = await rev();
  await pc.sync(); await cel.sync(); assert.equal(await rev(), r0);
  // muitos títulos de uma vez
  const big = device(beto); for (let i = 1; i <= 500; i++) await big.list(i, 'quero'); await big.sync();
  const big2 = device(beto); await big2.sync(); assert.equal(Object.keys(big2.data().list).length, 500);

  // Social e privacidade
  const me = async c => (await get('/api/me', c)).json(), social = async c => (await get('/api/social', c)).json();
  let s = await social(beto); const row = s.find(u => u.nome === 'Ana');
  assert.equal(row.title, 'Fora do catálogo'); assert.ok(row.visto < 60);
  const profile = await (await get('/api/perfil?u=' + id, beto)).json();
  assert.deepEqual(profile.lidos.map(r => r.key), ['ext:mangadex:abc', 'mal:2']);
  assert.ok(!/n:\d|canon|page|senha|"p"/.test(JSON.stringify(profile)), 'capítulo não aparece para os outros');
  await send('/api/me', ana, { mostra_online: false }); assert.equal((await social(beto)).find(u => u.nome === 'Ana').visto, null);
  await send('/api/me', ana, { aparece: false }); assert.ok(!(await social(beto)).some(u => u.nome === 'Ana'));
  assert.equal((await get('/api/perfil?u=' + id, beto)).status, 404); assert.equal((await get('/api/perfil?u=' + id, ana)).status, 200);
  await send('/api/me', ana, { aparece: true });
  assert.equal((await send('/api/me', ana, { icone: 'lua' })).status, 200); assert.equal((await me(ana)).icone, 'lua');
  assert.equal((await send('/api/me', ana, { icone: '<b>' })).status, 400);

  // conversa: só os dois veem, aviso de não lida, e some em 6 horas
  const bid = +/leitor_web=(\d+)/.exec(beto)[1], talk = async (c, u, d = 0) => (await get(`/api/chat?u=${u}&desde=${d}`, c)).json(), novas = async c => (await (await send('/api/sync', c, { since: 0, rows: [] })).json()).novas;
  const dora = jar(await create('Dora'));
  assert.equal((await send('/api/chat', ana, { para: bid, texto: ' <b>oi</b> ' })).status, 200);
  assert.equal(await novas(beto), 1); assert.equal((await social(beto)).find(u => u.nome === 'Ana').novas, 1); assert.equal(await novas(dora), 0);
  assert.deepEqual((await talk(beto, id)).map(m => [m.texto, m.minha]), [['<b>oi</b>', false]]); assert.equal(await novas(beto), 0);
  assert.equal((await talk(dora, id)).length, 0); assert.equal((await talk(dora, bid)).length, 0); assert.equal((await get('/api/chat?u=1', '')).status, 401);
  for (const b of [{ para: bid, texto: '' }, { para: bid, texto: 'x'.repeat(501) }, { para: +id, texto: 'eu' }, { para: 'x', texto: 'a' }]) assert.equal((await send('/api/chat', ana, b)).status, 400);
  assert.equal((await send('/api/chat', ana, { para: 99999, texto: 'a' })).status, 404);
  await send('/api/me', beto, { aparece: false }); assert.equal((await send('/api/chat', dora, { para: bid, texto: 'a' })).status, 404); // escondido
  assert.equal((await send('/api/chat', beto, { para: +id, texto: 'Já leu o capítulo? Não, amanhã 進撃 😀' })).status, 200); assert.equal((await talk(ana, bid)).at(-1).texto, 'Já leu o capítulo? Não, amanhã 進撃 😀'); assert.equal((await send('/api/chat', ana, { para: bid, texto: 'ok' })).status, 200);
  assert.ok((await social(ana)).some(u => u.nome === 'Beto')); await send('/api/me', beto, { aparece: true });
  await pg.query("update mensagens set quando = now() - interval '7 hours'"); assert.equal((await talk(ana, bid)).length, 0); assert.equal(await novas(beto), 0);
  await send('/api/chat', ana, { para: bid, texto: 'nova' }); assert.equal((await pg.query('select count(*)::int n from mensagens')).rows[0].n, 1);

  // chat geral: todos leem, fica guardado, não lidas até 10, cada um apaga só a sua, e o nome muda para todos
  const room = async (c, q = '') => (await get('/api/geral' + q, c)).json(), sum = async c => (await get('/api/geral?resumo=1', c)).json();
  assert.equal((await get('/api/geral', '')).status, 401); assert.deepEqual(await room(ana), []); assert.equal((await sum(ana)).nome, 'Chat geral');
  const base = await novas(beto), said = await (await send('/api/geral', ana, { texto: 'Olá, é o geral' })).json(); assert.equal(said.nome, 'Ana');
  assert.equal(await novas(beto), base + 1); assert.equal((await sum(beto)).ultima, 'Ana: Olá, é o geral'); assert.equal((await sum(ana)).novas, 0);
  assert.equal((await room(beto))[0].minha, false); assert.equal((await sum(beto)).novas, 0);
  await send('/api/geral', beto, { apagar: said.id }); assert.equal((await room(ana)).length, 1);
  for (const b of [{ texto: '' }, { texto: 'x'.repeat(501) }, { nome: ' ' }, { nome: 'x'.repeat(31) }, { nome: 'Chat geral' }, { nome: 5 }, { apagar: 'x' }]) assert.equal((await send('/api/geral', ana, b)).status, 400);
  const named = await (await send('/api/geral', beto, { nome: ' Chat  global ' })).json(); assert.deepEqual([named.nome, named.nome_antes, named.texto], ['Beto', 'Chat geral', 'Chat global']);
  assert.equal((await sum(ana)).nome, 'Chat global'); assert.equal((await sum(ana)).novas, 0); await send('/api/geral', beto, { apagar: named.id }); assert.equal((await sum(ana)).nome, 'Chat global');
  await pg.query("update geral set quando = now() - interval '400 days'"); assert.equal((await room(ana)).length, 2); // permanente
  await pg.query(`insert into geral(de, texto) select ${bid}, 'm' || i from generate_series(1, 60) i`); assert.equal((await sum(ana)).novas, 10);
  { const last = await room(ana), old = await room(ana, '?antes=' + last[0].id); assert.equal(last.length, 50); assert.equal(old.length, 12); assert.equal(old.at(-1).id, last[0].id - 1); assert.equal(last.at(-1).texto, 'm60'); }
  // apagar tira o texto do banco e deixa só o aviso, para todos e também para quem já estava com o chat aberto
  await send('/api/geral', ana, { apagar: said.id });
  for (const q of ['?antes=30', '?desde=62']) { const m = (await room(beto, q)).find(m => m.id === said.id); assert.deepEqual([m.texto, m.apagada, m.minha], ['', true, false], q); }
  assert.ok((await room(beto)).every(m => m.id === said.id || m.apagada === false));
  { const x = await (await send('/api/geral', beto, { texto: 'ops' })).json(); await send('/api/geral', beto, { apagar: x.id }); assert.equal((await sum(ana)).ultima, 'Beto apagou uma mensagem'); assert.equal((await sum(ana)).novas, 0, 'apagada não é novidade'); }
  { // conversa: só quem escreveu apaga, e deixa de contar como não lida
    const x = await (await send('/api/chat', ana, { para: bid, texto: 'segredo' })).json(), n = await novas(beto);
    await send('/api/chat', beto, { apagar: x.id }); assert.equal((await talk(ana, bid)).at(-1).texto, 'segredo'); assert.equal((await send('/api/chat', ana, { apagar: 'x' })).status, 400);
    await send('/api/chat', ana, { apagar: x.id }); assert.equal(await novas(beto), n - 1);
    const m = (await talk(beto, id, 9999)).find(m => m.id === x.id); assert.deepEqual([m.texto, m.apagada], ['', true]); assert.ok(!JSON.stringify((await pg.query('select * from mensagens')).rows).includes('segredo'));
  }
  assert.equal((await sum(jar(await create('Eva')))).novas, 0); // conta nova não recebe o passado como novidade

  // foto: só imagem pequena
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal((await send('/api/foto', ana, { data: Buffer.from('<svg onload=alert(1)>').toString('base64') })).status, 400);
  assert.equal((await send('/api/foto', ana, { data: Buffer.concat([Buffer.from(png, 'base64'), Buffer.alloc(50000)]).toString('base64') })).status, 400);
  const u = await (await send('/api/foto', ana, { data: png })).json(); assert.ok(u.foto_v > 0);
  const f = await get(`/api/foto?u=${id}&v=${u.foto_v}`, beto); assert.equal(f.headers.get('content-type'), 'image/png'); assert.equal(Buffer.from(await f.arrayBuffer()).toString('base64'), png);
  assert.equal((await (await send('/api/foto', ana, { data: null })).json()).foto_v, 0); assert.equal((await get('/api/foto?u=' + id, beto)).status, 404);
  // pedidos malformados
  for (const b of [{}, { since: 0, rows: [['local:x', 0, {}]] }, { since: 0, rows: [['mal:1', -1, {}]] }, { since: 0, rows: Array(201).fill(['mal:1', 0, {}]) }]) assert.equal((await send('/api/sync', ana, b)).status, 400);
  // consumo
  await send('/api/sync', ana, { since: 0, rows: [], uso: [['mangadex', 'cloudflare', 1024000, 10], ['x y', 'vercel', 1, 1]] });
  assert.deepEqual((await (await get('/api/uso', ana)).json()).map(r => [r.fonte, r.paginas, r.kb_por_pagina]), [['mangadex', 10, 100]]);
  { // o Safari não informa o tamanho: a página conta uma vez, pela média; no Chrome tudo zero é falha, e cache nunca conta
    const page = (q, transferSize = 0, encodedBodySize = 0, responseStatus = 0) => ({ name: 'https://img.exemplo/?' + q, transferSize, encodedBodySize, responseStatus });
    const list = [page('c=a&n=1&src=mangapill'), page('c=a&n=1&src=mangapill'), page('c=a&n=2&src=mangapill'), page('c=b&n=1&eco=1'), page('c=k&n=1&src=mangakatana', 320, 90000), page('c=k&n=2&src=mangakatana', 0, 90000), page('c=k&n=3&src=mangakatana', 500, 200, 502), page('x=1'), page('c=w&n=1&src=weebcentral', 50300, 50000)];
    const total = async () => Object.fromEntries((await (await get('/api/uso', ana)).json()).map(r => [r.fonte, [r.bytes, r.paginas]]));
    const chrome = device(ana), iphone = device(ana, {}, 'Apple Computer, Inc.');
    chrome.w.measure(list); await chrome.sync(); assert.deepEqual(await total(), { mangadex: [1024000, 10], weebcentral: [50300, 1] });
    iphone.w.measure(list); await iphone.sync(); assert.deepEqual(await total(), { mangadex: [1244000, 11], weebcentral: [100600, 2], mangapill: [530000, 2] });
  }

  // servidor de imagens: link do site abre; adulterado, vencido ou sem assinatura não
  process.env.IMG_URL = 'https://img.example'; process.env.IMG_KEY = 'chave-de-teste';
  const chapter = '0b1c2d3e-0000-4000-8000-000000000001', link = require('../api/_images').link(chapter).img;
  const worker = (await import('data:text/javascript;base64,' + fs.readFileSync(__dirname + '/../cloudflare/imagens.js').toString('base64'))).default;
  const real = globalThis.fetch, asked = []; let reply = { baseUrl: 'https://uploads.mangadex.org', chapter: { hash: 'h', data: ['a.png'], dataSaver: ['a.jpg'] } };
  globalThis.fetch = async u => { asked.push(String(u)); return String(u).includes('/at-home/') ? Response.json(reply) : new Response('img', { headers: { 'content-type': 'image/png' } }); };
  const ask = (u, env = { IMG_KEY: 'chave-de-teste' }) => worker.fetch(new Request(u), env, { waitUntil() {} });
  assert.equal(await (await ask(link + '&n=1')).text(), 'img'); assert.equal(asked.at(-1), 'https://uploads.mangadex.org/data/h/a.png');
  await ask(link + '&n=1&eco=1'); assert.equal(asked.at(-1), 'https://uploads.mangadex.org/data-saver/h/a.jpg'); assert.equal(asked.filter(u => u.includes('at-home')).length, 1);
  assert.equal((await ask(link + '&n=9')).status, 404); assert.equal((await ask(link + '&n=1', {})).status, 403);
  assert.equal((await ask(link.replace('000001', '000002') + '&n=1')).status, 403); assert.equal((await ask(link.replace(/e=\d+/, 'e=1000000000') + '&n=1')).status, 403);
  reply = { ...reply, baseUrl: 'https://outro.example' }; const other = require('../api/_images').link(chapter.replace('01', '09')).img; assert.equal((await ask(other + '&n=1')).status, 502);
  globalThis.fetch = real;

  // backup volta igual em um banco vazio, e nunca por cima de contas
  await send('/api/foto', ana, { data: png });
  const { dump, restore } = require('./backup_banco'), copy = JSON.parse(JSON.stringify(await dump()));
  await assert.rejects(restore(copy), /já tem contas/);
  await pg.exec('truncate usuarios, leituras, uso restart identity cascade'); await restore(copy);
  assert.deepEqual(await dump(), copy); assert.equal((await me(ana)).nome, 'Ana'); assert.equal((await create('Nova')).status, 303);

  // abuso: ninguém enche o banco dos outros, e erro interno não vaza detalhes
  const mau = jar(await create('Mau')), mauId = +/leitor_web=(\d+)/.exec(mau)[1];
  const push = rows => send('/api/sync', mau, { since: 0, rows }).then(async r => [r.status, await r.json()]);
  await pg.query("insert into leituras select $1, 'mal:' || n, '{}', null, 1 from generate_series(1, 5000) n", [mauId]);
  assert.deepEqual((await push([['mal:900001', 1, { a: 1 }]]))[1].ok, [], 'título novo acima do limite, com versão inventada');
  assert.deepEqual((await push([['mal:5', 1, { a: 1 }]]))[1].ok, ['mal:5'], 'o que já existe continua gravando');
  await pg.query("delete from leituras where usuario = $1", [mauId]);
  await pg.query("insert into leituras select $1, 'mal:' || n, jsonb_build_object('a', (select string_agg(md5(random()::text || n || k), '') from generate_series(1, 4000) k)), null, 1 from generate_series(1, 160) n", [mauId]);
  assert.deepEqual((await push([['mal:900001', 0, { a: 1 }]]))[1].ok, [], 'espaço por conta');
  assert.deepEqual((await push([]))[0], 200);
  for (const r of [await send('/api/geral', mau, { texto: 'a\u0000b' }), await send('/api/sync', mau, { since: 0, rows: [null] }), await send('/api/sync', mau, { since: 0, rows: [], uso: [null, 3] })])
    assert.ok(!/invalid|unicode|iterable|undefined|null|syntax/i.test(await r.text()), 'erro interno vazou');
  await pg.query('delete from leituras where usuario = $1', [mauId]);
  await push([['ext:fonte:t', 0, { p: { updated: 9, title: 'x'.repeat(5000) } }]]);
  assert.ok((await (await get('/api/perfil?u=' + mauId, ana)).json()).lidos[0].title.length <= 200); assert.ok((await (await get('/api/social', ana)).json()).find(u => u.id === mauId).title.length <= 200);
  await pg.query('delete from usuarios where id = $1', [mauId]);

  // administrar: só quem está em admins; remover leva tudo junto e corta o acesso
  const adm = async (c, b) => b ? send('/api/admin', c, b) : get('/api/admin', c), leo = jar(await create('Leo')), leoId = +/leitor_web=(\d+)/.exec(leo)[1];
  await send('/api/geral', leo, { texto: 'vou sair' }); await send('/api/chat', leo, { para: +id, texto: 'tchau' }); await send('/api/sync', leo, { since: 0, rows: [['mal:2', 0, { p: { updated: 5 } }]] });
  assert.equal((await adm(ana)).status, 403); assert.equal((await adm(ana, { id: leoId, nome: 'Leo' })).status, 403); assert.equal((await me(ana)).admin, false);
  await pg.query("insert into admins select id from usuarios where nome = 'Ana'"); assert.equal((await me(ana)).admin, true);
  // limpar o chat geral: só quem administra; somem mensagens e avisos, e o nome fica
  assert.equal((await send('/api/geral', beto, { limpar: true })).status, 403); assert.ok((await room(beto)).length > 1);
  { const m = await (await send('/api/geral', ana, { limpar: true })).json(), left = await room(beto); assert.deepEqual([left.length, left[0].id, left[0].apagada, !!left[0].nome_antes], [1, m.id, true, true]); }
  { const s = await sum(beto); assert.deepEqual([s.nome, s.ultima, s.novas], ['Chat global', null, 0]); }
  await send('/api/geral', beto, { texto: 'recomeço' }); assert.equal((await sum(ana)).novas, 1); assert.equal((await room(ana)).length, 2);
  assert.ok((await (await adm(ana)).json()).some(u => u.nome === 'Leo' && u.lidos === 1)); assert.equal((await adm(leo)).status, 403);
  assert.equal((await adm(ana, { id: leoId, nome: 'Beto' })).status, 409); assert.equal((await adm(ana, { id: +id, nome: 'Ana' })).status, 409); assert.equal((await adm(ana, { id: 'x', nome: 'Leo' })).status, 400);
  assert.equal((await adm(ana, { id: leoId, nome: 'Leo' })).status, 200);
  for (const t of ["geral where texto = 'vou sair'", "mensagens where texto = 'tchau'", `leituras where usuario = ${leoId}`]) assert.equal((await pg.query('select 1 from ' + t)).rows.length, 0, t);
  for (const p of ['/api/me', '/api/sources', '/api/social']) { const r = await get(p, leo); assert.equal(r.status, 401, p); assert.ok(r.headers.getSetCookie().every(c => c.includes('Max-Age=0'))); }
  assert.equal((await create('Leo')).status, 303);

  // mudar o próprio nome: vale para entrar, não repete e não mexe no resto
  const noa = jar(await create('Noa')), noaId = +/leitor_web=(\d+)/.exec(noa)[1], call = async nome => { const r = await send('/api/me', noa, { nome }); return [r.status, await r.json()]; };
  for (const bad of ['ab', 'tem espaço', 'x'.repeat(17), '<b>oi</b>', '', 5, ['Ana'], {}]) assert.equal((await call(bad))[0], 400, String(bad));
  assert.equal((await call('ANA'))[0], 409, 'nome de outra pessoa'); assert.equal((await me(noa)).nome, 'Noa');
  assert.equal((await call('NOA'))[1].nome, 'NOA'); await send('/api/geral', noa, { texto: 'antes' });
  const [okName, now] = await call(' Noêmia '); assert.equal(okName, 200); assert.equal(now.nome, 'Noêmia'); assert.equal(now.id, noaId);
  assert.ok((await (await get('/api/geral', ana)).text()).includes('Noêmia'), 'mensagens antigas com o nome novo');
  assert.equal((await form('/api/auth', { nome: 'Noa', senha: 'senha-longa-1' }, '9.9.7.1')).status, 401); assert.equal((await form('/api/auth', { nome: 'noêmia', senha: 'senha-longa-1' }, '9.9.7.1')).status, 303);
  const noa2 = jar(await create('Noa')); // o nome antigo fica livre
  const race = await Promise.all([noa, noa2].map(c => send('/api/me', c, { nome: 'Igual' }))); assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
  await pg.query("delete from usuarios where chave in ('igual', 'noa', 'noêmia')");

  // esqueci a senha: código de quem administra, uma vez só, e os logins antigos caem
  const lia = jar(await create('Lia')), liaId = +/leitor_web=(\d+)/.exec(lia)[1], reset = (nome, codigo, senha, ip = '9.9.9.1') => form('/api/auth?esqueci=1', { nome, codigo, senha }, ip);
  await send('/api/sync', lia, { since: 0, rows: [['mal:2', 0, { p: { updated: 5 } }]] });
  const ask4 = async (c, id, nome) => { const r = await send('/api/admin', c, { id, nome, codigo: true }); return [r.status, (await r.json()).codigo]; };
  assert.equal((await ask4(lia, liaId, 'Lia'))[0], 403); assert.equal((await ask4(ana, +id, 'Ana'))[0], 409, 'conta de administrador'); assert.equal((await ask4(ana, liaId, 'Beto'))[0], 409);
  const [, first] = await ask4(ana, liaId, 'Lia'), [, codeNow] = await ask4(ana, liaId, 'Lia'); assert.match(codeNow, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.ok(!JSON.stringify((await pg.query('select * from codigos')).rows).includes(codeNow.replace('-', '')), 'código legível no banco');
  assert.equal((await reset('Lia', first, 'senha-nova-22')).status, 401, 'código substituído'); assert.equal((await reset('Beto', codeNow, 'senha-nova-22')).status, 401, 'código de outra pessoa');
  assert.equal((await reset('Lia', codeNow, 'curta')).status, 400); assert.equal((await reset('Lia', '', 'senha-nova-22')).status, 401);
  await pg.query("update codigos set ate = now() - interval '1 second'"); assert.equal((await reset('Lia', codeNow, 'senha-nova-22')).status, 401, 'código vencido'); await pg.query("update codigos set ate = now() + interval '1 hour'");
  assert.equal((await get('/api/me', lia)).status, 200); await wait(1100);
  const both = await Promise.all([1, 2].map(() => reset('lia', ' ' + codeNow.toLowerCase() + ' ', 'senha-nova-22'))); assert.deepEqual(both.map(r => r.status).sort(), [303, 401], 'código usado duas vezes');
  const lia2 = jar(both.find(r => r.status === 303)); assert.equal((await get('/api/me', lia2)).status, 200); assert.equal((await get('/api/me', lia)).status, 401, 'login antigo');
  assert.equal((await get('/api/me', 'leitor_auth=1.99999999999.x; ' + lia)).status, 401, 'cookie falso na frente não revive login antigo');
  assert.equal((await form('/api/auth', { nome: 'Lia', senha: 'senha-longa-1' }, '9.9.9.2')).status, 401); assert.equal((await form('/api/auth', { nome: 'Lia', senha: 'senha-nova-22' }, '9.9.9.2')).status, 303);
  assert.equal((await pg.query('select 1 from leituras where usuario = $1', [liaId])).rows.length, 1, 'histórico continua'); assert.equal((await get('/api/me', ana)).status, 200);
  let many; for (let i = 0; i < 12; i++) many = (await reset('Lia', 'ERRADO' + i, 'senha-nova-22', '9.9.8.1')).status; assert.equal(many, 429);

  // contagem de uso: número absurdo ou fonte inventada não entra, e a soma cheia não derruba a sincronização de ninguém
  const use = (c, uso) => send('/api/sync', c, { since: 0, rows: [], uso }).then(r => r.status);
  assert.equal(await use(beto, [['mangadex', 'vercel', 0, 2 ** 31 - 1], ['inventada', 'vercel', 1, 1]]), 200);
  await pg.query("insert into uso values(to_char(now(), 'YYYY-MM'), 'mangadex', 'vercel', 0, 2147483647) on conflict(mes, fonte, via) do update set paginas = 2147483647");
  assert.equal(await use(ana, [['mangadex', 'vercel', 10, 1]]), 200); assert.equal((await pg.query("select 1 from uso where fonte = 'inventada'")).rows.length, 0);
  // escondido: quem recebeu mensagem dele o vê, sem leitura, horário nem ordem que denuncie
  await send('/api/me', lia2, { aparece: false }); assert.equal((await send('/api/chat', lia2, { para: +id, texto: 'oi' })).status, 200);
  const hid = (await (await get('/api/social', ana)).json()).find(u => u.id === liaId); assert.ok(hid && hid.visto == null && !hid.key && !hid.title, JSON.stringify(hid));
  // aba antiga com a conta de outra pessoa, e chave que o servidor recusa
  assert.equal((await send('/api/sync', beto, { conta: +id, since: 0, rows: [] })).status, 409);
  const odd = device(ana); await odd.sync(); assert.equal(odd.w.WEB.strayed(), false);
  odd.readTo('ext:MangaPill:1', 'n:1', 1); odd.readTo('mal:5.0', 'n:1', 1); odd.readTo('mal:9', 'n:1', 1); await odd.sync();
  assert.equal((await pg.query("select 1 from leituras where usuario = $1 and chave = 'mal:9'", [+id])).rows.length, 1); assert.equal(odd.w.WEB.unsent(), true, 'leitura que nunca sobe pede confirmação antes de sumir');
  for (const key of ['ext:MangaPill:1', 'mal:5.0']) await odd.w.WEB['POST /api/history']({ key }); assert.equal(odd.w.WEB.unsent(), false, 'depois de apagada, não avisa mais');
  // um registro que o banco não aceita (emoji cortado, caractere nulo) ou grande demais não trava os outros
  { const gil = jar(await create('Gil')), g = device(gil), kept = async () => (await pg.query("select chave, doc from leituras where usuario = $1 order by chave", [+/leitor_web=(\d+)/.exec(gil)[1]])).rows;
    g.readTo('mal:1', 't:fim \ud83d', 2, 3, 'a\u0000b \\u0000 \ud83d\ude00'); g.readTo('mal:2', 'n:1', 2); g.readTo('ext:mangadex:\ud83d', 'n:1', 1); await g.sync();
    assert.deepEqual((await kept()).map(r => r.chave), ['mal:1', 'mal:2']); assert.equal((await kept())[0].doc.p.title, 'ab \\u0000 \ud83d\ude00'); await g.w.WEB['POST /api/history']({ key: 'ext:mangadex:\ud83d' }); assert.equal(g.w.WEB.unsent(), false);
    g.readTo('mal:3', 'n:1', 1, 3, 'x'.repeat(160000)); g.readTo('mal:4', 'n:1', 1); await g.sync();
    assert.deepEqual((await kept()).map(r => r.chave), ['mal:1', 'mal:2', 'mal:4']); assert.equal(g.w.WEB.unsent(), true, 'o que não subiu não pode ser apagado ao sair');
    // vários grandes na frente da fila também não
    const f = device(gil); for (let i = 50; i < 55; i++) f.readTo('mal:' + i, 'n:1', 1, 3, 'x'.repeat(160000)); f.readTo('mal:60', 'n:1', 1); await f.sync(); assert.equal((await kept()).at(-1).chave, 'mal:60'); assert.equal(f.w.WEB.unsent(), true);
    // fonte que responde 401 não tira a pessoa da conta
    { const src = require('../api/_sources'), real = src.detail; src.detail = async () => { throw Object.assign(Error('fonte'), { status: 401 }); };
      const r = await get('/api/ext?source=mangadex&id=x', gil); src.detail = real; assert.equal(r.status, 502); assert.equal(r.headers.get('set-cookie'), null); }
    g.box.set('leitor', '{"modes":{"mal:1":"scroll"},"mode":"double"}'); g.box.set('leitor_dados_antigo', '{}');
    // resposta que chega depois de sair da conta não recria os dados: a próxima entrada ficaria sem o histórico
    const late = device(gil), sending = late.sync(); late.w.WEB.forget(); late.w.document.cookie = ''; await assert.rejects(sending, /outra aba/); g.w.WEB.forget(); assert.deepEqual([g.box.get('leitor'), g.box.has('leitor_dados_antigo')], ['{"mode":"double"}', false]); assert.equal(late.box['leitor_dados:' + /leitor_web=(\d+)/.exec(gil)[1]], undefined); }
  odd.w.document.cookie = 'leitor_web=999'; assert.equal(odd.w.WEB.strayed(), true);
  // quem tem o convite não ocupa todas as vagas: 10 contas por dia em cada rede, mesmo depois dos 15 minutos
  { const from = (n, ip) => create('vaga' + n, 'senha-longa-1', 'convite-de-teste', ip).then(r => r.status), age = t => pg.query(`update tentativas set desde = desde - interval '${t}'`);
    for (let i = 0; i < 10; i++) assert.equal(await from(i, '7.7.7.7'), 303); await age('1 hour'); assert.equal(await from(10, '7.7.7.7'), 429); assert.equal(await from(11, '7.7.8.8'), 303); await age('1 day'); assert.equal(await from(12, '7.7.7.7'), 303); await pg.query("delete from usuarios where chave like 'vaga%'"); }
  // conta removida que outra instância ainda lembra: a recusa apaga o login, senão a página recarrega sem parar
  const gone = jar(await form('/api/auth?criar=1', { nome: 'Some', senha: 'senha-longa-1', convite: 'convite-de-teste' }, '9.9.6.1')); assert.equal((await get('/api/me', gone)).status, 200);
  await pg.query("delete from usuarios where chave = 'some'"); const end = await get('/api/me', gone); assert.equal(end.status, 401); assert.ok(end.headers.getSetCookie().some(c => c.includes('Max-Age=0')));

  // sair
  const out = await send('/api/sair', ana, {}); assert.ok(out.headers.getSetCookie().every(c => c.includes('Max-Age=0')));
  server.close(); await pg.close(); console.log('perfis: ok'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
