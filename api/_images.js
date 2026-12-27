// Link assinado para o servidor de imagens da Cloudflare (cloudflare/imagens.js).
// Sem IMG_URL e IMG_KEY na Vercel, as páginas continuam saindo pela própria Vercel.
const crypto = require('crypto');

function link(chapter) {
  const { IMG_URL, IMG_KEY } = process.env;
  if (!IMG_URL || !IMG_KEY) return {};
  // vale até o fim do dia seguinte; o mesmo link no mesmo dia aproveita o cache do navegador
  const until = (Math.floor(Date.now() / 864e5) + 2) * 86400;
  const mark = crypto.createHmac('sha256', IMG_KEY).update(`${chapter}.${until}`).digest('hex');
  return { img: `${IMG_URL.replace(/\/+$/, '')}/?${new URLSearchParams({ c: chapter, e: until, s: mark })}` };
}

module.exports = { link };
