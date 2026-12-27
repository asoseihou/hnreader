// node ferramentas/teste_avisos.js: confere a escolha dos lançamentos recomendados
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const s = fs.readFileSync(__dirname + '/../static/tools.js', 'utf8').split('// ---------- avisos ----------')[1];
const { recommend, editora } = vm.runInNewContext(s + ';({recommend,editora})', { URL });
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
console.log('ok');
