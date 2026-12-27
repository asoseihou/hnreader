# Status e Arquitetura das Fontes Externas e Deploy Vercel

Este documento detalha o funcionamento, arquitetura e estado dos extratores de mangá no **HN Reader**, tanto na versão Desktop (Tauri/Rust) quanto na versão Web (Vercel Serverless).

---

## 1. Arquitetura Geral

O aplicativo opera em duas modalidades. OCR, dicionário, Anki, busca por imagem, backup e aviso de capítulo novo existem só no PC:

1. **Desktop (Tauri + Rust)**:
   - Backend nativo em `src-tauri/src/sources.rs`.
   - Banco de dados SQLite local para histórico, vocabulário e catálogo MAL.
   - Servidor HTTP interno Axum na porta `4180`.

2. **Web / Vercel (Serverless)**:
   - As telas são as mesmas do app, servidas direto de `static/`.
   - `middleware.js` roda antes de tudo e barra quem não entrou, inclusive nos arquivos.
   - Uma única função em `api/index.js`; os módulos com prefixo `_` não viram rotas.
   - Catálogo do MyAnimeList em `api/_catalogo.json.gz`, gerado por `ferramentas/catalogo_web.py`.
   - Histórico, progresso, estante e meta ficam no navegador de cada pessoa (`static/web.js`).

---

## 2. Senha do site

- A senha existe só na variável `LEITOR_PASSWORD` da Vercel. Nada no código, nem valor padrão.
- Sem a variável, ou sem o Redis de tentativas, ninguém entra.
- Três erros bloqueiam o endereço de quem tentou por 24 horas. O Redis (Upstash, plano grátis) guarda só a contagem.
- Trocar a senha na Vercel e publicar de novo desconecta todo mundo.
- O app do PC não usa senha.

---

## 3. Estado das Fontes Externas

| Fonte | Busca | Capas | Detalhes | Capítulos | Páginas | Referer Necessário |
|---|---|---|---|---|---|---|
| **MangaDex** | API Oficial | `uploads.mangadex.org` via `cover_art` | API Oficial | Feed ordenado | `@at-home` network | Não |
| **MangaPill** | HTML Scraping | CDN Detective Conan | HTML Scraping | HTML Scraping | CDN direto | `https://mangapill.com/` |
| **WeebCentral** | HTMX / Search Data | CDN CompSci88 | HTML Scraping | Full Chapter List | Scans Lastation | `https://weebcentral.com/` |
| **MangaKatana** | HTML Scraping | CDN Katana | HTML Scraping | HTML Scraping | Token Script `thzq` | `https://mangakatana.com/` |
| **MangaBuddy** | SSR Next.js | CDN CMZ | SSR Next.js | SSR Next.js | SSR Next.js | `https://comizy.io/` |

---

## 4. Endpoints e Roteamento (`api/index.js`)

Todos os endpoints são atendidos pela função centralizadora `api/index.js`:

- `GET` e `POST /api/auth`: tela de senha e entrada. A única rota aberta.
- `GET /api/sources`: Retorna o mapa de fontes disponíveis.
- `GET /api/search`: catálogo com filtros; com `source`, busca na fonte externa.
- `GET /api/ext?source=&id=`: Ficha detalhada do mangá na fonte.
- `GET /api/chapters?source=&ref=`: Lista completa de capítulos.
- `GET /api/chapters-all?id=&lang=&fill=`: capítulos de um título do catálogo, pelo MangaDex.
- `GET /api/pages?source=&chapter=`: Contagem e lista de páginas do capítulo.
- `GET /capa?source=&id=`: Proxy de capa com cabeçalhos de CDN e cache.
- `GET /page?source=&chapter=&n=`: Proxy de página individual com suporte a referer e streaming.
- `GET /api/facets`, `/api/manga`, `/api/catalog`, `/api/match`: dados do catálogo.

---

## 5. Como Adicionar ou Corrigir Novas Fontes

Para adicionar uma nova fonte em simultâneo:

1. **No Backend Vercel (`api/_sources.js`)**:
   - Adicione o id da fonte no objeto `SOURCES` e o referer em `REFERERS`.
   - Implemente as 5 funções: `search<Fonte>`, `detail<Fonte>`, `chapters<Fonte>`, `pages<Fonte>`.
   - Adicione os casos nos switches de `search()`, `detail()`, `chapters()`, `pages()` e no array de `aggregateSearch()`.

2. **No Backend Desktop (`src-tauri/src/sources.rs`)**:
   - Adicione a variante no enum `Source`.
   - Implemente as funções correspondentes em Rust utilizando `fetch_html` e regex tolerante.
