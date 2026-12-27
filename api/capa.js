const { requireAuth } = require('./_auth');
const { detail, REFERERS } = require('./_sources');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const source = String(req.query.source || '').trim().toLowerCase();
  const id = String(req.query.id || '').trim();

  if (!source || !id) {
    return res.status(400).send('Falta source e id');
  }

  try {
    let coverUrl = '';
    if (source === 'mangadex') {
      coverUrl = `https://uploads.mangadex.org/covers/${id}`;
    } else {
      const d = await detail(source, id);
      coverUrl = d.cover;
    }

    if (!coverUrl || !coverUrl.startsWith('http')) {
      return res.status(404).send('Capa não encontrada');
    }

    const referer = REFERERS[source];
    const h = { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8' };
    if (referer) h['Referer'] = referer;

    const imgRes = await fetch(coverUrl, { headers: h, signal: AbortSignal.timeout(12000) });
    if (!imgRes.ok) {
      return res.status(imgRes.status).send('Erro ao baixar capa');
    }

    const ct = imgRes.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');

    const buffer = await imgRes.arrayBuffer();
    return res.status(200).send(Buffer.from(buffer));
  } catch (err) {
    return res.status(502).send(err.message || 'Erro no proxy de capa');
  }
};
