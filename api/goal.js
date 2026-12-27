const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  const pages = req.body?.pages || 0;
  return res.status(200).json({ pages: 0, goal: pages || 20, streak: 0 });
};
