# Leitor de mangá local

Catálogo, leitura e estudo de japonês num app que roda neste computador (`http://127.0.0.1:4180`).

- **Explorar e Índice:** 60 mil títulos em SQLite, como capa de revista ou lista densa, com busca em inglês, romaji ou japonês.
- **Ler online:** MangaDex pela API pública, com crédito aos grupos e respeito aos limites. Outras fontes: `fontes/LEIA-ME.md`.
- **Achar por imagem:** capa (hash, 5.000 títulos mais populares) ou título em japonês (OCR). Tudo local.
- **Match e Wrapped:** recomendações por escolhas e retrospectiva da leitura.
- **Capítulos novos, meta diária e Palavras:** avisos dos títulos em Lendo, páginas por dia e caderno de vocabulário.
- **Backup:** cópia diária em `dados/backup`, exportar e restaurar.
- **Ler no celular:** o mesmo leitor no navegador do celular, pelo Wi-Fi de casa. Desligado por padrão; entra por QR code.
- **Luz:** claro, papel, noite ou igual ao aparelho, com controle de brilho no leitor.
- **Meus arquivos:** `biblioteca/Série/Volume/` ou `biblioteca/Série/Volume.cbz`, com OCR, dicionário e Anki.
- **Estante e histórico** em `dados/usuario.db`.

Teclas: `←` avança, `→` volta, `D` página dupla, `T` texto do OCR, `Esc` fecha. No Índice: `↑` `↓` navegam, `Enter` abre, `/` busca. No toque: esquerda avança, direita volta, meio mostra os controles.

## Instalar (Windows, Python 3.12)

    python -m venv .venv
    .venv\Scripts\pip install -r requirements.txt

Baixe para `dados/`:

- `jmdict.zip`: o arquivo `jmdict-eng-*.json.zip` de https://github.com/scriptin/jmdict-simplified/releases
- `anime-manga.zip`: https://www.kaggle.com/datasets/patelris/anime-and-manga-dataset-2026

Depois abra com `abrir.cmd`. Testes: `.venv\Scripts\python -X utf8 -m unittest`

## Estrutura

`app.py` servidor, OCR, dicionário e Anki · `catalog.py` catálogo · `store.py` dados do usuário · `sources.py` registro de fontes · `dex.py` MangaDex · `covers.py` capas repassadas sem cópia em disco · `lan.py` acesso pelo celular · `finder.py` busca por imagem · `taste.py` Match e Wrapped, `news.py` avisos · `backup.py` cópias · `static/` interface

## Créditos

Dataset: patelris (CC BY 4.0). Dicionário: JMdict © EDRDG (CC BY-SA 4.0). OCR: mokuro (GPL-3.0). Capítulos: MangaDex e seus grupos.
