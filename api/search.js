const { requireAuth } = require('./_auth');
const { search, aggregateSearch } = require('./_sources');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const q = String(req.query.q || '').trim();
  const source = String(req.query.source || '').trim().toLowerCase();

  if (!q) {
    return res.status(200).json(source === 'externas' ? { total: 0, rows: [] } : []);
  }

  try {
    if (source === 'externas' || !source) {
      const data = await aggregateSearch(q);
      return res.status(200).json(data);
    }
    const rows = await search(source, q);
    return res.status(200).json(rows);
  } catch (err) {
    const status = err.status || 502;
    return res.status(status).json({ error: err.message || 'Erro ao buscar' });
  }
};
