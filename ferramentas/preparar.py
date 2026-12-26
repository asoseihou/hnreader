"""Gera os bancos que vão no instalador, a partir de dados/anime-manga.zip (Kaggle) e dados/jmdict.zip (jmdict-simplified)."""
import csv
import io
import json
import sqlite3
import zipfile
from contextlib import closing
from pathlib import Path

DADOS = Path(__file__).resolve().parent.parent / "dados"
SKIP_TYPES = {"Light Novel", "Novel"}


def number(s, kind=int):
    try:
        return kind(float(s))
    except ValueError:
        return None


def build(src, db):
    tmp = db.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    with closing(sqlite3.connect(tmp)) as con:
        con.executescript("""
            CREATE TABLE manga(id INTEGER PRIMARY KEY, title TEXT, title_en TEXT, title_ja TEXT, type TEXT, status TEXT,
                chapters INTEGER, score REAL, members INTEGER, year INTEGER, authors TEXT, genres TEXT, synopsis TEXT, cover TEXT);
            CREATE TABLE genre(name TEXT, id INTEGER, PRIMARY KEY(name, id)) WITHOUT ROWID;
            CREATE VIRTUAL TABLE names USING fts5(title, title_en, title_ja, content='manga', content_rowid='id', tokenize='trigram');
        """)
        with zipfile.ZipFile(src) as z, z.open("manga_dataset.csv") as f:
            for r in csv.DictReader(io.TextIOWrapper(f, "utf-8", newline="")):
                genres = [g for k in ("genres", "themes", "demographics") for g in r[k].split("|") if g]
                if r["type"] in SKIP_TYPES or "Hentai" in genres:
                    continue
                # o endereço do dataset só redireciona para o cdn, único host liberado na CSP
                cover = r["image_url"].replace("https://myanimelist.net/", "https://cdn.myanimelist.net/", 1)
                if not cover.startswith("https://cdn.myanimelist.net/"):
                    cover = None
                added = con.execute(
                    "INSERT OR IGNORE INTO manga VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (int(r["mal_id"]), r["title"], r["title_english"], r["title_japanese"], r["type"], r["status"],
                     number(r["chapters"]), number(r["score"], float), number(r["members"]) or 0,
                     number(r["published_from"][:4]), r["authors"], "|".join(genres), r["synopsis"], cover)).rowcount
                if added:
                    con.executemany("INSERT OR IGNORE INTO genre VALUES(?,?)", [(g, r["mal_id"]) for g in genres])
        con.executescript("""
            INSERT INTO names(names) VALUES('rebuild');
            CREATE INDEX manga_members ON manga(members DESC);
            CREATE INDEX manga_titles ON manga(title, title_en, title_ja);
            CREATE INDEX manga_type ON manga(type, members DESC);
            ANALYZE;
        """)
        con.commit()
    tmp.replace(db)


def build_dict(src, db):
    """Converte o JSON do jmdict-simplified para SQLite."""
    tmp = db.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    con = sqlite3.connect(tmp)
    con.execute("CREATE TABLE entry(id INTEGER PRIMARY KEY, body TEXT)")
    con.execute("CREATE TABLE term(text TEXT, id INTEGER, score INTEGER)")
    with zipfile.ZipFile(src) as z, z.open(z.namelist()[0]) as f:
        words = json.load(f)["words"]
    for i, w in enumerate(words):
        forms = [x["text"] for x in w["kanji"]]
        kana = [x["text"] for x in w["kana"]]
        senses = [{"pos": s["partOfSpeech"], "gloss": [g["text"] for g in s["gloss"]]} for s in w["sense"]]
        usually_kana = any("uk" in s["misc"] for s in w["sense"])
        con.execute("INSERT INTO entry VALUES(?,?)",
                    (i, json.dumps({"kanji": forms, "kana": kana, "senses": senses}, ensure_ascii=False)))
        for x in w["kanji"]:
            con.execute("INSERT INTO term VALUES(?,?,?)", (x["text"], i, 2 * x["common"] + 1))
        for x in w["kana"]:
            # em kana, prefere palavras normalmente escritas assim
            con.execute("INSERT INTO term VALUES(?,?,?)",
                        (x["text"], i, 2 * x["common"] + (2 if usually_kana or not forms else 0)))
    con.execute("CREATE INDEX term_text ON term(text)")
    con.commit()
    con.close()
    tmp.replace(db)


if __name__ == "__main__":
    build(DADOS / "anime-manga.zip", DADOS / "catalogo.db")
    build_dict(DADOS / "jmdict.zip", DADOS / "jmdict.db")
    with closing(sqlite3.connect(DADOS / "capas.db")) as con:  # vazio: o app preenche em Achar por imagem
        con.execute("CREATE TABLE IF NOT EXISTS cover(id INTEGER PRIMARY KEY, hash BLOB)")
