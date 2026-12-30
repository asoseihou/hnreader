const url = require('url');
const auth = require('./_auth');
const catalog = () => require('./_catalog'); // abrir custa cerca de meio segundo de processamento: só quando a rota precisa
const users = require('./_users');
const images = require('./_images');
const dex = require('./_dex');
const sources = require('./_sources');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const POPULAR_MANGA = [
  { id: '5035', sourceId: '5035', title: 'Sousou no Frieren', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/5035.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=5035' },
  { id: '2', sourceId: '2', title: 'One Piece', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/2.webp?h=01971742-5d7f-7f32-8d2b-d038279f8a73', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=2' },
  { id: '5460', sourceId: '5460', title: 'Dandadan', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/5460.webp?h=019e459b-680d-7b2d-8ece-c7f8cd752f55', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=5460' },
  { id: '1', sourceId: '1', title: 'Berserk', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/1.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=1' },
  { id: '2085', sourceId: '2085', title: 'Jujutsu Kaisen', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/2085.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=2085' },
  { id: '723', sourceId: '723', title: 'Chainsaw Man', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/723.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=723' },
  { id: '3069', sourceId: '3069', title: 'Naruto', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/3069.jpg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=3069' },
  { id: '552', sourceId: '552', title: 'Bleach', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/552.jpg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=552' },
  { id: '01J76XYCPSY3C4BNPBRY8JMCBE', sourceId: '01J76XYCPSY3C4BNPBRY8JMCBE', title: 'Solo Leveling', cover: 'https://temp.compsci88.com/cover/fallback/01J76XYCPSY3C4BNPBRY8JMCBE.jpg', source: 'weebcentral', sourceName: 'WeebCentral', coverProxy: '/capa?source=weebcentral&id=01J76XYCPSY3C4BNPBRY8JMCBE' },
  { id: 'sousou-no-frieren.24578', sourceId: 'sousou-no-frieren.24578', title: 'Frieren (Katana)', cover: 'https://mangakatana.com/imgs/cover/09c/17/b20ab.webp', source: 'mangakatana', sourceName: 'MangaKatana', coverProxy: '/capa?source=mangakatana&id=sousou-no-frieren.24578' }
];

const memoryCoverCache = new Map();
for (const p of POPULAR_MANGA) {
  memoryCoverCache.set(`${p.source}:${p.id}`, p.cover);
}

// imagem aberta direto na aba não pode rodar código (SVG de um servidor de fora)
const inert = res => res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");

async function image(res, from, cache) {
  const type = from.headers.get('content-type') || 'image/jpeg';
  if (!from.ok || !type.startsWith('image/')) return res.status(502).send('Imagem indisponível');
  inert(res);
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', cache);
  return res.status(200).send(Buffer.from(await from.arrayBuffer()));
}

function canonKey(row) {
  const n = row.n != null ? String(row.n).trim() : '';
  if (n) {
    const f = parseFloat(n);
    return `n:${Number.isInteger(f) ? f : f.toFixed(1).replace(/\.0$/, '')}`;
  }
  const t = (row.title || '').trim().toLowerCase().slice(0, 80);
  if (t) return `t:${t}`;
  return `id:${row.source}:${row.id}`;
}

async function combineForCatalog(m, preferredSource, wantLang = 'en', fill = true) {
  const names = [m.title, m.title_en, m.title_ja].filter(Boolean);
  const title = names[0];

  const dexResult = await dex.forCatalog(m, wantLang, fill).catch(() => null);

  const editions = [];
  if (dexResult && dexResult.chapters?.length) {
    editions.push({
      source: 'mangadex',
      sourceName: 'MangaDex',
      reference: dexResult.sources?.[0]?.ref || '',
      chapters: dexResult.chapters,
      langs: dexResult.langs || ['en'],
      lang: dexResult.lang || 'en',
    });
  }

  const extSources = ['mangapill', 'weebcentral', 'mangakatana', 'mangabuddy'];
  await Promise.all(extSources.map(async (s) => {
    try {
      const results = await sources.search(s, title).catch(() => []);
      if (results && results[0]) {
        const match = results.find(r => r.title.toLowerCase().startsWith(title.toLowerCase())) || results[0];
        const chs = await sources.chapters(s, match.id, wantLang).catch(() => []);
        if (chs && chs.length) {
          editions.push({
            source: s,
            sourceName: sources.SOURCES[s],
            reference: match.id,
            chapters: chs.map(c => ({ ...c, source: s, sourceName: sources.SOURCES[s] })),
            langs: ['en'],
            lang: 'en',
          });
        }
      }
    } catch {}
  }));

  if (preferredSource) {
    const idx = editions.findIndex(e => e.source === preferredSource);
    if (idx > 0) {
      const [fav] = editions.splice(idx, 1);
      editions.unshift(fav);
    }
  } else {
    editions.sort((a, b) => b.chapters.length - a.chapters.length);
  }

  const chosen = new Map();
  for (const ed of editions) {
    for (const c of ed.chapters) {
      const key = canonKey(c);
      if (!chosen.has(key)) {
        chosen.set(key, {
          ...c,
          canon: key,
          source: ed.source,
          sourceName: ed.sourceName,
          others: [],
        });
      } else {
        const item = chosen.get(key);
        if (!item.others.some(o => o.source === ed.source && o.id === c.id)) {
          item.others.push({
            source: ed.source,
            sourceName: ed.sourceName,
            id: c.id,
            lang: c.lang || 'en',
            pages: c.pages || 0,
            by: c.by || '',
          });
        }
      }
    }
  }

  const combined = Array.from(chosen.values());
  combined.sort((a, b) => (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0));

  return {
    id: m.id,
    langs: ['en', 'pt-br'],
    lang: wantLang,
    recommended: editions[0]?.source || 'mangapill',
    sources: editions.map(e => ({
      id: e.source,
      name: e.sourceName,
      ref: e.reference,
      langs: e.langs,
      lang: e.lang,
      count: e.chapters.length,
      preferred: e.source === preferredSource,
    })),
    chapters: combined,
    official: dexResult?.official || [],
    errors: {},
  };
}

module.exports = async function handler(req, res) {
  const parsed = url.parse(req.url, true);
  let pathname = parsed.pathname || '';
  if (req.headers['x-matched-path']) {
    pathname = req.headers['x-matched-path'];
  }
  const q = parsed.query;
  req.query = q;

  // outro site não pode mandar pedido em nome de quem está com o login aberto aqui
  // navegador antigo não manda sec-fetch-site: vale o origin, que vem "null" no nosso próprio login por causa do no-referrer
  const from = req.headers['sec-fetch-site'], origin = req.headers.origin || 'null';
  if (req.method !== 'GET' && (from ? from === 'cross-site' : origin !== 'null' && origin.replace(/^https?:\/\//, '') !== req.headers.host)) return res.status(403).json({ error: 'Pedido recusado.' });
  if (pathname === '/api/auth') return auth.login(req, res);
  // O middleware já barra quem não entrou; a função confere de novo.
  const me = auth.userOf(req);
  if (!me) return res.status(401).json({ error: 'Entre na sua conta.' });
  res.setHeader('Cache-Control', 'private, no-cache');

  let removed = false;
  try {
    if (pathname === '/api/sair' && req.method === 'POST') { auth.logout(res); return res.status(200).json({ ok: true }); }
    if (!await users.exists(me, auth.since(req))) { auth.logout(res); return res.status(401).json({ error: 'Entre de novo na sua conta.' }); }
    if (await users.handle(req, res, pathname, me).catch(e => { removed = e.status === 401; throw e; })) return;
    switch (pathname) {
      case '/api/sources':
        res.setHeader('Cache-Control', 'private, max-age=3600');
        return res.status(200).json(sources.SOURCES);

      case '/api/search': {
        const queryText = String(q.q || '').trim();
        const source = String(q.source || '').trim().toLowerCase();
        if (!source || source === 'mangadex') {
          return res.status(200).json(catalog().search({ q: queryText, type: q.type, status: q.status, order: q.order, page: parseInt(q.page, 10), genres: [q.genre || []].flat().slice(0, 20) }));
        }
        if (!queryText) {
          return res.status(200).json({ total: POPULAR_MANGA.length, page: 0, size: POPULAR_MANGA.length, rows: POPULAR_MANGA });
        }
        if (source === 'externas') {
          const data = await sources.aggregateSearch(queryText);
          for (const r of data.rows || []) {
            if (r.cover) memoryCoverCache.set(`${r.source}:${r.id}`, r.cover);
          }
          return res.status(200).json(data);
        }
        const rows = await sources.search(source, queryText);
        for (const r of rows || []) {
          if (r.cover) memoryCoverCache.set(`${r.source}:${r.id}`, r.cover);
        }
        return res.status(200).json({ total: rows.length, page: 0, size: rows.length, rows });
      }

      case '/api/ext': {
        const source = String(q.source || '').trim().toLowerCase();
        const id = String(q.id || '').trim();
        if (!source || !id) return res.status(400).json({ error: 'Falta source e id' });
        const data = await sources.detail(source, id);
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.status(200).json(data);
      }

      case '/api/chapters': {
        const source = String(q.source || '').trim().toLowerCase();
        const ref = String(q.ref || q.id || '').trim();
        if (!source || !ref) return res.status(400).json({ error: 'Falta source e ref' });
        const data = await sources.chapters(source, ref, String(q.lang || 'en'));
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.status(200).json(data);
      }

      case '/api/chapters-all': {
        const m = catalog().one(q.id);
        if (!m) return res.status(404).json({ error: 'Título não encontrado' });
        const wantLang = String(q.lang || '').trim().toLowerCase() || 'en';
        const fill = q.fill !== '0';
        const preferredSource = String(q.source || '').trim().toLowerCase() || null;
        const data = await combineForCatalog(m, preferredSource, wantLang, fill);
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.status(200).json(data);
      }

      case '/api/pages': {
        const source = String(q.source || '').trim().toLowerCase();
        const chapter = String(q.chapter || '').trim();
        if (!source || !chapter) return res.status(400).json({ error: 'Falta source e chapter' });
        if (source === 'mangadex') return res.status(200).json({ count: await dex.pages(chapter), ...images.link(source, chapter) });
        const urls = await sources.pages(source, chapter);
        res.setHeader('Cache-Control', 'private, max-age=3600');
        return res.status(200).json({ count: urls.length, ...images.link(source, chapter) });
      }

      case '/capa':
      case '/api/capa': {
        const source = String(q.source || '').trim().toLowerCase();
        const id = String(q.id || '').trim();
        if (!id) return res.status(400).send('Falta id');
        if (/^\d+$/.test(id) && (!source || source === 'mangadex')) {
          const mal = /^(https:\/\/cdn\.myanimelist\.net\/.+)\.(\w+)$/.exec(catalog().one(id)?.cover || '');
          if (!mal) return res.status(404).send('Capa não encontrada');
          // a mesma capa, do mesmo tamanho, pesa cerca de 70% menos em WebP
          const get = ext => fetch(`${mal[1]}${q.g === '1' ? 'l' : ''}.${ext}`, { signal: AbortSignal.timeout(6000) });
          const light = (req.headers.accept || '').includes('image/webp') ? await get('webp').catch(() => null) : null;
          res.setHeader('Vary', 'Accept');
          return image(res, light?.ok ? light : await get(mal[2]), 'private, max-age=2592000');
        }
        if (!source) return res.status(400).send('Falta source');
        let coverUrl = memoryCoverCache.get(`${source}:${id}`) || '';
        if (!coverUrl) {
          if (source === 'mangadex') {
            coverUrl = await dex.cover(id);
          } else {
            const d = await sources.detail(source, id);
            coverUrl = d.cover;
          }
        }
        if (!coverUrl || !coverUrl.startsWith('http')) return res.status(404).send('Capa não encontrada');
        const referer = sources.REFERERS[source];
        const h = { 'User-Agent': source === 'mangadex' ? dex.UA : UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8' };
        if (referer) h['Referer'] = referer;
        let imgRes = await fetch(coverUrl, { headers: h, signal: AbortSignal.timeout(12000) });
        if (!imgRes.ok && referer) {
          // Fallback sem referer se o CDN recusar
          imgRes = await fetch(coverUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
        }
        return image(res, imgRes, 'private, max-age=604800');
      }

      case '/page':
      case '/api/page': {
        const source = String(q.source || '').trim().toLowerCase();
        const chapter = String(q.chapter || '').trim();
        const n = parseInt(q.n, 10);
        if (!source || !chapter || isNaN(n) || n < 1) return res.status(400).send('Parâmetros inválidos');
        if (source === 'mangadex') {
          const img = await dex.image(chapter, n, q.eco === '1');
          inert(res);
          res.setHeader('Content-Type', img.type);
          res.setHeader('Cache-Control', 'private, max-age=86400');
          return res.status(200).send(img.body);
        }
        const urls = await sources.pages(source, chapter);
        const targetUrl = urls[n - 1];
        if (!targetUrl || !targetUrl.startsWith('http')) return res.status(404).send('Página não encontrada');
        const referer = sources.REFERERS[source];
        const h = { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8' };
        if (referer) h['Referer'] = referer;
        const imgRes = await fetch(targetUrl, { headers: h, signal: AbortSignal.timeout(15000) });
        return image(res, imgRes, 'private, max-age=86400');
      }

      case '/api/facets':
        res.setHeader('Cache-Control', 'private, max-age=86400');
        return res.status(200).json(require('./_filtros.json'));

      case '/api/manga': {
        const m = catalog().one(q.id);
        return m ? res.status(200).json(m) : res.status(404).json({ error: 'Título não encontrado' });
      }

      // Títulos e capas para a estante, o histórico e o Wrapped, que ficam no navegador.
      case '/api/catalog':
        return res.status(200).json(catalog().many(String(q.ids || '').split(',')));

      case '/api/ref': {
        const m = catalog().one(q.id);
        return m ? res.status(200).json({ ref: await dex.find(m) }) : res.status(404).json({ error: 'Título não encontrado' });
      }

      case '/api/releases':
        return res.status(200).json(await dex.releases(String(q.refs || '').split(',').filter(Boolean)));

      case '/api/match':
        return res.status(200).json(req.method === 'POST' ? catalog().recommend(req.body?.picks, req.body?.known) : catalog().pairs());

      default:
        return res.status(404).json({ error: `Rota não encontrada: ${pathname}` });
    }
  } catch (err) {
    if (removed) auth.logout(res); // conta removida: sem apagar o login, a página recarregaria sem parar
    // 401 de uma fonte não é daqui: a tela entenderia que a pessoa saiu da conta
    const status = err.status === 401 && !removed ? 502 : err.status || 502;
    return res.status(status).json({ error: err.message || 'Erro interno' });
  }
};
