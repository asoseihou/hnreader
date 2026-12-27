const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  // Retorna a estante (o cliente espelha e persiste no localStorage)
  return res.status(200).json([]);
};
