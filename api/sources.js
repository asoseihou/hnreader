const { requireAuth } = require('./_auth');
const { SOURCES } = require('./_sources');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.status(200).json(SOURCES);
};
