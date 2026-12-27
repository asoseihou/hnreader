// Cópia do banco dos perfis em dados/ (fora do Git: tem fotos, leituras e senhas embaralhadas).
//   node ferramentas/backup_banco.js                    salva
//   node ferramentas/backup_banco.js restaurar ARQUIVO  devolve para um banco vazio
// O endereço do banco vem da variável DATABASE_URL.
const fs = require('fs'), path = require('path');
const db = require('../api/_db');
const TABLES = ['usuarios', 'leituras', 'uso', 'geral', 'geral_lida', 'admins'];

async function dump() {
  const out = {};
  for (const t of TABLES) out[t] = (await db.query(`select to_jsonb(t)::text as linha from ${t} t`)).map(r => JSON.parse(r.linha));
  return out;
}
async function restore(data) {
  for (const t of ['geral', 'geral_lida', 'admins']) data[t] ??= []; // cópias de antes destas tabelas
  if (!TABLES.every(t => Array.isArray(data[t]))) throw Error('Arquivo de backup inválido.');
  if ((await db.query('select 1 from usuarios limit 1')).length) throw Error('O banco já tem contas. Restaure só em um banco vazio.');
  for (const t of TABLES) for (let i = 0; i < data[t].length; i += 200) await db.query(`insert into ${t} select * from jsonb_populate_recordset(null::${t}, $1::jsonb)`, [JSON.stringify(data[t].slice(i, i + 200))]);
  for (const t of ['usuarios', 'geral']) await db.query(`select setval(pg_get_serial_sequence('${t}', 'id'), coalesce(max(id), 1), max(id) is not null) from ${t}`);
}
module.exports = { dump, restore };

if (require.main === module) (async () => {
  const [mode, from] = process.argv.slice(2);
  if (mode === 'restaurar' && from) { await restore(JSON.parse(fs.readFileSync(from, 'utf8'))); return console.log('Banco restaurado.'); }
  if (mode) throw Error('Uso: backup_banco.js [restaurar ARQUIVO]');
  const data = await dump(), file = path.join(__dirname, '../dados', `banco-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
  console.log(`${data.usuarios.length} contas e ${data.leituras.length} leituras salvas em ${file}`);
})().catch(e => { console.error(e.message); process.exit(1); });
