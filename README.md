# Leitor de mangá local

Catálogo, leitura e estudo de japonês num app de Windows feito em Rust com Tauri.

- **Explorar e Índice:** 60 mil títulos em SQLite, como capa de revista ou lista densa, com busca em inglês, romaji ou japonês, que tolera erros de digitação.
- **Ler online:** MangaDex pela API pública, com crédito aos grupos e respeito aos limites. Capítulos oficiais abrem no site da editora.
- **Achar por imagem:** capa (hash, 5.000 títulos mais populares) ou título em japonês (OCR). Tudo local.
- **Match e Wrapped:** recomendações por escolhas e retrospectiva da leitura.
- **Capítulos novos, meta diária e Palavras:** avisos dos títulos em Lendo, páginas por dia e caderno de vocabulário.
- **Backup:** cópia diária, exportar e restaurar.
- **Ler no celular:** o mesmo leitor no navegador do celular, pelo Wi-Fi de casa. Desligado por padrão; entra por QR code.
- **Luz:** claro, papel, noite ou igual ao aparelho, com controle de brilho no leitor.
- **Meus arquivos:** `Série/Volume/` ou `Série/Volume.cbz`, com OCR, dicionário e Anki.
- **Estante e histórico** com progresso por capítulo; "Já li até…" marca o que você leu fora do app.

Teclas: `←` avança, `→` volta, `D` página dupla, `T` texto do OCR, `Esc` fecha. No Índice: `↑` `↓` navegam, `Enter` abre, `/` busca. No toque: esquerda avança, direita volta, meio mostra os controles.

## Instalar

Abra o `Leitor de mangá_<versão>_x64-setup.exe`. Não pede administrador, e catálogo e dicionário já vêm dentro.

- Seus dados ficam em `%APPDATA%\io.github.asoseihou.leitormanga`; seus volumes, em `Documentos\Leitor de mangá`.
- O OCR é opcional: **Meus arquivos → Instalar o OCR** baixa Python e modelos (cerca de 1,5 GB). Para tirar, apague a pasta `ocr` dos dados.
- Com o celular ligado, fechar a janela deixa o leitor na bandeja; **Sair** encerra.
- Vindo da versão 0.4: exporte em **Backup** e restaure aqui.

## Compilar

Rust, `cargo install tauri-cli` e, em `dados/`:

- `jmdict.zip`: o arquivo `jmdict-eng-*.json.zip` de https://github.com/scriptin/jmdict-simplified/releases
- `anime-manga.zip`: https://www.kaggle.com/datasets/patelris/anime-and-manga-dataset-2026

Depois:

    python ferramentas/preparar.py
    cd src-tauri
    cargo test
    cargo tauri build

Para testar sem tocar nos dados reais, defina `LEITOR_DADOS` com uma pasta vazia e use `cargo run`.

## Estrutura

Em `src-tauri/src`: `main.rs` janela e bandeja · `http.rs` servidor · `store.rs` dados do usuário · `catalog.rs` catálogo e capas · `dex.rs` MangaDex · `words.rs` dicionário e Anki · `local.rs` volumes e OCR · `finder.rs` busca por imagem · `lan.rs` celular · `news.rs` avisos · `backup.rs` cópias · `taste.rs` Match e Wrapped. Interface em `static/`.

## Créditos

Dataset: patelris (CC BY 4.0). Dicionário: JMdict © EDRDG (CC BY-SA 4.0). Análise de frases: Lindera e IPADIC. OCR: mokuro (GPL-3.0). Capítulos: MangaDex e seus grupos.
