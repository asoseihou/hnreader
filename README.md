# Leitor de mangá local

Catálogo, leitura e estudo de japonês num app de Windows feito em Rust com Tauri.

- **Explorar e Índice:** 60 mil títulos em SQLite, como capa de revista ou lista densa, com busca em inglês, romaji ou japonês, que tolera erros de digitação.
- **Ler online:** MangaDex pela API pública, com crédito aos grupos e respeito aos limites. Capítulos oficiais abrem no site da editora.
- **Achar por imagem:** capa (hash, 5.000 títulos mais populares) ou título em japonês (OCR). Tudo local.
- **Match e Wrapped:** recomendações por escolhas e retrospectiva da leitura.
- **Notificações:** capítulos novos dos títulos em Lendo e lançamentos recomendados por autor, editora ou estilo do que você leu.
- **Meta diária e Palavras:** páginas por dia e caderno de vocabulário.
- **Backup:** cópia diária, exportar e restaurar.
- **Ler no celular:** o mesmo leitor no navegador do celular, pelo Wi-Fi de casa. Desligado por padrão; entra por QR code.
- **Luz:** claro, papel, noite ou igual ao aparelho, com controle de brilho no leitor.
- **Meus arquivos:** `Série/Volume/` ou `Série/Volume.cbz`, com OCR, dicionário e Anki.
- **Estante e histórico** com progresso por capítulo; "Já li até…" marca o que você leu fora do app.

Teclas: `←` avança, `→` volta, `D` página dupla, `T` texto do OCR, `Esc` fecha. No Índice: `↑` `↓` navegam, `Enter` abre, `/` busca. No toque: esquerda avança, direita volta, meio mostra os controles.

## Site

`static/`, `api/` e `middleware.js` rodam na Vercel, atrás de senha. A senha fica na variável `LEITOR_PASSWORD`; sem ela, ninguém entra.

## Créditos

Dataset: patelris (CC BY 4.0). Dicionário: JMdict © EDRDG (CC BY-SA 4.0). Análise de frases: Lindera e IPADIC. OCR: mokuro (GPL-3.0). Capítulos: MangaDex e seus grupos.
