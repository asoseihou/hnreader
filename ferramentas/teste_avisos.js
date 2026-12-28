// node ferramentas/teste_avisos.js: confere a escolha dos lançamentos recomendados
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const s = fs.readFileSync(__dirname + '/../static/tools.js', 'utf8').split('// ---------- avisos ----------')[1];
const box = { URL, localStorage: { getItem: () => null, setItem() {} } }; box.window = box;
const { recommend, editora, shownAlerts, unseen } = vm.runInNewContext(s + ';({recommend,editora,shownAlerts,unseen})', box);
const m = (id, o) => ({ id, title: id, authors: [], tags: [], langs: ['en'], raw: null, mal: null, ...o });
const read = [m('lido', { authors: [{ id: 'a', name: 'Fulano' }], tags: ['Drama', 'Sci-Fi', 'Action'], raw: 'https://www.sunday-webry.com/x' })];
const fresh = [
  m('autor', { authors: [{ id: 'a', name: 'Fulano' }], langs: ['cs'] }), m('editora', { raw: 'https://manga-one.com/1' }), m('parecido', { tags: ['Drama', 'Sci-Fi'] }),
  m('uma-etiqueta', { tags: ['Drama'] }), m('outro-idioma', { tags: ['Drama', 'Sci-Fi'], langs: ['cs'] }), m('antigo', { raw: 'https://manga-one.com/2', year: 1990 }),
  m('na-estante', { raw: 'https://manga-one.com/3', mal: '7' }), m('lido', { raw: 'https://manga-one.com/4' }), m('nada', {})];
const r = recommend({ read, fresh, known: [7] }, ['pt-br', 'en']);
assert.equal(JSON.stringify([r.autor, r.editora, r.parecido].map(l => l.map(x => x.id))), '[["autor"],["editora"],["parecido"]]');
assert.equal(r.editora[0].why, 'Shogakukan');
assert.equal(editora('https://falso-manga-one.com/'), '');
// uma linha por mangá, no máximo 20, sem ficha repetida
const ch = (key, n) => ({ key, canon: 'n:' + n, chapter: key + n, label: 'Cap. ' + n });
const news = { rows: [ch('mal:1', 12), ch('mal:1', 11), ch('mal:1', 9), ch('mal:2', 5)] };
const many = { autor: [m('x', { title: 'Mesmo Nome' }), m('y', { title: 'Mesmo nome!' })], editora: Array.from({ length: 40 }, (_, i) => m('e' + i)) };
const shown = shownAlerts(news, many);
assert.equal(shown.chapters.length, 2); assert.equal(shown.chapters[0].label, '3 capítulos novos, a partir de Cap. 9');
assert.equal(shown.titles.length, 18); assert.ok(!shown.titles.some(t => t.id === 'y')); assert.equal(unseen(news, many), 20);
// um id inválido no histórico não derruba a lista
require('../api/_dex.js').releases(['1828']).then(r => { assert.deepEqual(r, { read: [], fresh: [] }); console.log('ok'); });
