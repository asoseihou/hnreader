// Banco dos perfis (Postgres do Neon). DATABASE_URL vem da integração do Neon com a Vercel.
let run, ready;

const SCHEMA = `do $$ begin
  create table if not exists usuarios(
    id serial primary key, nome text not null, chave text not null unique, senha text not null,
    icone text not null default 'gato', foto bytea, foto_v int not null default 0,
    aparece boolean not null default true, mostra_online boolean not null default true,
    visto timestamptz not null default now(), rev int not null default 0, criado timestamptz not null default now());
  create table if not exists leituras(
    usuario int not null references usuarios(id) on delete cascade, chave text not null,
    doc jsonb not null, lido float8, rev int not null, primary key(usuario, chave));
  create index if not exists leituras_lido on leituras(usuario, lido desc);
  create table if not exists mensagens(
    id serial primary key, de int not null references usuarios(id) on delete cascade, para int not null references usuarios(id) on delete cascade,
    texto text not null, quando timestamptz not null default now(), lida boolean not null default false);
  create index if not exists mensagens_para on mensagens(para, de, id);
  create table if not exists geral(
    id serial primary key, de int not null references usuarios(id) on delete cascade, texto text not null, quando timestamptz not null default now(),
    nome_antes text); -- preenchido: não é mensagem, é troca do nome do chat (texto = nome novo)
  -- mensagem apagada: o texto sai do banco e fica só o aviso. No geral, troca de nome "apagada" marca onde o chat foi limpo e guarda o nome atual
  alter table mensagens add column if not exists apagada timestamptz;
  alter table geral add column if not exists apagada timestamptz;
  create table if not exists geral_lida(usuario int primary key references usuarios(id) on delete cascade, ate int not null);
  create table if not exists admins(usuario int primary key references usuarios(id) on delete cascade); -- só se entra aqui pelo painel do Neon
  alter table usuarios add column if not exists senha_em int; -- quando a senha foi trocada: login feito antes disso não vale mais
  create table if not exists codigos(usuario int primary key references usuarios(id) on delete cascade, codigo text not null, ate timestamptz not null);
  create table if not exists tentativas(chave text primary key, n int not null, desde timestamptz not null default now());
  create table if not exists uso(mes text not null, fonte text not null, via text not null, bytes bigint not null, paginas int not null, primary key(mes, fonte, via));
end $$`;

const fail = (message, status) => Object.assign(Error(message), { status });

async function query(text, params = []) {
  if (!run) {
    if (!process.env.DATABASE_URL) throw fail('O banco dos perfis ainda não foi configurado.', 503);
    const sql = require('@neondatabase/serverless').neon(process.env.DATABASE_URL);
    run = (t, p) => sql.query(t, p);
  }
  ready ??= run(SCHEMA, []).catch(e => { ready = null; throw e; });
  await ready;
  return run(text, params);
}

// O servidor local e os testes usam um Postgres embutido no lugar do Neon.
module.exports = { query, fail, use: fn => { run = fn; ready = null; } };
