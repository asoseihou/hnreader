"""Registro de fontes de capítulos. O contrato está em fontes/LEIA-ME.md."""
import importlib.util
import re
import sys
from pathlib import Path

FOLDER = Path(__file__).resolve().parent / "fontes"
CONTRACT = ("find", "languages", "chapters", "page_count", "image")


class SourceError(Exception):
    """Falha da fonte com mensagem para o usuário."""


def chapter_order(c):
    try:
        return float(c["n"])
    except (TypeError, ValueError):
        return float("inf")


def merge(main, extra):
    """Preenche os números que faltam em `main` (ou que só existem no site da editora) com os de `extra`."""
    have = {c["n"] for c in main if not c.get("url")}
    add = [c for c in extra if c["n"] and c["n"] not in have]
    # um capítulo legível substitui o link externo do mesmo número
    legible = {c["n"] for c in add if not c.get("url")}
    listed = {c["n"] for c in main}
    return sorted([c for c in main if not (c.get("url") and c["n"] in legible)] +
                  [c for c in add if not c.get("url") or c["n"] not in listed], key=chapter_order)


def image_type(b):
    if b[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if b[:4] == b"GIF8":
        return "image/gif"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "image/webp"


def load(folder=FOLDER):
    import dex
    found = {"mangadex": dex}
    for p in sorted(folder.glob("*.py")):
        if not re.fullmatch(r"[a-z0-9_]{1,30}", p.stem) or p.stem in found:
            print(f"Fonte ignorada (nome inválido ou repetido): {p.name}")
            continue
        try:
            spec = importlib.util.spec_from_file_location("fonte_" + p.stem, p)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            missing = [f for f in CONTRACT if not callable(getattr(mod, f, None))]
            if missing:
                raise TypeError("faltam as funções " + ", ".join(missing))
            found[p.stem] = mod
        except Exception as e:  # uma fonte quebrada não pode derrubar o leitor
            print(f"Fonte {p.name} não carregou: {e}", file=sys.stderr)
    return found
