// Telas de Finder, Match, Wrapped, Palavras, Backup e Ler no celular. Usa os utilitários de app.js.
const hitCard=(m,sub)=>card(link('m',m.id),nameOf(m),sub,coverOf(m.id,m.cover))

// ---------- achar por imagem ----------
async function findPage(signal){
  const input=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp',hidden:true,onchange:()=>input.files[0]&&run(input.files[0])})
  const preview=el('img',{alt:'Imagem escolhida',hidden:true}),out=el('div',{role:'status'}),index=el('p')
  const drop=el('button',{className:'drop',onclick:()=>input.click(),ondragover:e=>e.preventDefault(),
    ondrop:e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f)run(f)}},'Clique, arraste ou cole uma imagem (Ctrl+V)')
  const paste=e=>{const f=[...e.clipboardData.files][0];if(f)run(f)}
  document.addEventListener('paste',paste,{signal})
  show(signal,el('h1',{textContent:'Achar por imagem'}),
    el('p',{textContent:'Capas inteiras funcionam melhor; recorte rente à borda. Páginas são reconhecidas só se tiverem o título em japonês. A imagem não sai do seu computador.'}),
    index,input,el('div',{className:'finder'},drop,preview),out)
  const covers=async()=>{
    const s=await api('/api/covers',null,signal)
    index.replaceChildren(s.running?`Preparando capas: ${s.done} de ${s.total}. Já dá para buscar nas prontas.`:s.done<s.total*.98?`${s.done} de ${s.total} capas prontas. ${s.error||''} `:'')
    if(s.running)poll=setTimeout(()=>covers().catch(()=>{}),2000)
    else if(s.done<s.total*.98)index.append(el('button',{textContent:'Preparar capas (cerca de 20 MB)',onclick:async()=>{try{await post('/api/covers',{});covers()}catch(e){flash(e.message)}}}))
  }
  covers().catch(e=>{if(!signal.aborted)flash(e.message)})
  let turn=0
  async function run(file){
    const mine=++turn
    if(preview.src)URL.revokeObjectURL(preview.src)
    preview.src=URL.createObjectURL(file);preview.hidden=false
    const cover=el('div',{},'Comparando capas…'),text=el('div',{},'Lendo o texto… a primeira vez demora mais.')
    out.replaceChildren(cover,text)
    const ask=async(kind,box,title,none)=>{
      try{
        const r=await fetch('/api/find/'+kind,{method:'POST',headers:{'Content-Type':file.type||'image/unknown'},body:file,signal}),v=await r.json()
        if(!r.ok)throw Error(v.error)
        if(mine!==turn)return
        box.replaceChildren(el('h2',{textContent:title}),...(v.text.length?[el('p',{lang:'ja',textContent:v.text.join(' / ')})]:[]),
          v.hits.length?el('div',{className:'grid'},...v.hits.map(m=>hitCard(m,m.sure?'Provável':'Possível'))):el('p',{textContent:none}))
      }catch(e){if(!signal.aborted&&mine===turn)box.replaceChildren(el('p',{textContent:e.message}))}
    }
    await ask('cover',cover,'Pela capa','Nenhuma capa parecida.')
    await ask('text',text,'Pelo texto','Nenhum título encontrado no texto.')
  }
}

// ---------- match ----------
async function matchPage(signal){
  const pairs=await api('/api/match',null,signal),picks=[]
  const step=async i=>{
    if(i<pairs.length){
      const [a,b]=pairs[i],option=(m,other)=>el('button',{className:'pick',onclick:()=>{picks.push([m.id,other.id]);step(i+1)}},
        picture(coverOf(m.id,m.cover,true)),el('strong',{textContent:nameOf(m),lang:nameLang(m)}),el('small',{textContent:(m.genres||'').split('|').filter(Boolean).slice(0,3).join(' · ')}))
      return show(signal,el('div',{className:'mt'},el('div',{},el('h1',{textContent:'Qual você leria?'}),el('div',{className:'dots',ariaHidden:'true'},...pairs.map((_,k)=>el('i',{className:k<=i?'on':''}))),
        el('p',{textContent:`${i+1} de ${pairs.length}`}),el('button',{textContent:'Pular este par',onclick:()=>step(i+1)})),option(a,b),option(b,a)))
    }
    const again=el('button',{textContent:'Jogar de novo',onclick:route})
    if(!picks.length)return show(signal,el('p',{textContent:'Você pulou todos os pares.'}),again)
    try{
      const recs=await post('/api/match',{picks})
      show(signal,el('h1',{textContent:'Para você'}),el('div',{className:'grid'},...recs.map(m=>hitCard(m,'Por '+m.why.join(', ')))),el('p',{},again))
    }catch(e){show(signal,el('p',{textContent:e.message}),again)}
  }
  await step(0)
}

// ---------- wrapped ----------
const PERIODS={mes:'Este mês',ano:'Este ano',tudo:'Desde o começo'}
async function wrappedPage(signal,[period='ano']){
  const w=await api('/api/wrapped',{period},signal),n=x=>x.toLocaleString('pt-BR')
  const head=[el('h1',{textContent:{mes:'Seu mês',ano:'Seu ano',tudo:'Sua história'}[period]+' em mangá'}),el('div',{className:'row'},select(PERIODS,period,'Período',v=>location.hash=link('wrapped',v)))]
  if(!w.pages)return show(signal,...head,el('p',{textContent:'Nada lido neste período.'}))
  const max=Math.max(...w.bars.map(b=>b[1])),stat=(v,t)=>el('div',{},el('strong',{textContent:n(v)}),t)
  const label=d=>new Date(d+(d.length===7?'-01':'')+'T12:00').toLocaleDateString('pt-BR',d.length===7?{month:'short',year:'2-digit'}:{day:'numeric'})
  show(signal,el('div',{className:'wr'},el('div',{className:'stats'},...head,stat(w.pages,'páginas'),stat(w.titles,'títulos'),stat(w.opened,'capítulos abertos'),stat(w.finished,'capítulos terminados'),stat(w.days,'dias de leitura'),stat(w.streak,'dias seguidos no recorde')),
    el('div',{},el('h2',{textContent:period==='mes'?'Páginas por dia':'Páginas por mês'}),
    el('ul',{className:'bars'},...w.bars.map(([d,v])=>{const bar=el('span');bar.style.height=v/max*85+'%';return el('li',{},n(v),bar,label(d))})),
    el('h2',{textContent:'Mais lidos'}),
    el('div',{className:'grid'},...w.top.map(m=>{const ext=extKey(m.key),local=m.key.startsWith('local:'),id=m.key.slice(local?6:4);return card(ext?link('ext',...ext):link(local?'local':'m',id),nameOf(m)||id,n(m.pages)+' páginas',ext?extCover(...ext):coverOf(id,m.cover))})),
    ...(!w.genres.length?[]:[el('h2',{textContent:'Gêneros'}),el('p',{textContent:w.genres.map(([g,v])=>`${g} (${n(v)} p.)`).join(' · ')})]))))
}

// ---------- ler no celular ----------
const RULE='New-NetFirewallRule -DisplayName "Leitor de manga" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4180 -RemoteAddress LocalSubnet -Profile Any'
async function phonePage(signal,_,q,s){
  s??=await api('/api/celular',null,signal)
  const act=(textContent,body,className='')=>el('button',{textContent,className,onclick:async()=>{try{phonePage(signal,_,q,await post('/api/celular',body))}catch(e){flash(e.message)}}})
  const step=t=>el('li',{textContent:t})
  if(!s.on)return show(signal,el('h1',{textContent:'Ler no celular'}),
    el('p',{textContent:'O celular abre este mesmo leitor pelo navegador, com seu progresso, sua estante e seus arquivos. Seus arquivos saem deste computador, e os capítulos e as capas vêm das fontes na hora, sem ficar guardados no computador.'}),
    el('p',{textContent:'Só aparelhos no seu Wi-Fi que lerem o QR code conseguem entrar.'}),act('Ligar',{on:true},'go'))
  show(signal,el('h1',{textContent:'Ler no celular'}),el('ol',{},step('Conecte o celular ao mesmo Wi-Fi deste computador.'),step('Aponte a câmera para o QR code e abra o endereço.'),step('Deixe o computador ligado e o leitor aberto enquanto lê.')),
    el('img',{className:'qr',src:s.qr,alt:'QR code para entrar no leitor'}),
    el('p',{className:'dim',textContent:'O QR code dá acesso ao leitor: não compartilhe a imagem. A conexão não é criptografada, então use só em uma rede sua.'}),
    el('h2',{textContent:'Não abriu no celular?'}),el('p',{},'O Firewall do Windows pode estar bloqueando. Se ele perguntar, permita. Se não perguntar, abra o PowerShell como administrador e rode: ',el('code',{textContent:RULE})),
    el('div',{className:'row'},act('Desligar',{on:false}),act('Desconectar todos os celulares',{on:true,reset:true})))
}

// ---------- palavras ----------
async function wordsPage(signal){
  const rows=await api('/api/words',null,signal)
  const row=w=>{
    const li=el('li'),anki=el('button',{textContent:w.anki?'No Anki ✓':'+ Anki',disabled:!!w.anki,onclick:async()=>{
      anki.disabled=true
      try{await post('/api/anki',{...w,id:w.origin});anki.textContent='No Anki ✓'}catch(e){anki.disabled=false;flash(e.message)}
    }}),drop=el('button',{textContent:'Apagar',onclick:async()=>{try{await post('/api/words',{term:w.term,reading:w.reading,drop:true});li.remove()}catch(e){flash(e.message)}}})
    drop.setAttribute('aria-label','Apagar '+w.term)
    li.append(el('div',{},el('strong',{lang:'ja',textContent:w.term}),' ',el('span',{className:'dim',lang:'ja',textContent:w.reading}),
        el('p',{lang:'ja'},w.sentence.slice(0,w.start),el('b',{textContent:w.sentence.slice(w.start,w.end)}),w.sentence.slice(w.end)),
        el('p',{textContent:w.meaning.split('\n').slice(0,2).join('  ')}),
        el('small',{},el('a',{href:link('local',w.origin),textContent:w.origin}),` · p. ${w.page} · ${w.times===1?'1 consulta':w.times+' consultas'}`)),
      el('div',{className:'row'},anki,drop));return li}
  show(signal,el('h1',{textContent:'Palavras'}),el('p',{textContent:rows.length?`${rows.length} ${rows.length===1?'palavra consultada':'palavras consultadas'} no dicionário.`:'Vazio. Toque em uma palavra ao ler um volume de Meus arquivos com OCR, e ela aparece aqui.'}),
    el('ul',{className:'words'},...rows.map(row)))
}

// ---------- backup ----------
async function dataPage(signal){
  const s=await api('/api/backup',null,signal)
  const file=el('input',{type:'file',accept:'.db',hidden:true,onchange:async()=>{
    const f=file.files[0];file.value='';if(!f||!confirm(`Trocar sua estante, progresso e palavras pelos de "${f.name}"? Os dados atuais são copiados antes.`))return
    try{const r=await fetch('/api/restore',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:f}),v=await r.json();if(!r.ok)throw Error(v.error);flash('Restaurado. Cópia anterior: '+v.saved);route()}catch(e){flash(e.message)}
  }})
  show(signal,el('h1',{textContent:'Backup'}),el('p',{textContent:'Ao abrir, o leitor copia uma vez por dia sua estante, progresso, palavras e meta, e guarda as 14 últimas cópias diárias.'}),
    el('p',{},s.last?`Última cópia: ${s.last}. Pasta: `:'Nenhuma cópia ainda. Pasta: ',el('code',{textContent:s.folder})),
    el('p',{textContent:'Essas cópias ficam neste computador. Exporte de vez em quando para um pendrive ou outro lugar.'}),
    el('div',{className:'row'},el('a',{className:'go',href:'/backup',textContent:'Exportar'}),file,el('button',{textContent:'Restaurar de um arquivo',onclick:()=>file.click()})),
    el('h2',{textContent:'Capítulos novos'}),el('p',{textContent:'Os títulos em Lendo são verificados a cada 6 horas com o leitor aberto. A primeira verificação só memoriza o que já existe.'}),
    el('button',{textContent:'Verificar agora',onclick:async()=>{try{await post('/api/news',{});flash('Verificando. As novidades aparecem no sino.')}catch(e){flash(e.message)}}}))
}

// ---------- avisos ----------
// Site da edição original -> editora. É o único sinal de editora que o MangaDex traz.
const EDITORAS={Shueisha:'shonenjumpplus.com shonenjump.com tonarinoyj.jp youngjump.jp ynjn.jp s-manga.net shueisha.co.jp',Kodansha:'pocket.shonenmagazine.com comic-days.com yanmaga.jp shonen-sirius.com kodansha.co.jp',
  Shogakukan:'sunday-webry.com websunday.net gekkansunday.net manga-one.com bigcomics.jp corocoro.jp shogakukan.co.jp',Kadokawa:'comic-walker.com kadokawa.co.jp','Square Enix':'manga-up.com ganganonline.com square-enix.com',
  Hakusensha:'hanayume.com younganimal.com hakusensha.co.jp','Akita Shoten':'youngchampion.jp championcross.jp akitashoten.co.jp',Futabasha:'futabanet.jp comic-action.com futabasha.co.jp',Shinchosha:'kuragebunch.com shinchosha.co.jp',
  'Mag Garden':'magcomi.com',Overlap:'comic-gardo.com',Ichijinsha:'ichijinsha.co.jp ichicomi.com','Hobby Japan':'firecross.jp','TO Books':'to-corona-ex.com',AlphaPolis:'alphapolis.co.jp','Earth Star':'comic-earthstar.com',
  'Shonen Gahosha':'shonengahosha.co.jp',Nihonbungeisha:'nihonbungeisha.co.jp',Kakao:'page.kakao.com',Naver:'comic.naver.com series.naver.com webtoons.com'}
function editora(raw){
  let host;try{host=new URL(raw).hostname}catch{return ''}
  return Object.keys(EDITORAS).find(k=>EDITORAS[k].split(' ').some(d=>host===d||host.endsWith('.'+d)))||''
}
// Cada lançamento entra no motivo mais forte: autor já lido, editora já lida ou etiquetas parecidas.
function recommend({read,fresh,known},langs){
  const skip=new Set([...known.map(String),...read.map(m=>m.id)]),year=new Date().getFullYear()
  const authors=new Map(read.flatMap(m=>m.authors.map(a=>[a.id,a.name]))),pubs=new Set(read.map(m=>editora(m.raw)).filter(Boolean))
  const count=list=>{const n={};for(const t of list.flatMap(m=>m.tags))n[t]=(n[t]||0)+1;return n},mine=count(read),freq=count(fresh)
  const weight=t=>(mine[t]||0)/read.length*Math.log(fresh.length/freq[t]),out={autor:[],editora:[],parecido:[]}
  for(const m of fresh){
    if(skip.has(m.id)||m.mal&&skip.has(String(m.mal))||m.year&&m.year<year-1)continue
    const score=m.tags.reduce((s,t)=>s+weight(t),0)/Math.sqrt(m.tags.length||1),who=m.authors.find(a=>authors.has(a.id)),pub=editora(m.raw)
    const add=(kind,why)=>out[kind].push({id:m.id,title:m.title,title_en:m.title_en,title_ja:m.title_ja,created:m.created,score,why})
    if(who)add('autor','De '+who.name)
    else if(!m.langs.some(l=>langs.includes(l)))continue // sem idioma que você leia, só interessa se for do autor
    else if(pubs.has(pub))add('editora',pub)
    else{const both=m.tags.filter(t=>weight(t)>0).sort((a,b)=>weight(b)-weight(a));if(both.length>1)add('parecido',both.slice(0,3).join(' · '))}
  }
  for(const k in out)out[k]=out[k].sort((a,b)=>b.score-a.score).slice(0,12)
  return out
}
const stored=(k,none)=>{try{return JSON.parse(localStorage.getItem(k))||none}catch{return none}}
async function releases(force,signal){
  const old=stored('leitor_lancamentos')
  if(!force&&old&&Date.now()-old.at<6*3600e3)return old
  const raw=await api('/api/releases',null,signal),v={at:Date.now(),empty:!raw.read.length,...recommend(raw,[prefs.lang,'pt-br','en'])}
  if(!v.empty)localStorage.setItem('leitor_lancamentos',JSON.stringify(v));return v
}
const KINDS={autor:'De autores que você leu',editora:'De editoras que você leu',parecido:'Parecidos com o que você lê'}
// Lançamento apagado não volta; os capítulos são apagados no servidor.
// No site, o que foi visto e apagado fica na conta (WEB) e vale em todos os aparelhos.
const dropped=()=>new Set(window.WEB?.marks?WEB.marks(2):stored('leitor_apagados',[]))
const drop=ids=>window.WEB?.mark?WEB.mark(ids,2):localStorage.setItem('leitor_apagados',JSON.stringify([...dropped(),...ids].slice(-1000)))
// O MangaDex às vezes tem duas fichas do mesmo título: fica a primeira.
const sameTitle=m=>(m.title_ja||m.title||m.id).toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')||m.id
const releaseRows=r=>{const gone=dropped(),had=new Set();return Object.keys(KINDS).flatMap(kind=>(r?.[kind]||[]).filter(m=>!gone.has(m.id)&&!had.has(sameTitle(m))&&had.add(sameTitle(m))).map(m=>({kind,...m})))}
// Uma linha por mangá: abre no capítulo novo mais antigo e diz quantos são.
function perManga(rows){
  const by=new Map(),num=n=>parseFloat(String(n.canon||n.label).replace(/^\D+/,''))||0
  for(const n of rows)by.set(n.key,[...(by.get(n.key)||[]),n])
  return [...by.values()].map(l=>{const s=[...l].sort((a,b)=>num(a)-num(b));return {...s[0],all:l,label:l.length>1?`${l.length} capítulos novos, a partir de ${s[0].label}`:s[0].label}})
}
const ALERTS=20
const shownAlerts=(news,r)=>{const chapters=perManga(news.rows).slice(0,ALERTS);return {chapters,titles:releaseRows(r).slice(0,ALERTS-chapters.length)}}
const alertIds=(news,r)=>{const s=shownAlerts(news,r);return [...s.chapters.flatMap(n=>n.all.map(c=>c.key+' '+(c.canon||c.chapter))),...s.titles.map(m=>m.id)]}
const seenAlerts=()=>new Set(window.WEB?.marks?WEB.marks(1):stored('leitor_avisos',[]))
// o número conta mangás, não capítulos
const unseen=(news,r)=>{const seen=seenAlerts(),s=shownAlerts(news,r);return s.chapters.filter(n=>n.all.some(c=>!seen.has(c.key+' '+(c.canon||c.chapter)))).length+s.titles.filter(m=>!seen.has(m.id)).length}
function setBadge(n){$('badge').textContent=n>99?'99+':n;$('badge').hidden=!n;$('bell').setAttribute('aria-label',n?`Notificações: ${n} não vistas`:'Notificações')}
async function badge(){
  if(window.WEB?.sync)await WEB.sync().catch(()=>{}) // primeiro o que já foi visto em outro aparelho
  const news=await api('/api/news').catch(()=>({rows:[]}))
  // durante a leitura não disputa a rede com as páginas
  const r=$('reader').hidden?await releases().catch(()=>null):stored('leitor_lancamentos')
  if(!$('alerts').open)setBadge(unseen(news,r))
}
let drawing=0,changed=false
async function drawAlerts(){
  const turn=++drawing,body=$('alerts-body'),stale=()=>turn!==drawing||!$('alerts').open
  const act=(textContent,run,disabled=false)=>el('button',{textContent,disabled,onclick:async()=>{try{await run();changed=true;drawAlerts()}catch(e){body.prepend(el('p',{role:'alert',textContent:e.message}))}}})
  const item=(href,img,title,sub,run)=>{
    const x=act('✕',run);x.setAttribute('aria-label','Apagar: '+title)
    return el('li',{},el('a',{href},el('span',{className:'cover'},img?picture(img):'Sem capa'),el('span',{},el('strong',{textContent:title}),el('small',{textContent:sub}))),x)
  }
  let news,r=null,error
  try{news=await api('/api/news')}catch(e){if(!stale())body.replaceChildren(el('p',{textContent:e.message}));return}
  const draw=waiting=>{
    if(stale())return
    const all=releaseRows(r),{chapters,titles:rows}=shownAlerts(news,r),part=(title,list)=>list.length?[el('h3',{textContent:title}),el('ul',{},...list)]:[]
    const parts=[...part('Capítulos novos',chapters.map(n=>{const t=nameOf(n)||'Fora do catálogo';return item(link('ler',n.source,n.key.slice(4),n.lang,n.chapter),coverOf(n.key.slice(4),n.cover),t,`${n.label} · ${langName(n.lang)}`,async()=>{for(const c of n.all)await post('/api/news',{drop:c.key,chapter:c.chapter})})})),
      ...Object.entries(KINDS).flatMap(([k,t])=>part(t,rows.filter(m=>m.kind===k).map(m=>item(link('ext','mangadex',m.id),extCover('mangadex',m.id),nameOf(m),`${m.why} · ${new Date(m.created).toLocaleDateString('pt-BR')}`,()=>drop([m.id])))))]
    const top=body.parentElement.scrollTop
    body.replaceChildren(...[el('div',{className:'row'},act(news.running?'Verificando…':'Verificar agora',()=>{localStorage.removeItem('leitor_lancamentos');return post('/api/news',{})},!!news.running),
        parts.length?act('Limpar tudo',async()=>{await post('/api/news',{clear:true});drop(all.map(m=>m.id))}):null),
      ...parts,waiting&&el('p',{role:'status',textContent:'Procurando lançamentos…'}),
      !waiting&&!parts.length&&el('p',{textContent:r?.empty?'Marque títulos na estante para receber avisos e recomendações.':'Nenhuma notificação.'}),
      error&&el('p',{textContent:'Não deu para buscar lançamentos: '+error}),news.error&&el('p',{textContent:'Parte dos títulos falhou: '+news.error})].filter(Boolean))
    body.parentElement.scrollTop=top
  }
  const old=stored('leitor_lancamentos');if(old)r=old
  draw(!old)
  try{r=await releases()}catch(e){error=e.message}
  draw(false)
  if(stale())return
  const ids=alertIds(news,r);if(window.WEB?.mark)WEB.mark(ids,1);else localStorage.setItem('leitor_avisos',JSON.stringify(ids));setBadge(0)
  if(news.running)setTimeout(()=>{if(!stale())drawAlerts()},3000)
}
