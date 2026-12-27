const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  return res.status(200).json({ pages: 0, goal: 0, streak: 0 });
};
