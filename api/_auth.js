const crypto = require('crypto');

const PASSWORD = process.env.LEITOR_PASSWORD || 'V0UNL9p7bK2;';
const SECRET = process.env.LEITOR_SECRET || 'leitor-manga-vercel-secret-2026';

function generateToken(pass) {
  return crypto.createHmac('sha256', SECRET).update(pass).digest('hex');
}

const EXPECTED_TOKEN = generateToken(PASSWORD);

function isAuthorized(req) {
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ') && authHeader.slice(7) === EXPECTED_TOKEN) {
    return true;
  }
  const cookie = req.headers['cookie'] || '';
  const match = cookie.match(/leitor_auth=([^;]+)/);
  if (match && match[1] === EXPECTED_TOKEN) {
    return true;
  }
  return false;
}

function requireAuth(req, res) {
  if (isAuthorized(req)) {
    return true;
  }
  res.status(401).json({ error: 'Acesso não autorizado. Digite a senha.' });
  return false;
}

module.exports = {
  PASSWORD,
  EXPECTED_TOKEN,
  isAuthorized,
  requireAuth,
};
