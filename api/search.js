const { requireAuth } = require('./_auth');
const { search, aggregateSearch } = require('./_sources');

module.exports = async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const q = String(req.query.q || '').trim();
  const source = String(req.query.source || '').trim().toLowerCase();

  if (!q) {
    const popular = [
      { id: '5035', sourceId: '5035', title: 'Sousou no Frieren', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/5035.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=5035' },
      { id: '2', sourceId: '2', title: 'One Piece', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/2.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=2' },
      { id: '5817', sourceId: '5817', title: 'Dandadan', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/5817.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=5817' },
      { id: '45', sourceId: '45', title: 'Berserk', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/45.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=45' },
      { id: '2023', sourceId: '2023', title: 'Jujutsu Kaisen', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/2023.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=2023' },
      { id: '254', sourceId: '254', title: 'Chainsaw Man', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/254.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=254' },
      { id: '3448', sourceId: '3448', title: 'Spy x Family', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/3448.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=3448' },
      { id: '1880', sourceId: '1880', title: 'Solo Leveling', cover: 'https://cdn.readdetectiveconan.com/file/mangapill/i/1880.jpeg', source: 'mangapill', sourceName: 'MangaPill', coverProxy: '/capa?source=mangapill&id=1880' }
    ];
    return res.status(200).json(source === 'externas' || !source ? { total: popular.length, page: 0, size: popular.length, rows: popular } : popular);
  }

  try {
    if (source === 'externas' || !source) {
      const data = await aggregateSearch(q);
      return res.status(200).json(data);
    }
    const rows = await search(source, q);
    return res.status(200).json(rows);
  } catch (err) {
    const status = err.status || 502;
    return res.status(status).json({ error: err.message || 'Erro ao buscar' });
  }
};
