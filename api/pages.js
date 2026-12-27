const { requireAuth } = require('./_auth');
const { pages } = require('./_sources');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const source = String(req.query.source || '').trim().toLowerCase();
  const chapter = String(req.query.chapter || '').trim();

  if (!source || !chapter) {
    return res.status(400).json({ error: 'Parâmetros source e chapter são obrigatórios' });
  }

  try {
    const urls = await pages(source, chapter);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).json({ count: urls.length });
  } catch (err) {
    const status = err.status || 502;
    return res.status(status).json({ error: err.message || 'Erro ao carregar páginas' });
  }
};
