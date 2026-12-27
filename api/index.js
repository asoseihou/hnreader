const url = require('url');
const { requireAuth, PASSWORD, EXPECTED_TOKEN } = require('./_auth');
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

module.exports = async function handler(req, res) {
  const parsed = url.parse(req.url, true);
  let pathname = parsed.pathname || '';
  if (req.headers['x-matched-path']) {
    pathname = req.headers['x-matched-path'];
  }
  const q = parsed.query;
  req.query = q;

  // 1. Rota de autenticação (não exige token prévio)
  if (pathname === '/api/auth') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { body = {}; }
    }
    const pass = (body?.password || '').trim();
    if (pass === PASSWORD) {
      res.setHeader('Set-Cookie', `leitor_auth=${EXPECTED_TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
      return res.status(200).json({ ok: true, token: EXPECTED_TOKEN });
    }
    return res.status(401).json({ error: 'Senha incorreta' });
  }

  // Demais rotas exigem autenticação
  if (!requireAuth(req, res)) return;

  try {
    switch (pathname) {
      case '/api/sources':
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.status(200).json(sources.SOURCES);

      case '/api/search': {
        const queryText = String(q.q || '').trim();
        const source = String(q.source || '').trim().toLowerCase();
        if (!queryText) {
          return res.status(200).json(source === 'externas' || !source ? { total: POPULAR_MANGA.length, page: 0, size: POPULAR_MANGA.length, rows: POPULAR_MANGA } : POPULAR_MANGA);
        }
        if (source === 'externas' || !source) {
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
        return res.status(200).json(rows);
      }

      case '/api/ext': {
        const source = String(q.source || '').trim().toLowerCase();
        const id = String(q.id || '').trim();
        if (!source || !id) return res.status(400).json({ error: 'Falta source e id' });
        const data = await sources.detail(source, id);
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.status(200).json(data);
      }

      case '/api/chapters': {
        const source = String(q.source || '').trim().toLowerCase();
        const ref = String(q.ref || q.id || '').trim();
        if (!source || !ref) return res.status(400).json({ error: 'Falta source e ref' });
        const data = await sources.chapters(source, ref);
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.status(200).json(data);
      }

      case '/api/chapters-all': {
        const id = String(q.id || '').trim();
        const source = String(q.source || '').trim().toLowerCase() || null;
        const lang = String(q.lang || 'en').trim();
        const fill = q.fill !== '0';
        if (!id) return res.status(400).json({ error: 'Falta id' });
        const data = await sources.chaptersAll(id, source, lang, fill);
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.status(200).json(data);
      }

      case '/api/pages': {
        const source = String(q.source || '').trim().toLowerCase();
        const chapter = String(q.chapter || '').trim();
        if (!source || !chapter) return res.status(400).json({ error: 'Falta source e chapter' });
        const urls = await sources.pages(source, chapter);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.status(200).json({ count: urls.length });
      }

      case '/capa':
      case '/api/capa': {
        const source = String(q.source || '').trim().toLowerCase();
        const id = String(q.id || '').trim();
        if (!source || !id) return res.status(400).send('Falta source e id');
        let coverUrl = memoryCoverCache.get(`${source}:${id}`) || '';
        if (!coverUrl) {
          if (source === 'mangadex') {
            coverUrl = await sources.coverDex(id);
          } else {
            const d = await sources.detail(source, id);
            coverUrl = d.cover;
          }
        }
        if (!coverUrl || !coverUrl.startsWith('http')) return res.status(404).send('Capa não encontrada');
        const referer = sources.REFERERS[source];
        const h = { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8' };
        if (referer) h['Referer'] = referer;
        let imgRes = await fetch(coverUrl, { headers: h, signal: AbortSignal.timeout(12000) });
        if (!imgRes.ok && referer) {
          // Fallback sem referer se o CDN recusar
          imgRes = await fetch(coverUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
        }
        if (!imgRes.ok) return res.status(imgRes.status).send('Erro ao baixar capa');
        const ct = imgRes.headers.get('content-type') || 'image/jpeg';
        res.setHeader('Content-Type', ct);
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
        const buffer = await imgRes.arrayBuffer();
        return res.status(200).send(Buffer.from(buffer));
      }

      case '/page':
      case '/api/page': {
        const source = String(q.source || '').trim().toLowerCase();
        const chapter = String(q.chapter || '').trim();
        const n = parseInt(q.n, 10);
        if (!source || !chapter || isNaN(n) || n < 1) return res.status(400).send('Parâmetros inválidos');
        const urls = await sources.pages(source, chapter);
        const targetUrl = urls[n - 1];
        if (!targetUrl || !targetUrl.startsWith('http')) return res.status(404).send('Página não encontrada');
        const referer = sources.REFERERS[source];
        const h = { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8' };
        if (referer) h['Referer'] = referer;
        const imgRes = await fetch(targetUrl, { headers: h, signal: AbortSignal.timeout(15000) });
        if (!imgRes.ok) return res.status(imgRes.status).send('Erro ao baixar página');
        const ct = imgRes.headers.get('content-type') || 'image/jpeg';
        res.setHeader('Content-Type', ct);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        const buffer = await imgRes.arrayBuffer();
        return res.status(200).send(Buffer.from(buffer));
      }

      case '/api/facets':
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.status(200).json({
          types: ['Manga', 'Manhwa', 'Manhua'],
          statuses: ['Publishing', 'Finished', 'On Hiatus'],
          genres: ['Ação', 'Aventura', 'Comédia', 'Drama', 'Fantasia', 'Romance', 'Sci-Fi', 'Slice of Life'],
        });

      case '/api/today':
        return res.status(200).json({ pages: 0, goal: 0, streak: 0 });

      case '/api/news':
        return res.status(200).json({ rows: [] });

      case '/api/shelf':
      case '/api/history':
      case '/api/library':
      case '/api/match':
      case '/api/words':
        return res.status(200).json([]);

      case '/api/goal':
      case '/api/list':
      case '/api/read':
      case '/api/progress':
        return res.status(200).json({ ok: true, saved: true });

      case '/api/manga':
        return res.status(200).json({
          id: q.id || '',
          title: q.id || '',
          title_en: q.id || '',
          title_ja: '',
          cover: '',
          genres: '',
          status: 'Publishing',
          type: 'Manga',
        });

      case '/api/covers':
        return res.status(200).json({ running: false, done: 0, total: 0 });

      case '/api/celular':
        return res.status(200).json({ on: false });

      case '/api/wrapped':
        return res.status(200).json({
          pages: 0, titles: 0, opened: 0, finished: 0, days: 0, streak: 0,
          bars: [], top: [], genres: [],
        });

      default:
        return res.status(404).json({ error: `Rota não encontrada: ${pathname}` });
    }
  } catch (err) {
    const status = err.status || 502;
    return res.status(status).json({ error: err.message || 'Erro interno' });
  }
};
