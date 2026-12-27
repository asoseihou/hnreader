const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  return res.status(200).json({
    pages: 0,
    titles: 0,
    opened: 0,
    finished: 0,
    days: 0,
    streak: 0,
    bars: [],
    top: [],
    genres: [],
  });
};
