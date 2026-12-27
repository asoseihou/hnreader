// Link assinado para o servidor de imagens da Cloudflare (cloudflare/imagens.js).
// Sem IMG_URL e IMG_KEY na Vercel, as páginas continuam saindo pela própria Vercel.
const crypto = require('crypto');

function link(source, chapter) {
  if (!chapter) {
    chapter = source;
    source = 'mangadex';
  }
  const { IMG_URL, IMG_KEY } = process.env;
  if (!IMG_URL || !IMG_KEY) return {};
  const src = (source || 'mangadex').toLowerCase();
  // vale até o fim do dia seguinte; o mesmo link no mesmo dia aproveita o cache do navegador
  const until = (Math.floor(Date.now() / 864e5) + 2) * 86400;
  const payload = src === 'mangadex' ? `${chapter}.${until}` : `${src}.${chapter}.${until}`;
  const mark = crypto.createHmac('sha256', IMG_KEY).update(payload).digest('hex');
  const params = { c: chapter, e: until, s: mark };
  if (src !== 'mangadex') params.src = src;
  return { img: `${IMG_URL.replace(/\/+$/, '')}/?${new URLSearchParams(params)}` };
}

module.exports = { link };
