const { requireAuth } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  return res.status(200).json({ installed: false, installing: false, id: null, folder: '' });
};
