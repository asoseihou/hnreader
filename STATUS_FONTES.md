# Status e Arquitetura das Fontes Externas e Deploy Vercel

Este documento detalha o funcionamento, arquitetura e estado dos extratores de mangá no **HN Reader**, tanto na versão Desktop (Tauri/Rust) quanto na versão Web (Vercel Serverless).

---

## 1. Arquitetura Geral

O aplicativo opera em duas modalidades com paridade funcional para leitura externa:

1. **Desktop (Tauri + Rust)**:
   - Backend nativo em `src-tauri/src/sources.rs`.
   - Banco de dados SQLite local para histórico, vocabulário e catálogo MAL.
   - Servidor HTTP interno Axum na porta `4180`.

2. **Web / Vercel (Serverless)**:
   - Arquivos estáticos servidos nativamente pela pasta `public/`.
   - **Uma única Serverless Function** em `api/index.js` (com rewrites no `vercel.json`), respeitando o limite de até 12 funções do plano Hobby da Vercel.
   - Módulos auxiliares com prefixo `_` (`api/_sources.js`, `api/_dex.js`, `api/_auth.js`, `api/_catalog.js`) que não contam como funções serverless.
   - Histórico, progresso de leitura e estante persistidos no `localStorage` do dispositivo (celular ou PC).

---

## 2. Por que Ocorriam Pulos de Capítulos e Como Foi Resolvido

### O Problema do MangaDex e Licenciamento:
Muitos mangás de grande sucesso (como *Jujutsu Kaisen*, *My Hero Academia*, *Chainsaw Man*, *Demon Slayer*) são licenciados internacionalmente pela Shueisha / VIZ Media / MangaPlus.
No **MangaDex oficial**, as editoras exigem a remoção dos capítulos traduzidos:
- Por exemplo, em *Jujutsu Kaisen*, o MangaDex mantém apenas os capítulos de degustação (1 ao 4) e alguns capítulos semanais recentes (143 ao 145). Todos os capítulos do 5 ao 142 e do 146 ao 271 são removidos do MangaDex.
- Quando o leitor consultava apenas o MangaDex, o leitor exibia apenas 4 a 8 capítulos, pulando dezenas de capítulos no meio!

### A Solução: Unificação e Preenchimento Automático entre Fontes (`chapters-all`)
Implementamos um combinador inteligente em `api/index.js` e `api/_sources.js`:
1. Quando um mangá é aberto na ficha, o sistema consulta o MangaDex E, em paralelo, busca pelo título nas fontes externas (**MangaPill**, **WeebCentral**, **MangaKatana**, **MangaBuddy**).
2. Enquanto o MangaDex tem apenas 4 capítulos de *Jujutsu Kaisen*, o **MangaPill tem 277 capítulos**, o **WeebCentral tem 272 capítulos** e o **MangaKatana tem 293 capítulos**!
3. O combinador junta todas as edições por número canônico (`n:1`, `n:2`, ...), ordenando cronologicamente e **preenchendo automaticamente todos os capítulos que faltavam** no MangaDex.
4. O resultado para *Jujutsu Kaisen* passa de 4 capítulos para **329 capítulos completos** (do 1 ao 271 sem nenhum buraco ou pulo), com até 4 fontes alternativas disponíveis por capítulo!

---

## 3. Estado das Fontes Externas

| Fonte | Busca | Capas | Detalhes | Capítulos | Páginas | Referer Necessário |
|---|---|---|---|---|---|---|
| **MangaDex** | API Oficial | `uploads.mangadex.org` via `cover_art` | API Oficial | Feed ordenado | `@at-home` network | Não |
| **MangaPill** | HTML Scraping | CDN Detective Conan | HTML Scraping | HTML Scraping | CDN direto | `https://mangapill.com/` |
| **WeebCentral** | HTMX / Search Data | CDN CompSci88 | HTML Scraping | Full Chapter List | Scans Lastation | `https://weebcentral.com/` |
| **MangaKatana** | HTML Scraping | CDN Katana (`wrap_img`) | HTML Scraping | HTML Scraping | Token Script `thzq` | `https://mangakatana.com/` |
| **MangaBuddy** | SSR Next.js | CDN CMZ | SSR Next.js | SSR Next.js | SSR Next.js | `https://comizy.io/` |

---

## 4. Endpoints e Roteamento (`api/index.js`)

Todos os endpoints são atendidos pela função centralizadora `api/index.js`:

- `POST /api/auth`: Validação de senha e emissão de token (`V0UNL9p7bK2;`).
- `GET /api/sources`: Retorna o mapa de fontes disponíveis.
- `GET /api/search?source=&q=`: Busca agregada (`source=externas`) ou individual. Sem `q`, retorna títulos populares mundiais com IDs reais validados.
- `GET /api/ext?source=&id=`: Ficha detalhada do mangá na fonte.
- `GET /api/chapters?source=&ref=`: Lista completa de capítulos.
- `GET /api/chapters-all?id=&source=&lang=&fill=`: Capítulos combinados de todas as fontes com preenchimento de lacunas.
- `GET /api/pages?source=&chapter=`: Contagem e lista de páginas do capítulo.
- `GET /capa?source=&id=`: Proxy de capa com cabeçalhos de CDN e cache em memória.
- `GET /page?source=&chapter=&n=`: Proxy de página individual com suporte a referer e streaming.
- `GET /api/facets`, `/api/today`, `/api/news`, `/api/shelf`, `/api/history`, `/api/library`, `/api/ocr`, `/api/match`, `/api/wrapped`, `/api/words`: Endpoints de compatibilidade e sincronização.
