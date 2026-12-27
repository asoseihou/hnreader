const { requireAuth } = require('./_auth');
const { pages, REFERERS } = require('./_sources');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const source = String(req.query.source || '').trim().toLowerCase();
  const chapter = String(req.query.chapter || '').trim();
  const n = parseInt(req.query.n, 10);

  if (!source || !chapter || isNaN(n) || n < 1) {
    return res.status(400).send('Parâmetros inválidos');
  }

  try {
    const urls = await pages(source, chapter);
    const targetUrl = urls[n - 1];

    if (!targetUrl || !targetUrl.startsWith('http')) {
      return res.status(404).send('Página não encontrada');
    }

    const referer = REFERERS[source];
    const h = { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8' };
    if (referer) h['Referer'] = referer;

    const imgRes = await fetch(targetUrl, { headers: h, signal: AbortSignal.timeout(15000) });
    if (!imgRes.ok) {
      return res.status(imgRes.status).send('Erro ao baixar página da fonte');
    }

    const ct = imgRes.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');

    const buffer = await imgRes.arrayBuffer();
    return res.status(200).send(Buffer.from(buffer));
  } catch (err) {
    return res.status(502).send(err.message || 'Erro no proxy da página');
  }
};
