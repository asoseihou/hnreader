"""Rode: .venv\\Scripts\\python -X utf8 -m unittest"""
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

import app
import catalog
import dex
import sources
import store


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

    def test_progresso_e_estante(self):
        store.save_progress("mal:2", "c", "Cap. 1", "en", "mangadex", 3, 10)
        store.save_progress("mal:2", "c", "Cap. 1", "en", "mangadex", 4, 10)
        self.assertEqual(store.progress("mal:2")["page"], 4)
        for bad in [("x", 0, 1), ("mal:2", 5, 5), ("mal:2", -1, 5)]:
            with self.assertRaises(ValueError):
                store.save_progress(bad[0], "c", "", "en", "", bad[1], bad[2])
        store.set_list(2, "lendo")
        store.set_list(2, "lido")
        self.assertEqual(store.library(), [{"id": 2, "list": "lido"}])
        with self.assertRaises(ValueError):
            store.set_list(2, "outra")

    def test_nao_achado_e_lembrado(self):
        find = mock.Mock(return_value=None)
        store.match("mangadex", 1, find)
        store.match("mangadex", 1, find)
        find.assert_called_once()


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
