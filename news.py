"""Avisa quando sai capítulo dos títulos que estão em Lendo. Compara a lista da fonte com a última vista."""
import json
import threading
import time

import store
from sources import SourceError

EVERY = 6 * 3600
state = {"running": False, "error": None}
lock = threading.Lock()


def init():
    with store.connect() as con:
        con.executescript("""
            CREATE TABLE IF NOT EXISTS known(key TEXT, source TEXT, lang TEXT, ids TEXT NOT NULL, checked REAL NOT NULL,
                PRIMARY KEY(key, source, lang)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS news(key TEXT, chapter TEXT, label TEXT, lang TEXT, source TEXT, found REAL,
                PRIMARY KEY(key, chapter)) WITHOUT ROWID;
        """)


def compare(key, source, lang, chapters):
    """Na primeira vez só memoriza; depois, o que não estava na lista é novidade."""
    with store.connect() as con:
        r = con.execute("SELECT ids FROM known WHERE key=? AND source=? AND lang=?", (key, source, lang)).fetchone()
        old = set(json.loads(r["ids"])) if r else None
        fresh = [c for c in chapters if old is not None and c["id"] not in old]
        con.executemany("INSERT OR IGNORE INTO news VALUES(?,?,?,?,?,?)",
                        [(key, c["id"], f"Cap. {c['n']}" if c["n"] else "Único", lang, source, time.time()) for c in fresh])
        # une com a lista antiga: capítulo que some e volta não vira novidade de novo
        ids = sorted((old or set()) | {c["id"] for c in chapters})
        con.execute("INSERT OR REPLACE INTO known VALUES(?,?,?,?,?)", (key, source, lang, json.dumps(ids), time.time()))
    return len(fresh)


def targets():
    """(id, idioma, fonte) dos títulos em Lendo; sem leitura ainda, idioma e fonte ficam a escolher."""
    with store.connect() as con:
        return [tuple(r) for r in con.execute("SELECT l.id, p.lang, p.source FROM library l LEFT JOIN progress p "
                                              "ON p.key='mal:'||l.id WHERE l.list='lendo' ORDER BY l.added DESC")]


def check(fetch):
    """fetch(id, lang, source) -> (source, lang, capítulos legíveis)"""
    with lock:
        if state["running"]:
            return
        state.update(running=True, error=None)
    try:
        for mal_id, lang, source in targets():
            try:
                source, lang, chapters = fetch(mal_id, lang, source)
                if chapters:
                    compare(f"mal:{mal_id}", source, lang, chapters)
            except SourceError as e:
                state["error"] = str(e)
            except Exception as e:  # um título com problema não impede os outros
                state["error"] = f"Falha ao verificar {mal_id}: {e}"
    finally:
        state["running"] = False


def loop(fetch):
    while True:
        with store.connect() as con:
            last = con.execute("SELECT max(checked) FROM known").fetchone()[0] or 0
        if time.time() - last > EVERY:
            check(fetch)
        time.sleep(1800)


def unread():
    with store.connect() as con:
        return [dict(r) for r in con.execute(
            "SELECT * FROM news n WHERE NOT EXISTS(SELECT 1 FROM seen s WHERE s.key=n.key AND s.chapter=n.chapter) "
            "ORDER BY found DESC, chapter LIMIT 60")]


def clear():
    with store.connect() as con:
        con.execute("DELETE FROM news")
