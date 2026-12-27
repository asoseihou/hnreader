const { PASSWORD, EXPECTED_TOKEN } = require('./_auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const pass = (body?.password || '').trim();
  if (pass === PASSWORD) {
    // Cookie de longa duração seguro
    res.setHeader('Set-Cookie', `leitor_auth=${EXPECTED_TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
    return res.status(200).json({ ok: true, token: EXPECTED_TOKEN });
  }

  return res.status(401).json({ error: 'Senha incorreta' });
};
