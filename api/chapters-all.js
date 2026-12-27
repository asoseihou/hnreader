const { requireAuth } = require('./_auth');
const { chaptersAll } = require('./_sources');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const id = String(req.query.id || '').trim();
  const source = String(req.query.source || '').trim().toLowerCase() || null;
  const lang = String(req.query.lang || 'en').trim();
  const fill = req.query.fill !== '0';

  if (!id) {
    return res.status(400).json({ error: 'Parâmetro id é obrigatório' });
  }

  try {
    const data = await chaptersAll(id, source, lang, fill);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json(data);
  } catch (err) {
    const status = err.status || 502;
    return res.status(status).json({ error: err.message || 'Erro ao carregar capítulos' });
  }
};
