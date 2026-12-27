const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  // No Vercel, o histórico principal é lido do localStorage do cliente
  return res.status(200).json([]);
};
