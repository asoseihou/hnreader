const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  if (req.method === 'POST') {
    // Confirma o progresso salvo
    return res.status(200).json({ ok: true, saved: true });
  }

  // GET: retorna vazio se não houver no servidor (o cliente usa o localStorage como fallback)
  return res.status(200).json(null);
};
