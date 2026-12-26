"""Rode: .venv\\Scripts\\python -X utf8 -m unittest"""
import sqlite3
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path
from unittest import mock

from PIL import Image

import app
import backup
import catalog
import dex
import finder
import lan
import news
import sources
import store
import taste


class Dicionario(unittest.TestCase):
    def test_palavras_flexionadas(self):
        for text, at, term in [("昨日は学校に行かなかった。", 6, "行く"), ("猫が好きだから", 0, "猫"),
                               ("早く食べないと", 2, "食べる"), ("毎日遊んでいる。", 2, "遊ぶ")]:
            with self.subTest(text):
                r = app.lookup(text, at)
                self.assertEqual(r["term"], term)
                self.assertTrue(r["entries"])

    def test_fora_do_texto(self):
        self.assertIsNone(app.lookup("猫", 5))


class Arquivos(unittest.TestCase):
    def test_nao_escapa_da_biblioteca(self):
        for bad in ["..", "../app.py", "a/../../app.py", "C:/Windows/win.ini", ".", ""]:
            with self.subTest(bad), self.assertRaises(ValueError):
                app.inside(app.LIB, bad)

    def test_recorte_na_borda(self):
        with tempfile.TemporaryDirectory() as t:
            old, app.LIB = app.LIB, Path(t)
            try:
                (app.LIB / "S/v1").mkdir(parents=True)
                Image.new("RGB", (400, 600)).save(app.LIB / "S/v1/1.png")
                self.assertTrue(app.crop("S/v1", "1.png", [0, 0, 30, 30]).startswith(b"\xff\xd8"))
                self.assertEqual(app.library()[0]["pages"], 1)
            finally:
                app.LIB = old


class Cartao(unittest.TestCase):
    def test_escapa_html_e_destaca(self):
        n = app.make_note({"id": "S/v1", "page": 2, "sentence": "<i>猫だ", "start": 3, "end": 4,
                           "term": "猫", "reading": "ねこ", "meaning": "1. cat\n2. x"})
        self.assertEqual(n["fields"]["Frase"], "&lt;i&gt;<b>猫</b>だ")
        self.assertEqual(n["fields"]["Significado"], "1. cat<br>2. x")



class Fontes(unittest.TestCase):
    def test_carrega_plugin_e_ignora_quebrado(self):
        with tempfile.TemporaryDirectory() as t:
            ok = "\n".join(f"def {f}(*a): return None" for f in sources.CONTRACT)
            Path(t, "minha.py").write_text(ok)
            Path(t, "quebrada.py").write_text("x = 1")
            self.assertEqual(set(sources.load(Path(t))), {"mangadex", "minha"})

    def test_mangadex_recusa_identificador_forjado(self):
        for bad in ("../x", "", None, "a" * 36):
            with self.subTest(bad), self.assertRaises(ValueError):
                dex.server(bad)

    def test_so_aceita_titulo_exato_ou_id(self):
        def m(i, title, mal=None):
            return {"id": i, "attributes": {"title": {"en": title}, "altTitles": [], "links": {"mal": mal} if mal else None}}
        for data, want in [([m("a", "X"), m("b", "Y", "7")], "b"), ([m("a", "X")], "a"),
                           ([m("a", "X"), m("b", "x")], None), ([m("a", "X", "9")], None), ([m("a", "X 2")], None)]:
            with mock.patch.object(dex, "api", lambda *_: {"data": data}):
                self.assertEqual(dex.find(7, ["X"]), want)

    def test_completa_lacunas_sem_repetir(self):
        def c(n, lang, url=None):
            return {"id": n + lang, "n": n, **({"url": url} if url else {})}
        r = sources.merge([c("1", "pt"), c("3", "pt", "https://x")], [c("1", "en"), c("2", "en"), c("3", "en"), c("10", "en", "https://y")])
        self.assertEqual([x["id"] for x in r], ["1pt", "2en", "3en", "10en"])

    def test_cache_faz_um_so_pedido(self):
        calls, cache = [], dex.Cache(60, 5)
        def load():
            time.sleep(.05)
            calls.append(1)
            return 1
        ts = [threading.Thread(target=cache.get, args=("k", load)) for _ in range(8)]
        [x.start() for x in ts]
        [x.join() for x in ts]
        self.assertEqual(len(calls), 1)

    def test_limite_recusa_em_vez_de_enfileirar(self):
        lim = dex.Throttle(5, 1)
        lim.wait()
        with self.assertRaises(sources.SourceError):
            lim.wait()


class Dados(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        p = mock.patch.object(store, "DB", Path(self.tmp.name) / "u.db")
        p.start()
        self.addCleanup(p.stop)
        store.init()
        news.init()

    def test_progresso_e_estante(self):
        store.save_progress("mal:2", "c", "Cap. 1", "en", "mangadex", 2, 3, 10)
        store.save_progress("mal:2", "c", "Cap. 1", "en", "mangadex", 4, 4, 10)
        self.assertEqual(store.progress("mal:2")["page"], 4)
        for bad in [("x", 0, 1), ("mal:2", 5, 5), ("mal:2", -1, 5)]:
            with self.assertRaises(ValueError):
                store.save_progress(bad[0], "c", "", "en", "", bad[1], bad[1], bad[2])
        store.set_list(2, "lendo")
        store.set_list(2, "lido")
        self.assertEqual([(r["id"], r["list"], r["page"]) for r in store.library()], [(2, "lido", 4)])
        store.save_progress("mal:2", "c", "Cap. 1", "en", "mangadex", 9, 9, 10, 3, 40)
        self.assertEqual((store.progress("mal:2")["n"], store.progress("mal:2")["total"]), (3, 40))
        self.assertEqual(store.chapters_read("mal:2"), {"seen": {"c": 4}, "done": ["c"]})
        with self.assertRaises(ValueError):
            store.save_progress("mal:2", "c", "", "en", "", 0, 0, 5, 41, 40)
        with self.assertRaises(ValueError):
            store.set_list(2, "outra")

    def test_banco_antigo_ganha_colunas_sem_perder_dados(self):
        with store.connect() as con:
            con.execute("DROP TABLE progress")
            con.execute("CREATE TABLE progress(key TEXT PRIMARY KEY, chapter TEXT NOT NULL, label TEXT NOT NULL, lang TEXT NOT NULL,"
                        " source TEXT NOT NULL, page INTEGER NOT NULL, pages INTEGER NOT NULL, updated REAL NOT NULL)")
            con.execute("INSERT INTO progress VALUES('mal:2','c','Cap. 9','en','mangadex',3,20,1.0)")
        store.init()
        store.init()
        p = store.progress("mal:2")
        self.assertEqual((p["label"], p["page"], p["n"]), ("Cap. 9", 3, None))

    def test_wrapped(self):
        for day, chapter, pages in [("2026-01-01", "a", 3), ("2026-01-02", "b", 2), ("2026-02-10", "c", 1)]:
            with store.connect() as con:
                con.executemany("INSERT INTO seen VALUES('mal:2',?,?,?)", [(chapter, p, day) for p in range(pages)])
        w = taste.wrapped("ano", date(2026, 2, 15))
        self.assertEqual((w["pages"], w["days"], w["streak"], w["opened"], w["titles"]), (6, 3, 2, 3, 1))
        self.assertEqual(w["bars"], [("2026-01", 5), ("2026-02", 1)])
        self.assertEqual(taste.wrapped("mes", date(2026, 2, 15))["pages"], 1)
        store.save_progress("mal:2", "z", "", "en", "", 0, 1, 2)
        self.assertEqual(taste.wrapped("tudo")["finished"], 1)

    def test_meta_e_sequencia(self):
        store.set_goal(2)
        with store.connect() as con:
            for day, n in (("2026-03-01", 2), ("2026-03-02", 3), ("2026-03-03", 1)):
                con.executemany("INSERT INTO seen VALUES('mal:2',?,?,?)", [(day, p, day) for p in range(n)])
        self.assertEqual(store.today(date(2026, 3, 3)), {"goal": 2, "pages": 1, "streak": 2})  # hoje ainda dá tempo
        self.assertEqual(store.today(date(2026, 3, 2))["streak"], 2)
        self.assertEqual(store.today(date(2026, 3, 5))["streak"], 0)

    def test_novidade_so_depois_da_primeira_vez(self):
        def ch(*ids):
            return [{"id": i, "n": i} for i in ids]
        store.set_list(2, "lendo")
        for ids, want in ((("1", "2"), []), (("1",), []), (("1", "2", "3"), ["3"]), (("1", "2", "3"), ["3"])):
            news.check(lambda *_: ("mangadex", "en", ch(*ids)))
            self.assertEqual([r["chapter"] for r in news.unread()], want)
        store.save_progress("mal:2", "3", "", "en", "mangadex", 0, 0, 9)
        self.assertEqual(news.unread(), [])
        def fail(*_):
            raise sources.SourceError("fora do ar")
        news.check(fail)
        self.assertEqual((news.state["running"], news.state["error"]), (False, "fora do ar"))

    def test_vocabulario(self):
        w = {"term": "行く", "reading": "いく", "meaning": "1. to go", "sentence": "学校に行く", "start": 3, "end": 5,
             "id": "S/v1", "page": 1, "img": "1.png", "box": [1, 2, 3, 4]}
        store.save_word(w)
        store.save_word({**w, "sentence": "outra"})
        store.word_done("行く", "いく")
        [r] = store.words()
        self.assertEqual((r["times"], r["sentence"], r["anki"], r["box"]), (2, "学校に行く", 1, [1, 2, 3, 4]))
        store.drop_word("行く", "いく")
        self.assertEqual(store.words(), [])

    def test_backup_e_restauracao(self):
        store.set_list(2, "lendo")
        backup.daily()
        data = backup.export()
        store.set_list(2, "")
        store.set_list(3, "lido")
        backup.restore(data)
        self.assertEqual([r["id"] for r in store.library()], [2])
        self.assertTrue(list(backup.folder().glob("antes-de-restaurar-*")))
        other = Path(self.tmp.name) / "x.db"
        con = sqlite3.connect(other)
        con.execute("CREATE TABLE a(b)")
        con.commit()
        con.close()
        for bad in (b"lixo" * 500, other.read_bytes()):
            with self.assertRaises(ValueError):
                backup.restore(bad)
        self.assertEqual([r["id"] for r in store.library()], [2])

    def test_match(self):
        ps = taste.pairs()
        self.assertEqual(len({m["id"] for p in ps for m in p}), 12)
        store.set_list(2, "lido")  # Berserk
        recs = taste.recommend([[a["id"], b["id"]] for a, b in ps])
        self.assertEqual(len(recs), 3)
        self.assertFalse({r["id"] for r in recs} & ({m["id"] for p in ps for m in p} | {2}))
        with self.assertRaises(ValueError):
            taste.recommend([])

    def test_nao_achado_e_lembrado(self):
        find = mock.Mock(return_value=None)
        store.match("mangadex", 1, find)
        store.match("mangadex", 1, find)
        find.assert_called_once()


class Finder(unittest.TestCase):
    def test_capa_escura_com_moldura(self):
        im = Image.effect_noise((40, 60), 90).resize((400, 600)).convert("RGB")
        other = Image.effect_noise((40, 60), 90).resize((400, 600)).convert("RGB")
        framed = Image.new("RGB", (700, 900), "white")
        framed.paste(im.point(lambda v: v * .6), (150, 150))
        with tempfile.TemporaryDirectory() as t, mock.patch.object(finder, "DB", Path(t) / "c.db"):
            with finder.connect() as con:
                con.executemany("INSERT INTO cover VALUES(?,?)", [(i, finder.dhash(x).to_bytes(32)) for i, x in ((1, im), (2, other))])
                con.commit()
            self.assertEqual(finder.by_cover(framed), [{"id": 1, "sure": True}])

    def test_texto_com_erro_de_leitura(self):
        ids = [h["id"] for h in finder.by_text(["進撃の巨入"])]
        self.assertEqual(catalog.get(ids[:1])[ids[0]]["title"], "Shingeki no Kyojin")
        ids = [h["id"] for h in finder.by_text(["東京喰種"])]
        self.assertIn("Tokyo Ghoul", [catalog.get([i])[i]["title"] for i in ids])
        self.assertEqual(finder.by_text(["", "あ", '"*']), [])

    def test_recusa_o_que_nao_e_imagem(self):
        for bad in (b"", b"<svg/>", b"GIF89a"):
            with self.assertRaises(ValueError):
                finder.decode(bad)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):
        return None


class Celular(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        # 127.0.0.2 faz o papel do IP da rede sem abrir nada para fora
        for p in (mock.patch.object(lan, "FILE", Path(t.name) / "c.json"), mock.patch.object(lan, "address", lambda: "127.0.0.2")):
            p.start()
            self.addCleanup(p.stop)
        lan.start(app.Handler, 0)
        self.addCleanup(lan.stop)
        self.base = "http://127.0.0.2:%d" % lan.server.server_port

    def ask(self, path, data=None, **headers):
        req = urllib.request.Request(self.base + path, data, headers)
        try:
            return urllib.request.build_opener(NoRedirect).open(req, timeout=5)
        except urllib.error.HTTPError as e:
            return e

    def test_so_entra_com_a_chave(self):
        for path in ("/", "/app.js", "/api/history", "/capa?id=2", "/entrar", "/entrar?k=errada", "/entrar?k=%C3%A9"):
            with self.subTest(path):
                self.assertEqual(self.ask(path).status, 401)
        self.assertEqual(self.ask("/api/history", Cookie="leitor=errada").status, 401)
        r = self.ask(lan.status()["url"].removeprefix(self.base))
        cookie = r.headers["Set-Cookie"].split(";")[0]
        self.assertEqual((r.status, r.headers["Location"]), (303, "/"))
        self.assertIn("HttpOnly", r.headers["Set-Cookie"])
        self.assertEqual(self.ask("/api/facets", Cookie=cookie).status, 200)
        # o celular não controla o próprio acesso, e outro site não usa o cookie dele
        for path in ("/api/celular", "/api/backup", "/backup"):
            self.assertEqual(self.ask(path, Cookie=cookie).status, 403)
        self.assertEqual(self.ask("/api/restore", b"x", Cookie=cookie, **{"Content-Type": "application/octet-stream"}).status, 403)
        self.assertEqual(self.ask("/api/celular", b'{"on":true}', Cookie=cookie, **{"Content-Type": "application/json"}).status, 403)
        self.assertEqual(self.ask("/api/facets", Cookie=cookie, Origin="http://mau.example").status, 403)
        self.assertEqual(self.ask("/api/facets", Cookie=cookie, Host="mau.example").status, 403)
        lan.save(True, "x" * 32)  # trocar a chave desconecta todos
        self.assertEqual(self.ask("/api/facets", Cookie=cookie).status, 401)

    def test_porta_nao_abre_duas_vezes(self):
        with self.assertRaises(OSError):
            lan.Server(lan.server.server_address, app.Handler)


class Catalogo(unittest.TestCase):
    def test_busca(self):
        self.assertEqual(catalog.search("進撃の巨人")["rows"][0]["title"], "Shingeki no Kyojin")
        self.assertTrue(catalog.search("銀魂")["total"])
        self.assertTrue(all(r["cover"] for r in catalog.search()["rows"]))
        self.assertEqual(catalog.search('" OR 1=1 --')["total"], 0)
        r = catalog.search(genres=["Romance"], type_="Manhwa", order="inexistente")
        self.assertTrue(r["rows"] and all(x["type"] == "Manhwa" for x in r["rows"]))


if __name__ == "__main__":
    unittest.main()
