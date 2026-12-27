const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  return res.status(200).json({ running: false, done: 0, total: 0 });
};
