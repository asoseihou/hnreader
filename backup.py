"""Cópia diária dos dados do usuário, com exportar e restaurar."""
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime
from pathlib import Path

import store

KEEP = 14
MAX = 200_000_000


def folder():
    return store.DB.parent / "backup"


def copy(src, dst):
    """API de backup do SQLite: cópia consistente mesmo com o leitor em uso."""
    with closing(sqlite3.connect(src)) as a, closing(sqlite3.connect(dst)) as b:
        a.backup(b)


def make(name):
    folder().mkdir(exist_ok=True)
    path = folder() / name
    copy(store.DB, path)
    return path


def daily():
    name = f"usuario-{datetime.now():%Y-%m-%d}.db"
    if not (folder() / name).exists():
        make(name)
        for old in sorted(folder().glob("usuario-????-??-??.db"))[:-KEEP]:
            old.unlink()


def export():
    with tempfile.TemporaryDirectory() as t:
        path = Path(t) / "e.db"
        copy(store.DB, path)
        return path.read_bytes()


def rows(con):
    """Só dados das tabelas conhecidas; o esquema do arquivo (gatilhos, visões) nunca é aproveitado."""
    have = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not {"library", "progress", "seen"} <= have:
        raise ValueError("Este arquivo não é um backup do leitor.")
    out = {}
    for table in TABLES & have:
        cur = con.execute(f"SELECT * FROM {table}")
        out[table] = ([c[0] for c in cur.description], cur.fetchall())
    return out


TABLES = {"library", "progress", "seen", "finished", "source_match", "known", "news", "vocab", "setting"}


def restore(data):
    """Troca os dados pelos do arquivo, guardando antes uma cópia dos atuais."""
    with tempfile.TemporaryDirectory() as t:
        path = Path(t) / "r.db"
        path.write_bytes(data)
        try:
            with closing(sqlite3.connect(path)) as con:
                if con.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise ValueError("O arquivo está corrompido.")
                new = rows(con)
        except sqlite3.DatabaseError as e:
            raise ValueError("Este arquivo não é um backup do leitor.") from e
    saved = make(f"antes-de-restaurar-{datetime.now():%Y-%m-%d-%H%M%S}.db")
    with store.connect() as con:  # uma transação: ou troca tudo, ou nada muda
        for table in TABLES:
            con.execute(f"DELETE FROM {table}")
        for table, (cols, values) in new.items():
            mine = {r["name"] for r in con.execute(f"PRAGMA table_info({table})")}
            if not set(cols) <= mine:
                raise ValueError("Backup de uma versão mais nova do leitor. Atualize antes.")
            con.executemany(f"INSERT INTO {table}({','.join(cols)}) VALUES({','.join('?' * len(cols))})", values)
    return saved.name


def status():
    files = sorted(folder().glob("*.db"), key=lambda p: p.stat().st_mtime, reverse=True) if folder().is_dir() else []
    return {"folder": str(folder()), "last": files[0].name if files else None, "count": len(files)}
