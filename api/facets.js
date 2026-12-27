const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.status(200).json({
    types: ['Manga', 'Manhwa', 'Manhua'],
    statuses: ['Publishing', 'Finished', 'On Hiatus'],
    genres: ['Ação', 'Aventura', 'Comédia', 'Drama', 'Fantasia', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sobrenatural'],
  });
};
