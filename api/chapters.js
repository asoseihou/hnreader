const { requireAuth } = require('./_auth');
const { chapters } = require('./_sources');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const source = String(req.query.source || '').trim().toLowerCase();
  const ref = String(req.query.ref || req.query.id || '').trim();

  if (!source || !ref) {
    return res.status(400).json({ error: 'Parâmetros source e ref são obrigatórios' });
  }

  try {
    const data = await chapters(source, ref);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json(data);
  } catch (err) {
    const status = err.status || 502;
    return res.status(status).json({ error: err.message || 'Erro ao carregar capítulos' });
  }
};
