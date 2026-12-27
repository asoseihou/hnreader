const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  const id = String(req.query.id || '').trim();
  return res.status(200).json({
    id,
    title: id,
    title_en: id,
    title_ja: '',
    cover: '',
    genres: '',
    status: 'Publishing',
    type: 'Manga'
  });
};
