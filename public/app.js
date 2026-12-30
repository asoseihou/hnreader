const $=id=>document.getElementById(id)
const prefs=JSON.parse(localStorage.getItem('leitor')||'{}')
const savePrefs=()=>localStorage.setItem('leitor',JSON.stringify(prefs))
const LISTS={'':'Fora da estante',lendo:'Lendo',quero:'Quero ler',pausado:'Pausado',largado:'Larguei',lido:'Lido'}
const STATUS={Finished:'Completo',Publishing:'Em publicação','On Hiatus':'Em hiato',Discontinued:'Descontinuado'}
const ORDERS={popular:'Mais populares',score:'Maior nota',az:'Título A–Z',new:'Mais recentes'}
const langName=l=>{try{return new Intl.DisplayNames('pt-BR',{type:'language'}).of(l==='es-la'?'es-419':l)}catch{return l}}

// título no idioma escolhido; sem ele, romaji
const nameOf=m=>({en:m.title_en,ja:m.title_ja}[prefs.names])||m.title
const otherNames=m=>[...new Set([m.title,m.title_en,m.title_ja])].filter(n=>n&&n!==nameOf(m)).join(' · ')
const nameLang=m=>prefs.names==='ja'&&m.title_ja?'ja':''

// textContent em tudo: título, nome de arquivo e texto do OCR nunca viram HTML
function el(tag,props={},...kids){const n=Object.assign(document.createElement(tag),props);n.append(...kids.filter(k=>k!=null));return n}
function select(options,value,label,onchange){
  const s=el('select',{onchange:()=>onchange(s.value)},...Object.entries(options).map(([v,t])=>new Option(t,v)))
  s.value=value;s.setAttribute('aria-label',label);return s
}
let flashTimer
function flash(t){$('flash').textContent=t;$('flash').hidden=false;clearTimeout(flashTimer);flashTimer=setTimeout(()=>$('flash').hidden=true,3500)}
// No site, web.js responde no lugar do servidor pelo que é guardado no navegador.
const WEB=window.WEB
// No site, ficha e busca já vistas abrem na hora por 5 minutos. O progresso não passa por aqui: web.js junta o dele depois.
const seenNow=new Map()
async function call(path,options){
  if(!WEB||options?.method||!/^\/api\/(manga|search|catalog)\?/.test(path)||path.includes('source='))return request(path,options)
  let hit=seenNow.get(path)
  if(!hit||Date.now()-hit.at>3e5){
    hit={at:Date.now(),answer:request(path)};seenNow.set(path,hit);hit.answer.catch(()=>seenNow.delete(path))
    if(seenNow.size>80)seenNow.delete(seenNow.keys().next().value)
  }
  const v=await hit.answer;options?.signal?.throwIfAborted();return structuredClone(v)
}
async function request(path,options){
  // outra aba trocou de conta: seguir aqui misturaria o histórico das duas
  if(WEB?.strayed()){location.reload();throw Error('A conta mudou em outra aba.')}
  // sem rede o navegador diz "Failed to fetch": troca por algo que se entende; cancelamento segue como está
  // no site, uma leitura que não responde em 35 s vira erro com botão, em vez de esperar para sempre
  const slowNet=new AbortController(),limit=WEB&&!options?.method&&setTimeout(()=>slowNet.abort(),35e3),given=options?.signal
  if(given?.aborted)slowNet.abort();given?.addEventListener('abort',()=>slowNet.abort(),{once:true})
  const r=await fetch(path,{...options,signal:slowNet.signal}).catch(e=>{throw given?.aborted?e:Error(e.name==='AbortError'?'A conexão está lenta demais. Tente de novo.':'Sem conexão. Confira a internet e tente de novo.')}).finally(()=>clearTimeout(limit))
  if(r.status===401&&WEB)location.reload() // a sessão venceu: volta à tela de senha
  const v=await r.json().catch(()=>({error:'Resposta inválida do servidor.'}));if(!r.ok)throw Error(typeof v?.error==='string'?v.error:'O servidor falhou. Tente de novo em instantes.');return v
}
async function api(path,params,signal){
  const own=WEB?.['GET '+path]
  return own?own(Object.fromEntries(new URLSearchParams(params||{})),signal):call(path+(params?'?'+new URLSearchParams(params):''),{signal})
}
async function post(path,body,keepalive=false){
  if(sheet)sheet.changed=true
  const own=WEB?.['POST '+path]
  return own?own(body):call(path,{method:'POST',keepalive,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
}

// ---------- rotas ----------
// Cada navegação cancela os pedidos da anterior: resposta atrasada nunca pinta a tela nova.
let nav=new AbortController(),poll
const link=(...p)=>'#/'+p.map(encodeURIComponent).join('/')
const pages={'':explore,indice:indexPage,celular:phonePage,palavras:wordsPage,dados:dataPage,m:manga,ext:extDetail,estante:shelf,historico:history_,arquivos:files,achar:findPage,match:matchPage,wrapped:wrappedPage,ler:readOnline,'ler-ext':readExt,local:readLocal}
const firstOf=hash=>hash.slice(2).split(/[/?]/)[0]
const depth=hash=>{const f=firstOf(hash);return /^(ler|ler-ext|local)$/.test(f)?2:f==='m'||f==='ext'?1:0}
const TABS=['','indice','estante','historico','match','wrapped']
const calm=matchMedia('(prefers-reduced-motion:reduce)')
const later=ms=>new Promise(r=>setTimeout(r,ms))
// step numera cada entrada do histórico: diz se é volta e guarda a rolagem de cada tela
let step=history.state?.step||0,came={},tops={},shown='',moving=0,edge=0,tapped,landing,painted,slow
// PC: a ficha aberta a partir de uma lista fica em um painel, com a lista parada atrás
let sheet=null
const behind=el('main',{id:'behind',inert:true}),veil=el('div',{id:'veil',onclick:shutSheet}),shut=el('button',{id:'shut',textContent:'✕',onclick:shutSheet})
shut.setAttribute('aria-label','Fechar a ficha')
function shutSheet(){if(sheet)history.go(sheet.step-step)}
function sheetParts(hidden){behind.hidden=veil.hidden=shut.hidden=hidden;for(const n of [$('nav'),$('social')])if(n)n.inert=!hidden}
function openSheet(){
  const y=scrollY
  sheet={step:step-1,nav,from:document.activeElement};behind.replaceChildren(...$('view').childNodes)
  $('view').before(behind,veil);$('view').after(shut);$('view').classList.add('sheet');sheetParts(false);scrollTo(0,y)
}
function dropSheet(){const s=sheet;sheet=null;sheetParts(true);$('view').classList.remove('sheet');for(const n of [behind,veil,shut])n.remove();return s}

function go(){
  const {back,drawn}=came,hash=location.hash,mine=++moving,a=depth(shown),b=depth(hash),ta=TABS.indexOf(firstOf(shown)),tb=TABS.indexOf(firstOf(hash))
  came={}
  // filtro, página da lista e capítulo seguinte trocam no lugar
  const dir=firstOf(shown)===firstOf(hash)||a===2&&b===2?0:a!==b?b-a:back||tb<ta?-1:1
  const move={hash,back,top:back?tops[step]||0:0,link:tapped?.hash===hash?tapped:null};tapped=null
  if(!dir||drawn||calm.matches||!document.startViewTransition)return route(move)
  document.documentElement.dataset.move=small.matches?dir<0?'volta':'vai':'troca'
  // a tela antiga fica parada até a nova pintar; se passar de 0,1 s, entra a forma da página
  const t=document.startViewTransition(()=>{
    if(mine!==moving)return
    const first=new Promise(r=>painted=r)
    return Promise.race([first,Promise.all([route(move),first]),later(100).then(()=>{if(mine===moving&&landing===move)bones(move)})])
  })
  t.ready.catch(()=>{})
  t.finished.catch(()=>{}).then(()=>{if(mine===moving)delete document.documentElement.dataset.move})
}
function bones({hash,link}){
  const bone=c=>el('div',{className:'bone '+c}),text=(link?.querySelector('strong,b')||link?.closest('td'))?.textContent,art=link?.querySelector('img')?.src
  const box=depth(hash)===1?el('div',{className:'detail'},el('div',{},art?el('img',{src:art,alt:''}):bone('c')),el('div',{},text?el('h1',{textContent:text}):bone('h'),bone(''),bone(''),bone(''))):
    ['','estante','historico'].includes(firstOf(hash))?el('div',{},bone('h'),el('div',{className:'grid'},...Array.from({length:12},()=>bone('c')))):el('div',{},bone('h'),...Array.from({length:8},()=>bone('')))
  $('view').replaceChildren(box);if(sheet)$('view').scrollTop=0;else scrollTo(0,0)
}
// O nome da aba diz em que tela se está; o leitor de tela fala isso a cada troca.
function naming(){const t=(!$('reader').hidden?$('title'):location.hash.length>2&&$('view').querySelector('h1'))?.textContent;document.title=t?t+' · HN Reader':'HN Reader'}
// A tela nova está pintada: some o aviso de espera e a rolagem vai para o lugar.
function settle(){
  naming()
  clearTimeout(slow);$('wait').hidden=true
  const m=landing;landing=null
  if(m&&!$('view').hidden){
    if(sheet)$('view').scrollTop=0;else scrollTo(0,m.top)
    const art=m.link?.querySelector('img')?.src,big=$('view').querySelector('.detail>div>img')
    if(art&&big)big.style.backgroundImage=`url(${JSON.stringify(art)})` // capa pequena enquanto a grande chega
  }
  painted?.();painted=null
}
// move só vem de uma navegação; sem ele, a mesma tela é refeita no lugar.
async function route(move){
  if(!move?.hash)move=null // "Tentar de novo" passa o evento do clique
  const hash=location.hash,[path,query]=hash.slice(2).split('?')
  let parts;try{parts=path.split('/').map(decodeURIComponent)}catch{parts=['']}
  const page=pages[parts[0]]||explore,reading=page===readOnline||page===readExt||page===readLocal,detail=page===manga||page===extDetail
  leave();clearTimeout(poll);clearTimeout(slow);landing=move
  if(move&&detail&&!sheet&&!move.back&&!small.matches&&!depth(shown)&&$('view').firstChild)openSheet() // a lista não é cancelada: ela volta
  else nav.abort()
  shown=hash
  if(sheet&&!reading&&!detail){
    const y=scrollY,s=dropSheet()
    if(move?.back&&step===s.step){
      nav=s.nav;landing=null;$('view').replaceChildren(...behind.childNodes);settle();scrollTo(0,y);s.from?.focus?.({preventScroll:true})
      if(s.changed)route()
      return
    }
    s.nav.abort()
  }
  const {signal}=nav=new AbortController()
  $('reader').hidden=!reading;if(!reading)pool.clear();$('nav').hidden=$('view').hidden=reading
  if(sheet){const away=behind.hidden;sheetParts(reading);if(!reading){if(away)scrollTo(0,tops[sheet.step]||0);shut.focus({preventScroll:true})}}
  else for(const a of $('nav').querySelectorAll('a'))a.toggleAttribute('aria-current',a.hash===(parts[0]?'#/'+parts[0]:'#/'))
  $('nav').classList.remove('open');$('more').setAttribute('aria-expanded','false')
  if(!reading){if(!$('view').firstChild)$('view').replaceChildren(el('p',{textContent:'Carregando…'}));slow=setTimeout(()=>$('wait').hidden=false,90)}
  try{const job=page(signal,parts.slice(1),new URLSearchParams(query));if(reading)settle();await job}
  catch(e){if(signal.aborted)return
    const back=reading&&$('back').getAttribute('href')
    const box=el('div',{},el('p',{textContent:e.message}),el('div',{className:'row'},el('button',{textContent:'Tentar de novo',onclick:route}),back?el('a',{href:back,textContent:'Voltar'}):null))
    if(reading)$('paper').replaceChildren(box);else $('view').replaceChildren(box)}
  if(signal.aborted)return
  if(landing)settle()
  // a lista de capítulos chega depois e só então a página tem altura para a posição antiga
  if(move?.back&&!reading&&!sheet&&move.top>scrollY&&scrollY+innerHeight>=move.floor)scrollTo(0,move.top)
}
function show(signal,...kids){if(signal.aborted||signal!==nav.signal)return;const held=$('view').contains(document.activeElement);$('view').replaceChildren(...kids.filter(Boolean));if(held)$('view').focus({preventScroll:true});const m=landing;settle();if(m)m.floor=document.documentElement.scrollHeight-2}

const coverOf=(id,cover,large)=>cover&&'/capa?'+new URLSearchParams(large?{id,g:1}:{id})
const extCover=(source,id)=>'/capa?'+new URLSearchParams({source,id})
const extKey=k=>{if(!k?.startsWith('ext:'))return null;const i=k.indexOf(':',4);return i<0?null:[k.slice(4,i),k.slice(i+1)]}
const picture=src=>el('img',{src,alt:'',loading:'lazy',decoding:'async',onerror(){if(this.dataset.retry){this.replaceWith(el('span',{className:'noimg',textContent:'Sem capa'}));return}this.dataset.retry='1';this.src=src+(src.includes('?')?'&':'?')+'r=1'}})
function card(href,title,sub,img,p){
  return el('div',{className:'card'},el('a',{href},el('span',{className:'cover'},img?picture(img):'Sem capa'),p&&bar(p),el('strong',{textContent:title}),el('small',{textContent:sub})))
}
const extCard=r=>card(link('ext',r.source,r.sourceId||r.id),r.title||r.altTitle||'Sem título',[r.sourceName,r.altTitle&&r.altTitle!==r.title?r.altTitle:''].filter(Boolean).join(' · '),r.coverProxy||extCover(r.source,r.sourceId||r.id))

// ---------- progresso ----------
// n/total é a posição do capítulo na lista da fonte; sem isso, mostra só a posição dentro do capítulo
const share=p=>p.total?(p.n-1+(p.page+1)/p.pages)/p.total:(p.page+1)/p.pages
const whereIs=p=>`p. ${p.page+1} de ${p.pages}`+(p.total?` · ${p.n} de ${p.total} capítulos`:'')
function bar(p){const i=el('i'),b=el('span',{className:'prog'},i);i.style.width=share(p)*100+'%';b.setAttribute('aria-hidden','true');return b}
function resumeOf(r){
  const key=r.key||'',ext=extKey(key)
  if(ext){const [source,id]=ext
    return {ext:true,name:nameOf(r)||r.sourceName||id,href:link('ler-ext',source,id,r.chapter),cover:()=>extCover(source,id)}}
  const local=key.startsWith('local:'),id=key.slice(local?6:4)
  return {local,name:nameOf(r)||id,href:local?link('local',id):link('ler',r.source,id,r.lang,r.chapter),cover:large=>coverOf(id,r.cover,large)}
}
const historyCard=r=>{const x=resumeOf(r);return card(x.href,x.name,(x.local?'':r.label+' · ')+whereIs(r),x.cover(),r)}

// ---------- explorar e índice ----------
let facets,sources
async function searchPage(base,q,onlyCatalog=false){
  facets??=await api('/api/facets')
  sources??=await api('/api/sources',null,nav.signal)
  const f=Object.fromEntries(['q','source','type','status','order','genre','page'].map(k=>[k,q.get(k)||'']))
  if(onlyCatalog)f.source=''
  const ext=!onlyCatalog&&!!f.source
  const go=change=>{const n=Object.entries({...f,page:'',...change}).filter(([,v])=>v);location.hash=base+(n.length?'?'+new URLSearchParams(n):'')}
  const input=el('input',{id:'q',type:'search',placeholder:ext?`Buscar em ${f.source==='externas'?'todas as fontes externas':sources[f.source]||'fonte'}`:'Buscar em inglês, romaji ou japonês',value:f.q})
  input.setAttribute('aria-label','Buscar título')
  const all=(first,list,names={})=>({'':first,...Object.fromEntries(list.map(v=>[v,names[v]||v]))})
  const srcOpts={'':'Catálogo',externas:'Todas as externas',...Object.fromEntries(Object.entries(sources).filter(([k])=>k!=='mangadex'))}
  const srcSel=onlyCatalog?null:select(srcOpts,f.source,'Fonte da busca',v=>go({source:v,type:'',status:'',order:'',genre:''}))
  const catalogFields=ext?[]:[
    select(all('Todos os tipos',facets.types),f.type,'Tipo',v=>go({type:v})),
    select(all('Qualquer status',facets.statuses,STATUS),f.status,'Status',v=>go({status:v})),
    select(all('Todos os gêneros',facets.genres),f.genre,'Gênero',v=>go({genre:v})),
    select(ORDERS,f.order||'popular','Ordem',v=>go({order:v}))]
  const form=el('form',{id:'filters',onsubmit(e){e.preventDefault();go({q:input.value})}},srcSel,input,...catalogFields,el('button',{textContent:'Buscar'}))
  const params=ext?{q:f.q,source:f.source}:Object.entries({...f,order:f.order==='az'&&['en','ja'].includes(prefs.names)?'az_'+prefs.names:f.order}).filter(([k,v])=>v&&k!=='source')
  let r
  try{r=await api('/api/search',params,nav.signal)}
  catch(e){if(nav.signal.aborted)throw e;return {f,go,form,input,external:ext,rows:[],error:e.message}}
  const last=r.size?Math.ceil(r.total/r.size):1,turnTo=(d,t,off)=>el('button',{textContent:t,disabled:off,onclick:()=>go({page:String(r.page+d)})})
  return {f,go,form,input,external:ext,rows:r.rows,total:el('p',{className:'dim',textContent:(r.similar?`Nada com “${f.q}”. Parecidos: `:'')+r.total.toLocaleString('pt-BR')+(ext?' resultados':r.total===1?' título':' títulos')}),
    pager:last>1&&el('div',{className:'pager'},turnTo(-1,'← Anterior',!r.page),`${r.page+1} de ${last}`,turnTo(1,'Próxima →',r.page+1>=last))}
}
function extQuick(){
  const i=el('input',{id:'ext-q',type:'search',placeholder:'Buscar em todas as fontes externas'})
  i.setAttribute('aria-label','Buscar nas fontes externas')
  const names=Object.entries(sources||{}).filter(([k])=>k!=='mangadex').map(([,v])=>v).join(', ')
  const form=el('form',{className:'ext-search',onsubmit:e=>{e.preventDefault();const q=i.value.trim();if(q)location.hash='#/?'+new URLSearchParams({source:'externas',q})}},i,el('button',{textContent:'Buscar externas'}))
  return el('section',{className:'ext-box'},el('h2',{textContent:'Fontes externas'}),names&&el('p',{className:'dim',textContent:names}),form)
}
async function explore(signal,_,q){
  const s=await searchPage('#/',q),home=!Object.values(s.f).some(Boolean),term=s.f.q.trim()
  if(s.error){
    show(signal,el('h2',{textContent:'Para explorar'}),s.form,
      el('div',{className:'row'},el('p',{textContent:s.error}),el('button',{textContent:'Tentar de novo',onclick:route})),
      el('p',{className:'dim',textContent:s.external?'Troque a fonte acima para buscar em outra ou escolha Catálogo.':'Tente de novo em instantes.'}),
      !s.external&&(term||!home)&&extQuick())
    return
  }
  const [past,news,today,other]=await Promise.all([
    home?api('/api/history',null,signal):[],
    home?api('/api/news',null,signal):[],
    home?api('/api/today',null,signal):[],
    !s.external&&term&&!home?api('/api/search',{source:'externas',q:term},signal).catch(()=>null):null])
  const grid=s.external?el('div',{className:'grid'},...s.rows.map(extCard)):
    el('div',{className:'grid'},...s.rows.map(m=>card(link('m',m.id),nameOf(m),[m.type,m.score&&'★ '+m.score].filter(Boolean).join(' · '),coverOf(m.id,m.cover))))
  const extSection=other?.rows?.length?[el('h2',{textContent:'Nas fontes externas'}),el('div',{className:'grid'},...other.rows.slice(0,24).map(extCard))]:null
  const extEmpty=s.external&&!term?el('p',{textContent:'Digite um título para buscar nas fontes externas.'}):s.external&&!s.rows.length?el('p',{textContent:'Nenhum resultado encontrado.'}):null
  show(signal,home&&frontPage(past,s.rows),home&&goalBox(today),...(home&&news.rows.length?newsBox(news.rows):[]),home&&past.length>1&&el('h2',{textContent:'Lendo agora'}),home&&past.length>1&&el('div',{className:'grid'},...past.slice(1,8).map(historyCard)),
    home&&el('h2',{textContent:'Para explorar'}),s.form,extEmpty,s.total,grid,s.pager,home&&extQuick(),...(extSection||[]))
}
function goalBox(t){
  const box=el('section',{className:'goal'}),draw=()=>{
    const form=el('form',{className:'row',onsubmit:async e=>{e.preventDefault();try{t=await post('/api/goal',{pages:+field.value||0});draw()}catch(x){flash(x.message)}}}),
      field=el('input',{type:'number',min:0,max:2000,value:t.goal||20,inputMode:'numeric'})
    field.setAttribute('aria-label','Páginas por dia');form.append(field,'páginas por dia',el('button',{textContent:'Salvar meta'}))
    const fill=el('i');fill.style.width=Math.min(100,t.pages/(t.goal||1)*100)+'%'
    if(!t.goal)return box.replaceChildren(el('details',{},el('summary',{textContent:'Definir uma meta diária de leitura'}),form))
    box.replaceChildren(el('strong',{textContent:t.pages>=t.goal?`Meta de hoje cumprida: ${t.pages} páginas`:`Hoje: ${t.pages} de ${t.goal} páginas`}),el('span',{className:'prog'},fill),
      el('details',{},el('summary',{textContent:t.streak?`${t.streak} ${t.streak===1?'dia seguido':'dias seguidos'} na meta`:'Mudar meta'}),form))
  };draw();return box
}
function newsBox(rows){
  return [el('div',{className:'row'},el('h2',{textContent:'Capítulos novos'}),el('button',{textContent:'Limpar avisos',onclick:async()=>{try{await post('/api/news',{clear:true});route()}catch(e){flash(e.message)}}})),
    el('div',{className:'grid'},...perManga(rows).slice(0,14).map(r=>card(link('ler',r.source,r.key.slice(4),r.lang,r.chapter),nameOf(r)||'Fora do catálogo',`${r.label} · ${langName(r.lang)}`,coverOf(r.key.slice(4),r.cover))))]
}
const titleLink=m=>m.source?link('ext',m.source,m.sourceId||m.id):link('m',m.id)
function frontPage([p],rows){
  if(!p&&(!rows||!rows.length))return null
  const day=Math.floor(Date.now()/864e5),mix=m=>((m.id?.length?m.id.charCodeAt(0):m.id||1)*(day%89+7))%97
  const picks=(rows||[]).filter(m=>(m.cover||m.coverProxy)&&p?.key!=='mal:'+m.id).sort((a,b)=>mix(a)-mix(b)).slice(0,6)
  if(!p&&!picks.length)return null
  const target=picks.pop()
  const x=p?resumeOf(p):(target?{name:nameOf(target)||target.title,href:titleLink(target),cover:l=>target.coverProxy||coverOf(target.id,target.cover,l)}:null)
  if(!x)return null
  const art=x.cover?x.cover(true):null
  return el('div',{className:'front'},
    el('section',{className:'pn p0'},art?picture(art):null,el('div',{},el('h1',{textContent:p?'Continue de onde parou':'Comece por aqui'}),
      el('p',{textContent:x.name}),p&&el('p',{textContent:(x.local?'':p.label+' · ')+whereIs(p)}),p&&bar(p),el('a',{className:'go',href:x.href,textContent:p?'Continuar lendo':'Abrir ficha'}))),
    ...picks.slice(0,5).map((m,i)=>el('a',{className:'pn p'+(i+1),href:titleLink(m)},picture(m.coverProxy||coverOf(m.id,m.cover,true)),el('b',{textContent:nameOf(m)||m.title,lang:nameLang(m)}))))
}
async function indexPage(signal,_,q){
  const s=await searchPage('#/indice',q,true),order=s.f.order||'popular'
  if(s.error){show(signal,el('h1',{textContent:'Índice'}),s.form,el('div',{className:'row'},el('p',{textContent:s.error}),el('button',{textContent:'Tentar de novo',onclick:route})));return}
  const head=(t,cls,key)=>{const th=el('th',{className:cls,scope:'col'},key?el('button',{textContent:t,onclick:()=>s.go({order:key})}):t);if(key===order)th.setAttribute('aria-sort',key==='az'?'ascending':'descending');return th}
  const side=el('aside'),romaji=prefs.names==='en'||prefs.names==='ja'
  let timer,at=-1
  const links=s.rows.map((m,i)=>el('a',{href:link('m',m.id),textContent:nameOf(m),lang:nameLang(m),onfocus:()=>pick(i)}))
  const trs=s.rows.map((m,i)=>el('tr',{onmouseenter:()=>pick(i),onclick:e=>{if(!e.target.closest('a'))links[i].click()}},el('td',{},links[i]),
    el('td',{className:'opt',textContent:romaji?m.title:m.title_ja}),el('td',{className:'opt',textContent:m.type}),el('td',{className:'opt',textContent:(m.genres||'').split('|').filter(Boolean).slice(0,2).join(' · ')}),
    el('td',{className:'n',textContent:m.year||''}),el('td',{className:'n',textContent:m.score||''}),el('td',{className:'n opt',textContent:m.members.toLocaleString('pt-BR')})))
  function pick(i){
    if(i===at)return
    trs[at]?.classList.remove('on');trs[at=i].classList.add('on');clearTimeout(timer)
    timer=setTimeout(async()=>{
      if(!side.offsetParent)return // escondido no celular
      try{const m=await api('/api/manga',{id:s.rows[i].id},signal);if(i!==at)return
        side.replaceChildren(...[m.cover&&picture(coverOf(m.id,m.cover)),el('h2',{textContent:nameOf(m)}),el('p',{className:'dim',textContent:m.authors.replaceAll('|',' · ')}),
          m.progress&&bar(m.progress),m.progress&&el('p',{textContent:`${m.progress.label} · ${whereIs(m.progress)}`}),el('p',{textContent:m.synopsis.slice(0,280)+(m.synopsis.length>280?'…':'')}),
          el('a',{className:'go',href:link('m',m.id),textContent:'Abrir ficha'})].filter(Boolean))
      }catch(e){if(!signal.aborted)flash(e.message)}
    },120)
  }
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.target.closest('select')||side.closest('[inert]'))return
    if(e.key==='/'&&e.target!==s.input){e.preventDefault();s.input.focus()}
    const d={ArrowDown:1,ArrowUp:-1}[e.key];if(!d||!links.length)return
    e.preventDefault();links[Math.max(0,Math.min(links.length-1,(e.target===s.input?-1:at)+d))].focus()
  },{signal})
  show(signal,el('h1',{textContent:'Índice'}),s.form,s.total,el('div',{className:'idx'},
    el('table',{},el('colgroup',{},...[['26%'],['20%','opt'],['10%','opt'],['20%','opt'],['8%'],['7%'],['11%','opt']].map(([w,c=''])=>{const x=el('col',{className:c});x.style.width=small.matches&&!c?{'26%':'66%'}[w]||'17%':w;return x})),
      el('thead',{},el('tr',{},head('Título','','az'),head(romaji?'Romaji':'Original','opt'),head('Tipo','opt'),head('Gêneros','opt'),head('Ano','n','new'),head('Nota','n','score'),head('Leitores','n opt','popular'))),el('tbody',{},...trs)),side),s.pager)
  if(links.length&&side.offsetParent)pick(0)
}

// ---------- ficha ----------
const chapterLabel=c=>(c.n?'Cap. '+c.n:'Único')+(c.title?' · '+c.title:'')
const out=(href,...kids)=>el('a',{href,target:'_blank',rel:'noopener noreferrer'},...kids)
const chaptersOf=(source,ref,lang,signal)=>api('/api/chapters',{source,ref,lang,...(prefs.fill?{fill:1}:{})},signal)
// "Só esta fonte": sem isso, a fonte escolhida é a preferida e as outras completam o que falta.
const onlyBox=redraw=>{const c=el('input',{type:'checkbox',checked:!!prefs.only,onchange:()=>{prefs.only=c.checked;savePrefs();redraw()}});return el('label',{className:'tick'},c,'Só esta fonte')}
const onlyFrom=(list,source)=>!prefs.only?list:list.flatMap(c=>{if(c.url||c.source===source)return [c];const o=(c.others||[]).find(o=>o.source===source);return o?[{...c,...o}]:[]})
const fillBox=redraw=>{const c=el('input',{type:'checkbox',checked:prefs.fill!==false,onchange:()=>{prefs.fill=c.checked;savePrefs();redraw()}});return el('label',{className:'tick'},c,'Completar com inglês')}
const pickLang=(langs,want)=>[want,prefs.lang,'pt-br','en'].find(l=>l&&langs.includes(l))||langs[0]
async function manga(signal,[id]){
  const m=await api('/api/manga',{id},signal)
  const online=el('div',{},el('p',{textContent:'Procurando capítulos…'}))
  show(signal,el('div',{className:'detail'},
    el('div',{},m.cover?picture(coverOf(m.id,m.cover,true)):null),
    el('div',{},el('h1',{textContent:nameOf(m),lang:nameLang(m)}),el('p',{className:'dim',textContent:otherNames(m)}),
      el('p',{textContent:[m.type,STATUS[m.status]||m.status,m.year,m.score&&'★ '+m.score,m.authors.replaceAll('|',' · ')].filter(Boolean).join(' · ')}),
      el('p',{textContent:(m.genres||'').split('|').filter(Boolean).join(' · ')}),el('p',{textContent:m.synopsis}),
      el('div',{className:'row'},select(LISTS,m.list,'Estante',async v=>{try{await post('/api/list',{id:m.id,list:v});flash('Estante atualizada')}catch(e){flash(e.message)}})),
      online)))
  sources??=await api('/api/sources',null,signal)
  let source=prefs.only&&prefs.source||m.progress?.source||prefs.source||'mangadex',avail=[],seq=0
  if(!sources[source])source=Object.keys(sources)[0]||'mangadex'
  // O seletor continua disponível mesmo quando a fonte atual falha.
  const from=()=>{
    if(Object.keys(sources).length<=1)return null
    const opts=Object.fromEntries(avail.length?avail.map(a=>[a.id,a.name]):Object.entries(sources))
    if(!opts[source])opts[source]=sources[source]||source
    return select(opts,source,'Fonte',v=>{source=v;prefs.source=v;savePrefs();load()})
  }
  const only=()=>Object.keys(sources).length>1?onlyBox(()=>{if(prefs.only){prefs.source=source;savePrefs()}load()}):null
  // O idioma também fica na tela durante a espera e nos erros.
  let langs=[],lang='',picked=''
  const empty=new Set()
  const pick=()=>langs.length>1?select(Object.fromEntries(langs.map(l=>[l,langName(l)])),lang,'Idioma',l=>{picked=lang=prefs.lang=l;savePrefs();load()}):null
  const loading=()=>online.replaceChildren(el('div',{className:'row'},from(),only(),pick(),el('p',{textContent:'Procurando capítulos…'})))
  async function load(){
    const mine=++seq;loading()
    try{
      const want=prefs.lang||m.progress?.lang||''
      const r=await api('/api/chapters-all',{id,source,lang:want,fill:prefs.fill!==false?'1':'0'},signal)
      if(signal.aborted||mine!==seq)return
      avail=r.sources||[]
      const ids=avail.map(a=>a.id)
      const preferred=[source,prefs.source,m.progress?.source].find(s=>s&&ids.includes(s))||r.recommended||ids[0]||source
      if(!prefs.only)source=preferred
      lang=r.lang||pickLang(r.langs||[],want)||want||'en'
      if(want&&lang!==want)empty.add(want)
      if(picked&&lang!==picked)flash(`Sem capítulos em ${langName(picked)}. Mostrando ${langName(lang)}.`)
      picked='';langs=(r.langs||[]).filter(l=>l===lang||!empty.has(l))
      const all=onlyFrom(r.chapters||[],source),list=all.filter(c=>!c.url),p=m.progress
      const resume=p&&(list.find(c=>p.canon&&c.canon===p.canon)||list.find(c=>c.source===p.source&&c.id===p.chapter)||list.find(c=>c.id===p.chapter))
      const done=new Set(m.read.done||[])
      for(const c of list){if(done.has(c.id))done.add(c.canon)}
      const isDone=c=>done.has(c.canon)||done.has(c.id)
      const seenSrc=m.read.seen||{},seenOf=c=>seenSrc[c.canon]??seenSrc[c.id]
      // capítulo terminado: o botão leva ao seguinte
      const after=resume&&p.page+1>=p.pages&&list[list.indexOf(resume)+1],next=after||resume||list[0]
      const until=list.length?select({'':'Já li até…',...(done.size?{0:'Desfazer as marcações'}:{}),...Object.fromEntries(list.map((c,i)=>['c'+(i+1),chapterLabel(c)]))},'','Já li até',async v=>{
        if(!v)return
        const n=v==='0'?0:+v.slice(1),c=list[n-1]
        try{
          await post('/api/read',{key:'mal:'+id,marks:list.slice(0,n).map(c=>c.canon||c.id),...(c&&{chapter:c.id,label:chapterLabel(c),lang:c.lang||lang,source:c.source,pages:c.pages||0,n,total:list.length})})
          Object.assign(m,await api('/api/manga',{id},signal));flash(c?`Marcado como lido até ${chapterLabel(c)}`:'Marcações desfeitas');load()
        }catch(e){if(!signal.aborted)flash(e.message)}
      }):null
      const none=r.official?.length&&['','pt-br','en'].includes(want)&&!list.some(c=>['pt-br','en'].includes(c.lang))
      const shops=r.official?.length&&!none?el('p',{},'Onde comprar ou ler com licença: ',...r.official.flatMap((o,i)=>[i?' · ':'',out(o.url,o.name)])):null
      const why=Object.entries(r.errors||{}).slice(0,3).map(([s,m])=>`${sources[s]||s}: ${m}`).join(' · ')
      const officialBox=none?el('section',{className:'where'},el('strong',{textContent:'Onde ler com licença'}),el('p',{textContent:'Nenhum capítulo em português ou inglês encontrado agora.'}),
        el('div',{className:'row'},...r.official.map(o=>{const a=out(o.url,o.name);a.className='go';return a}))):null
      online.replaceChildren(...[officialBox,
        el('div',{className:'row'},from(),only(),pick(),lang!=='en'&&langs.includes('en')?fillBox(load):null,
          next?el('a',{className:'go',href:link('ler',next.source||source,id,next.lang||lang,next.id),textContent:after?`Continuar em ${chapterLabel(after)}`:resume?`Continuar ${chapterLabel(resume)}, p. ${p.page+1}`:'Começar a ler'}):null,until),
        p||done.size?whereBox(p,list,resume,{seen:Object.fromEntries(list.filter(c=>seenOf(c)).map(c=>[c.canon,seenOf(c)]))},done):null,
        all.length?el('ul',{className:'chapters'},...all.map(c=>{
          const isRead=isDone(c)
          return el('li',{},c.url?out(c.url,el('span',{textContent:chapterLabel(c)}),el('small',{textContent:`Oficial, abre em ${c.by}`})):
            el('a',{href:link('ler',c.source,id,c.lang||lang,c.id),className:c===resume?'now':isRead?'done':''},el('span',{textContent:chapterLabel(c)}),
              el('small',{textContent:`${isRead?'Lido · ':''}${c.lang!==lang?langName(c.lang)+' · ':''}${c.sourceName||sources[c.source]||c.source}${c.by?' · '+c.by:''} · ${c.pages} p.`})))
        })):el('div',{},el('p',{textContent:prefs.only&&r.chapters?.length?`${sources[source]||source} não tem capítulos deste título neste idioma. Desmarque “Só esta fonte” para ver as outras.`:avail.length?'Nenhum capítulo legível neste idioma.':'Nenhuma fonte com capítulos disponíveis para este título agora.'}),el('button',{textContent:'Tentar de novo',onclick:load})),
        !prefs.only&&(avail.length>1||list.length)?el('p',{className:'dim',textContent:`Capítulos combinados de ${avail.map(a=>a.name).join(', ')}. Cada capítulo abre na fonte indicada.`}):(!all.length&&why?el('p',{className:'dim',textContent:why}):null),
        shops].filter(Boolean))
    }catch(e){
      if(signal.aborted||mine!==seq)return
      online.replaceChildren(el('div',{className:'row'},from(),only(),pick(),el('button',{textContent:'Tentar de novo',onclick:load})),el('p',{textContent:e.message}))
    }
  }
  await load()
}

function whereBox(p,list,resume,read,done){
  const n=list.indexOf(resume)+1,left=list.length-n,finished=list.filter(c=>done.has(c.canon)||done.has(c.id)).length
  const now=resume?{...p,n,total:list.length}:p
  return el('section',{className:'where'},el('strong',{textContent:resume?`Você está no ${n}º de ${list.length} capítulos desta fonte`:p?`Última leitura: ${p.label}, em outra edição`:'Seu progresso'}),
    el('p',{textContent:[p&&`p. ${p.page+1} de ${p.pages}`,resume&&(left?`${left} depois deste`:'é o mais recente'),`${finished} ${finished===1?'terminado':'terminados'}`].filter(Boolean).join(' · ')}),
    now?bar(now):null,
    el('div',{className:'cells',ariaHidden:'true'},...list.map(c=>el('i',{title:chapterLabel(c),className:c===resume?'here':(done.has(c.canon)||done.has(c.id))?'done':read.seen[c.canon]?'half':''}))),
    el('small',{className:'dim',textContent:'Vermelho: onde você está. Cheio: terminado. Metade: começado.'}))
}

// Ficha de um título que existe só em uma fonte externa (busca externa).
const extLang=source=>source==='mangadex'&&prefs.lang||'en'
async function extDetail(signal,[source,id]){
  sources??=await api('/api/sources',null,signal)
  let m,p
  try{[m,p]=await Promise.all([api('/api/ext',{source,id},signal),api('/api/progress',{key:'ext:'+source+':'+id},signal)])}
  catch(e){
    if(signal.aborted)return
    show(signal,el('p',{},el('a',{href:link(''),textContent:'← Voltar à busca'})),
      el('div',{className:'row'},el('p',{textContent:e.message}),el('button',{textContent:'Tentar de novo',onclick:route})))
    return
  }
  let list=[],err=null
  try{list=await api('/api/chapters',{source,ref:id,lang:extLang(source)},signal)}catch(e){if(signal.aborted)return;err=e}
  if(signal.aborted)return
  const resume=p&&list.find(c=>c.id===p.chapter),readUrl=c=>link('ler-ext',source,id,c.id)
  const goHref=resume?readUrl(resume):list[0]&&readUrl(list[0])
  show(signal,el('div',{className:'detail'},
    el('div',{},m.cover?picture(extCover(source,id)):null),
    el('div',{},
      el('p',{},el('a',{href:link(''),textContent:'← Voltar à busca'})),
      el('h1',{textContent:m.title||id}),
      m.altTitle&&el('p',{className:'dim',textContent:m.altTitle}),
      el('p',{className:'dim',textContent:[sources?.[source]||source,m.type,m.status,m.year].filter(Boolean).join(' · ')}),
      m.description&&el('p',{textContent:m.description}),
      el('div',{className:'row'},goHref&&el('a',{className:'go',href:goHref,textContent:resume?`Continuar ${chapterLabel(resume)}, p. ${p.page+1}`:'Começar a ler'})),
      p&&el('p',{className:'dim',textContent:`Última leitura: ${p.label} · ${whereIs(p)}`}),p&&bar(p),
      err?el('div',{},el('p',{textContent:err.message}),el('button',{textContent:'Tentar de novo',onclick:route})):list.length?el('ul',{className:'chapters'},...list.map(c=>el('li',{},el('a',{href:readUrl(c),className:c===resume?'now':''},
        el('span',{textContent:chapterLabel(c)}),el('small',{textContent:[c.pages&&c.pages+' p.',c.by&&'por '+c.by,c.lang&&langName(c.lang)].filter(Boolean).join(' · ')})))))
        :el('p',{textContent:'Nenhum capítulo encontrado.'}))))
}

// ---------- estante e histórico ----------
async function shelf(signal){
  const rows=await api('/api/shelf',null,signal)
  show(signal,el('h1',{textContent:'Minha estante'}),!rows.length&&el('p',{textContent:'Vazia. Abra um título e escolha uma lista.'}),
    ...Object.entries(LISTS).flatMap(([k,name])=>{const list=rows.filter(r=>r.list===k)
      return list.length?[el('h2',{textContent:`${name} (${list.length})`}),el('div',{className:'grid'},...list.map(r=>card(titleLink(r),nameOf(r)||r.title||'Sem título',r.pages?`${r.label} · ${whereIs(r)}`:r.type||'',r.coverProxy||coverOf(r.id,r.cover),r.pages&&r)))]:[]}))
}
async function history_(signal){
  const rows=await api('/api/history',null,signal)
  // apagar existe no site, onde o histórico é da conta
  const wipe=(textContent,ask,key)=>el('button',{textContent,onclick:async()=>{
    if(!confirm(ask))return
    try{const r=await post('/api/history',{key});flash(r?.offline?'Apagado aqui. Some dos outros aparelhos quando a internet voltar.':'Histórico apagado');if(!signal.aborted)route()}catch(e){flash(e.message)}}})
  show(signal,el('h1',{textContent:'Histórico'}),!rows.length&&el('p',{textContent:'Nada lido ainda.'}),
    WEB&&rows.length&&el('div',{className:'row'},wipe('Apagar todo o histórico','Apagar todo o seu histórico? Somem as leituras, os capítulos lidos e a contagem de páginas, em todos os aparelhos. A estante fica. Não dá para desfazer.')),
    el('div',{className:'grid'},...rows.map(r=>{const c=historyCard(r);if(WEB){const n=nameOf(r)||r.title||'este título',b=wipe('Apagar',`Apagar o histórico de ${n}? Não dá para desfazer.`,r.key);b.setAttribute('aria-label','Apagar do histórico: '+n);c.append(b)}return c})))
}

// ---------- arquivos locais ----------
const imgURL=(v,p)=>'/img?'+new URLSearchParams({v,p})
async function files(signal){
  const [list,st,past]=await Promise.all([api('/api/library',null,signal),api('/api/ocr',null,signal),api('/api/history',null,signal)])
  const read=Object.fromEntries(past.map(p=>[p.key,p]))
  const status=el('p',{role:'status'}),out=[],here=['127.0.0.1','localhost'].includes(location.hostname)
  const act=(textContent,path,body)=>el('button',{textContent,onclick:async()=>{try{await post(path,body);route()}catch(e){flash(e.message)}}})
  for(const serie of new Set(list.map(v=>v.serie))){
    out.push(el('h2',{textContent:serie}),el('div',{className:'grid'},...list.filter(v=>v.serie===serie).map(v=>{
      const c=card(v.pages?link('local',v.id):'#/arquivos',v.volume,read['local:'+v.id]?whereIs(read['local:'+v.id]):v.pages?v.pages+' páginas':st.installed?'Compactado: processe o OCR para abrir':'Compactado: extraia em uma pasta ou instale o OCR',v.cover&&imgURL(v.id,v.cover),read['local:'+v.id])
      if(!v.ocr&&st.installed)c.append(el('button',{textContent:'Processar OCR',disabled:!!st.id,onclick:async()=>{try{await post('/api/ocr',{id:v.id});route()}catch(e){flash(e.message)}}}))
      return c})))
  }
  show(signal,el('h1',{textContent:'Meus arquivos'}),el('p',{},'Coloque volumes em ',el('code',{textContent:st.folder+'\\Série\\Volume'}),' ou ',el('code',{textContent:'Série\\Volume.cbz'}),'. Com o OCR, tocar em uma palavra abre o dicionário.'),
    el('div',{className:'row'},...(here?[act('Abrir a pasta','/api/pasta',{})]:[]),...(here&&!st.installed&&!st.installing?[act('Instalar o OCR (cerca de 1,5 GB)','/api/ocr',{install:true})]:[])),status,...out)
  const watch=s=>{
    status.textContent=s.installing?s.installing+'… Pode continuar usando o leitor.':s.id?`OCR de ${s.id}: ${s.done} de ${s.total||'?'} páginas.`:s.error||''
    if(s.id||s.installing)poll=setTimeout(async()=>{try{const n=await api('/api/ocr',null,signal);n.id||n.installing?watch(n):route()}catch{if(!signal.aborted)status.textContent='O leitor foi encerrado. Abra-o de novo.'}},2000)
  }
  if(!signal.aborted)watch(st)
}

// ---------- leitor ----------
// No site, o MangaDex vem do servidor de imagens (info.img), na qualidade original; sem ele, vem pela Vercel, na econômica.
// No celular, o padrão é a versão econômica: mesma resolução, cerca de 5 vezes mais leve. A escolha da pessoa vale mais.
const highRes=img=>prefs.hd??(!!img&&!small.matches&&!navigator.connection?.saveData)
function pageList(info,source,chapter){
  return Array.from({length:info.count},(_,i)=>{
    const own='/page?'+new URLSearchParams({source,chapter,n:i+1})
    if(!WEB)return {src:own,blocks:[]}
    const eco=(source==='mangadex'&&!highRes(info.img))?'&eco=1':''
    return info.img?{src:info.img+'&n='+(i+1)+eco,alt:own+'&eco=1',blocks:[]}:{src:own+eco,blocks:[]}
  })
}
let book=null,at=0,saveTimer,dirty=false,watcher
async function readOnline(signal,[source,id,lang,chapter]){
  start({title:'Carregando…',back:link('m',id)})
  const [m,r,p]=await Promise.all([api('/api/manga',{id},signal),api('/api/chapters-all',{id,source,lang,fill:prefs.fill===false?'0':'1'},signal),api('/api/progress',{key:'mal:'+id},signal)])
  if(signal.aborted)return
  if(!sources)sources=await api('/api/sources',null,signal)
  if(signal.aborted)return
  const all=(r.chapters||[]).filter(c=>!c.url),meta=new Map()
  for(const c of all){
    meta.set(c.source+'\0'+c.id,{source:c.source,id:c.id,lang:c.lang||lang||'en',pages:c.pages||0,by:c.by||'',canon:c.canon,row:c})
    for(const o of c.others||[])if(!meta.has(o.source+'\0'+o.id))meta.set(o.source+'\0'+o.id,{source:o.source,id:o.id,lang:o.lang||c.lang||lang||'en',pages:o.pages||0,by:o.by||'',canon:c.canon,row:c})
  }
  const at0=(s,c)=>meta.get(s+'\0'+c)
  let clicked=at0(source,chapter)
  if(!clicked){const row=all.find(c=>c.id===chapter);if(row)clicked=at0(row.source,row.id)}
  const canon=clicked?.canon||p?.canon||null
  if(!clicked)clicked={source,id:chapter,lang:lang||'en',pages:0,by:'',canon,row:null}
  const canonRow=(canon&&all.find(c=>c.canon===canon))||clicked.row||null
  const label=canonRow?chapterLabel(canonRow):chapterLabel({})
  // Tenta a fonte clicada primeiro; se ela falhar, usa outra fonte que tenha o mesmo capítulo.
  const cands=[],seen=new Set(),add=x=>{if(!x)return;const k=x.source+'\0'+x.id;if(!seen.has(k)){seen.add(k);cands.push(x)}}
  add(clicked)
  if(canon&&!prefs.only)for(const c of all)if(c.canon===canon){add(at0(c.source,c.id));for(const o of c.others||[])add(at0(o.source,o.id))}
  let chosen=null,info=null,fail=[]
  for(const x of cands){
    try{const got=await pagesOf(x.source,x.id);if(!got.count)throw Error('Capítulo sem páginas.');chosen=x;info=got;break}
    catch(e){if(signal.aborted)return;fail.push(`${sources?.[x.source]||x.source}: ${e.message}`)}
  }
  if(signal.aborted)return
  if(!chosen)throw Error(fail[0]?`Não foi possível abrir este capítulo. ${fail[0]}`:'Nenhuma fonte disponível para este capítulo agora.')
  const nav=onlyFrom(all,chosen.source),idx=canonRow?nav.findIndex(c=>c.canon===canonRow.canon):-1
  open({key:'mal:'+id,source:chosen.source,chapter:chosen.id,lang:chosen.lang,label,canon,
    title:nameOf(m)+` (${[chosen.by,sources?.[chosen.source]||chosen.source].filter(Boolean).join(', ')})`,back:link('m',id),
    img:info.img,pages:pageList(info,chosen.source,chosen.id),
    list:nav.map(x=>[link('ler',x.source,id,x.lang||lang,x.id),chapterLabel(x)]),index:idx,n:idx+1,total:nav.length,
    scroll:['Manhwa','Manhua'].includes(m.type)},p)
}
async function readExt(signal,[source,id,chapter]){
  sources??=await api('/api/sources',null,signal)
  start({title:'Carregando…',back:link('ext',source,id)})
  const key='ext:'+source+':'+id
  const [m,list,info,p]=await Promise.all([api('/api/ext',{source,id},signal),api('/api/chapters',{source,ref:id,lang:extLang(source)},signal),
    pagesOf(source,chapter),api('/api/progress',{key},signal)])
  if(signal.aborted)return
  const i=list.findIndex(c=>c.id===chapter),c=list[i]
  open({key,source,chapter,lang:c?.lang||'en',label:c?chapterLabel(c):'Capítulo',title:(m.title||id)+` (${[c?.by,sources?.[source]||source].filter(Boolean).join(', ')})`,back:link('ext',source,id),
    img:info.img,pages:pageList(info,source,chapter),
    list:list.map(x=>[link('ler-ext',source,id,x.id),chapterLabel(x)]),index:i,n:i+1,total:list.length,
    scroll:['Manhwa','Manhua'].includes(m.type)},p)
}
async function readLocal(signal,[id]){
  start({title:id,back:'#/arquivos'})
  const [v,p]=await Promise.all([api('/api/volume',{v:id},signal),api('/api/progress',{key:'local:'+id},signal)])
  if(signal.aborted)return
  if(!v.pages.length)throw Error('Volume sem imagens')
  open({key:'local:'+id,source:'',chapter:id,lang:'ja',label:id,title:id,back:'#/arquivos',id,list:[],index:-1,
    pages:v.pages.map(p=>({...p,src:imgURL(id,p.img)}))},p)
}
function start(b){
  $('title').textContent=b.title;$('back').href=b.back;$('pos').textContent='';$('paper').replaceChildren(el('p',{textContent:'Abrindo…'}))
  for(const k of ['chapter','shift','show','hd'])$(k).hidden=true
  $('prev').disabled=$('next').disabled=$('seek').disabled=true;chrome()
}
function open(b,p){
  if(small.matches&&!prefs.hint){prefs.hint=true;savePrefs();flash('Toque no meio da página para esconder ou mostrar os controles.')}
  $('seek').disabled=false;$('seek').max=b.pages.length
  book=b;$('title').textContent=b.title;naming()
  $('chapter').hidden=!b.list.length;$('chapter').replaceChildren(...b.list.map(([href,t])=>new Option(t,href)));$('chapter').selectedIndex=b.index
  $('show').hidden=!b.pages.some(x=>x.blocks.length)
  $('hd').hidden=!WEB||b.source!=='mangadex';$('hd').setAttribute('aria-pressed',highRes(b.img))
  if(b.id&&$('show').hidden)flash('Este volume ainda não tem OCR.')
  at=p&&(p.canon&&b.canon?p.canon===b.canon:p.chapter===b.chapter)?Math.min(p.page,b.pages.length-1):0
  half=0;layout()
}
const small=matchMedia('(max-width:760px)')
const mode=()=>prefs.modes?.[book.key]||(book.scroll?'scroll':prefs.mode||'single')
const odd=()=>prefs.shift?.[book.key]?0:1 // capa sozinha na página dupla
const count=()=>mode()==='double'&&at>=odd()?2:1
// só no celular: 1 é a segunda metade de uma página dupla dividida, que começa pela direita
let half=0
const cut=()=>small.matches?+prefs.cut||0:0 // parte cortada de cada lado
const splits=(w,h)=>small.matches&&!!prefs.split&&mode()==='single'&&w>h*1.1&&$('paper').clientHeight>$('paper').clientWidth
const splitNow=()=>{const i=$('paper').querySelector('.page img');return !!i&&splits(i.naturalWidth,i.naturalHeight)}
// Páginas já baixadas ficam prontas para virar sem piscar.
const pool=new Map()
function ready(p,decode){
  let i=pool.get(p.src);if(i&&i.complete&&!i.naturalWidth)i=null // falhou: tenta de novo
  if(!i){i=new Image();i.alt='';i.src=p.src}
  pool.delete(p.src);pool.set(p.src,i);while(pool.size>10)pool.delete(pool.keys().next().value)
  if(decode)i.decode?.().catch(()=>{})
  return i
}
// A lista de páginas de um capítulo vale por 10 minutos: o próximo já chega pronto quando o atual termina.
const lists=new Map()
function pagesOf(source,chapter){
  const k=source+'\0'+chapter,hit=lists.get(k);if(hit&&hit.until>Date.now())return hit.got
  const got=api('/api/pages',{source,chapter});if(lists.size>20)lists.clear()
  lists.set(k,{got,until:Date.now()+600e3});got.catch(()=>lists.delete(k));return got
}
function prepareNext(){
  const next=book.index>=0&&book.list[book.index+1];if(!next||book.ahead||at<book.pages.length-4)return
  book.ahead=true;const p=next[0].slice(2).split('/').map(decodeURIComponent),source=p[1],chapter=p.at(-1)
  pagesOf(source,chapter).then(i=>{if(i.count&&!$('reader').hidden)pageList(i,source,chapter).slice(0,2).forEach(x=>ready(x,true))}).catch(()=>{})
}
const pairStart=i=>mode()!=='double'?i:i<odd()?0:i-(i-odd())%2

function layout(){
  watcher?.disconnect();const scroll=mode()==='scroll'
  $('reader').classList.toggle('scroll',scroll);$('reader').classList.toggle('cut',!!cut());$('mode').value=mode()
  if(!scroll)return draw()
  closePop();$('shift').hidden=true
  const els=book.pages.map(p=>render(p,true));$('paper').replaceChildren(...els)
  const paper=$('paper'),target=els[at],img=target.querySelector('img')
  target.scrollIntoView();const top=paper.scrollTop
  // a página atual é a que cruza o meio da tela
  watcher=new IntersectionObserver(es=>{const e=es.find(e=>e.isIntersecting);if(e){at=els.indexOf(e.target);soonest();moved()}},{root:$('paper'),rootMargin:'-50% 0px -50% 0px'})
  const soonest=()=>els.slice(at,at+4).forEach(e=>{const i=e.querySelector('img');if(i)i.loading='eager'}) // as próximas não esperam chegar perto
  soonest()
  // Só acompanha a rolagem com a página pronta: antes disso as alturas mudam e a posição salva escorregaria.
  const watch=()=>{
    if(!target.isConnected)return
    if(Math.abs(paper.scrollTop-top)<2)target.scrollIntoView({block:target.offsetHeight<paper.clientHeight/2?'center':'start'})
    els.forEach(e=>watcher.observe(e))
  }
  if(img.complete)requestAnimationFrame(watch);else{img.addEventListener('load',watch,{once:true});img.addEventListener('error',watch,{once:true})}
  moved();textMode()
}
function draw(){
  closePop();at=pairStart(at)
  const pages=book.pages.slice(at,at+count())
  $('paper').replaceChildren(...pages.map(p=>render(p)))
  $('shift').hidden=mode()!=='double'
  book.pages.slice(at+pages.length,at+pages.length+4).forEach((p,i)=>ready(p,i<pages.length))
  moved();textMode()
}
function textMode(){$('show').setAttribute('aria-pressed',!!prefs.show);$('paper').classList.toggle('show',!!prefs.show)}
function moved(){
  const last=Math.min(at+count(),book.pages.length)
  $('pos').textContent=`${at+1}${last>at+1?'–'+last:splitNow()?half?'b':'a':''} / ${book.pages.length}`
  $('seek').value=at+1;$('seek').dir=mode()==='scroll'?'ltr':'rtl'
  $('prev').disabled=!at&&book.index<=0
  $('next').disabled=last>=book.pages.length&&!(book.index>=0&&book.index+1<book.list.length)
  prepareNext()
  dirty=true;clearTimeout(saveTimer);saveTimer=setTimeout(saveProgress,700)
}
function saveProgress(keepalive=false){
  clearTimeout(saveTimer);if(!book||!dirty)return
  dirty=false;const {key,source,chapter,label,lang,pages,n,total,canon}=book
  const payload={key,source,chapter,label,lang,n,total,canon,title:book.title,first:at,page:Math.min(at+count(),pages.length)-1,pages:pages.length}
  post('/api/progress',payload,keepalive).catch(e=>{if(!keepalive)flash('Progresso não salvo: '+e.message)})
}
function leave(){saveProgress();watcher?.disconnect();closePop();book=null}

function render(p,lazy=false){
  const page=el('div',{className:'page'}),img=lazy?el('img',{alt:'',loading:'lazy'}):ready(p)
  img.alt='Página '+(book.pages.indexOf(p)+1)
  const fit=()=>{ // cabe na altura e na parte que lhe cabe da largura
    if(!book)return
    const c=cut(),w=p.w||img.naturalWidth,t=p.h||img.naturalHeight
    if(mode()==='scroll'){page.style.cssText=c&&w&&w<t?`aspect-ratio:${w*(1-2*c)}/${t};min-height:0`:p.w?`aspect-ratio:${p.w}/${p.h};container-type:size;min-height:0`:img.naturalWidth?'min-height:0':'';return}
    let r=w/t;if(!r)return
    if(splits(w,t)){r/=2;img.style.objectPosition=half?'left':'right'}else{img.style.objectPosition='';if(r<1)r*=1-2*c}
    const h=Math.min($('paper').clientHeight,$('paper').clientWidth/count()/r)
    page.style.height=h+'px';page.style.width=h*r+'px'
  }
  page.fit=fit;img.onload=()=>{fit();if(splitNow())moved()}
  img.onerror=()=>{
    if(p.alt&&!img.dataset.alt){img.dataset.alt='1';img.src=p.alt;return} // servidor de imagens fora: vem pela Vercel
    const f=el('div',{className:'fail'},el('button',{textContent:'Página falhou. Tentar de novo',onclick:()=>{f.replaceWith(img);img.src=p.src+'&t='+Date.now()}}));img.replaceWith(f)}
  if(lazy)img.src=p.src
  page.append(img)
  p.blocks.forEach(b=>{
    const [x0,y0,x1,y1]=b.box
    const d=el('div',{className:'block'+(b.vertical?' v':''),lang:'ja'},...b.lines.map(l=>el('span',{textContent:l})))
    Object.assign(d.style,{left:x0/p.w*100+'%',top:y0/p.h*100+'%',minWidth:(x1-x0)/p.w*100+'%',minHeight:(y1-y0)/p.h*100+'%',fontSize:b.font_size/p.h*100+'cqh'})
    d.onclick=e=>word(e,d,b,p)
    page.append(d)
  })
  fit();requestAnimationFrame(fit)
  return page
}
function jump(i,h=0){at=i;half=h;if(mode()==='scroll')$('paper').children[at].scrollIntoView();else draw()}
function turn(d){
  if(!book)return
  if(splitNow()&&half!==(d>0?1:0)){half=d>0?1:0;refit();return moved()}
  const n=d>0?at+count():pairStart(at-1)
  if(d>0?n<book.pages.length:at>0){
    jump(n);if(d<0&&splitNow()){half=1;refit();moved()}
  }else{const c=book.index>=0&&book.list[book.index+d];if(c)location.hash=c[0]}
}

// ---------- dicionário ----------
let lookupId=0
async function word(e,d,b,p){
  if(String(getSelection()))return // seleção manual, ex.: para o Yomitan
  let caret=document.caretPositionFromPoint?.(e.clientX,e.clientY)
  if(!caret){const r=document.caretRangeFromPoint?.(e.clientX,e.clientY);caret=r&&{offsetNode:r.startContainer,offset:r.startOffset}} // Safari
  const node=caret?.offsetNode
  const nodes=[...d.children].map(s=>s.firstChild).filter(Boolean),idx=nodes.indexOf(node)
  if(idx<0)return
  let off=caret.offset
  // o cursor cai entre dois caracteres; confere em qual deles foi o clique
  const hit=i=>{if(i<0||i>=node.length)return false;const r=new Range();r.setStart(node,i);r.setEnd(node,i+1)
    const q=r.getBoundingClientRect();return e.clientX>=q.left&&e.clientX<=q.right&&e.clientY>=q.top&&e.clientY<=q.bottom}
  if(!hit(off)&&hit(off-1))off--
  const text=nodes.map(n=>n.data).join(''),base=nodes.slice(0,idx).reduce((a,n)=>a+n.length,0)
  const mine=++lookupId,{id,pages}=book
  let r;try{r=await post('/api/lookup',{text,at:Math.min(base+off,text.length-1)})}catch(err){return flash(err.message)}
  if(mine!==lookupId||!r||!d.isConnected)return
  closePop();d.classList.add('on');mark(nodes,r.start,r.end)
  const pop=$('pop')
  pop.replaceChildren(el('h3',{textContent:r.term,lang:'ja'}))
  if(!r.entries.length)pop.append(el('p',{textContent:'Não está no dicionário.'}))
  const note=x=>{const gloss=x.senses.slice(0,5).map(s=>s.gloss.join('; '))
    return {id,img:p.img,page:pages.indexOf(p)+1,box:b.box,sentence:text,start:r.start,end:r.end,
      term:x.kanji.includes(r.term)||x.kana.includes(r.term)?r.term:x.kanji[0]||x.kana[0],reading:x.kana[0],meaning:gloss.map((g,i)=>`${i+1}. ${g}`).join('\n')}}
  // a primeira acepção entra no caderno sozinha; falhar aqui não atrapalha a leitura
  if(r.entries.length)post('/api/words',note(r.entries[0])).catch(e=>flash('Palavra não guardada: '+e.message))
  for(const x of r.entries){
    const gloss=x.senses.slice(0,5).map(s=>s.gloss.join('; '))
    const add=el('button',{textContent:'+ Anki',onclick:async()=>{
      add.disabled=true
      try{
        await post('/api/anki',note(x))
        add.textContent='No Anki ✓'
      }catch(err){add.disabled=false;flash(err.message)}
    }})
    pop.append(el('div',{className:'entry'},el('div',{className:'r',lang:'ja',textContent:[x.kana[0],...x.kanji.slice(0,3)].join(' · ')}),
      el('ol',{},...gloss.map(g=>el('li',{textContent:g}))),add))
  }
  pop.hidden=false
  const q=d.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight
  pop.style.left=Math.max(8,q.right+w+16<innerWidth?q.right+8:q.left-w-8)+'px'
  pop.style.top=Math.max(8,Math.min(q.top,innerHeight-h-8))+'px'
}
function mark(nodes,a,b){
  if(!window.Highlight)return
  const ranges=[];let base=0
  for(const n of nodes){const s=Math.max(a-base,0),t=Math.min(b-base,n.length)
    if(s<t){const r=new Range();r.setStart(n,s);r.setEnd(n,t);ranges.push(r)}base+=n.length}
  CSS.highlights.set('word',new Highlight(...ranges))
}
function closePop(){lookupId++;$('pop').hidden=true;window.CSS?.highlights?.clear();document.querySelector('.block.on')?.classList.remove('on')}

// ---------- controles ----------
function setMode(m){(prefs.modes??={})[book.key]=m;if(!book.scroll)prefs.mode=m;savePrefs();layout()}
function toggleText(){prefs.show=!prefs.show;savePrefs();textMode()}
$('next').onclick=()=>turn(1);$('prev').onclick=()=>turn(-1)
$('show').onclick=toggleText
$('hd').onclick=()=>{if(book){prefs.hd=!highRes(book.img);savePrefs();route()}}
$('mode').onchange=()=>{if(book)setMode($('mode').value);$('mode').blur()}
$('chapter').onchange=()=>{location.hash=$('chapter').value;$('chapter').blur()}
for(const k of ['cut','split','tap']){$(k).value=prefs[k]||'';$(k).onchange=()=>{prefs[k]=$(k).value;savePrefs();half=0;if(book)layout();$(k).blur()}}
$('shift').onclick=()=>{(prefs.shift??={})[book.key]=!prefs.shift[book.key];savePrefs();draw()}
// luz: a interface e a página mudam juntas; "auto" segue o aparelho
const LIGHTS={claro:'claro',papel:'papel (descansa a vista)',noite:'noite',auto:'igual ao aparelho'},dark=matchMedia('(prefers-color-scheme:dark)')
function light(){
  const v=prefs.light||'claro',glow=prefs.glow||100
  document.documentElement.dataset.luz=v==='auto'?dark.matches?'noite':'claro':v
  document.documentElement.style.setProperty('--glow',glow/100);document.documentElement.toggleAttribute('data-escuro',glow<100);$('glow').value=glow
  document.querySelectorAll('[data-light]').forEach(s=>s.value=v)
}
document.querySelectorAll('[data-light]').forEach(s=>{s.append(...Object.entries(LIGHTS).map(([v,t])=>new Option(t,v)));s.onchange=()=>{prefs.light=s.value;savePrefs();light();s.blur()}})
$('glow').oninput=()=>{prefs.glow=+$('glow').value;light()};$('glow').onchange=()=>{savePrefs();$('glow').blur()}
dark.onchange=light;light()

const refit=()=>document.querySelectorAll('.page').forEach(p=>p.fit())
function chrome(){$('reader').classList.toggle('bare',!!prefs.bare)}
$('seek').oninput=()=>$('pos').textContent=`${$('seek').value} / ${book.pages.length}`
$('seek').onchange=()=>{jump($('seek').value-1);$('seek').blur()}
// toque: esquerda avança, direita volta (sentido japonês), meio mostra os controles; com zoom, nada vira
const zoomed=()=>window.visualViewport?.scale>1.05
$('paper').addEventListener('click',e=>{
  if(!book||zoomed()||String(getSelection())||e.target.closest('.block,button'))return
  if(!$('pop').hidden)return // este toque só fecha o dicionário
  const x=e.clientX/innerWidth
  const side=mode()==='scroll'?0:x<.35?1:x>.65?-1:0,tap=small.matches?prefs.tap:''
  if(side&&tap!=='gesto')turn(tap==='mao'?1:side)
  else{prefs.bare=!prefs.bare;savePrefs();chrome();refit()}
})
let touch
$('paper').addEventListener('touchstart',e=>{touch=e.touches.length===1&&!zoomed()?e.touches[0]:null},{passive:true})
$('paper').addEventListener('touchend',e=>{
  if(!touch||!book||mode()==='scroll'||zoomed()||e.touches.length)return
  const t=e.changedTouches[0],x=t.clientX-touch.clientX,y=t.clientY-touch.clientY;touch=null
  if(Math.abs(x)>50&&Math.abs(x)>2*Math.abs(y)){e.preventDefault();turn(x>0?1:-1)}
})
document.addEventListener('click',e=>{if(!e.target.closest('#pop,.block'))closePop();if(!e.target.closest('#nav')){$('nav').classList.remove('open');$('more').setAttribute('aria-expanded','false')}})
// tela cheia: o iPhone só permite pelo ícone na Tela de Início, então lá o botão ensina o caminho
const alone=matchMedia('(display-mode:standalone)').matches||navigator.standalone,canFull=document.documentElement.requestFullscreen&&document.fullscreenEnabled
const fulls=document.querySelectorAll('.full')
for(const b of fulls){
  b.hidden=!WEB||!!alone&&!canFull
  b.onclick=()=>{
    if(!canFull)return $('install').showModal()
    if(document.fullscreenElement)return document.exitFullscreen()
    document.documentElement.requestFullscreen().then(()=>{if(book){prefs.bare=true;savePrefs();chrome();refit()}},()=>flash('O navegador não permitiu a tela cheia.'))
  }
}
document.addEventListener('fullscreenchange',()=>{for(const b of fulls)b.textContent=document.fullscreenElement?'Sair da tela cheia':'Tela cheia'})
// a tela não apaga durante a leitura; o navegador solta sozinho quando a aba some
let awake,asking=false
async function stayAwake(){
  const want=()=>!$('reader').hidden&&document.visibilityState==='visible'
  if(!want()){awake?.release();awake=null;return}
  if(!navigator.wakeLock||asking||awake&&!awake.released)return
  asking=true;awake=await navigator.wakeLock.request('screen').catch(()=>null);asking=false
  if(!want())stayAwake()
}
document.addEventListener('visibilitychange',stayAwake)
new MutationObserver(stayAwake).observe($('reader'),{attributeFilter:['hidden']})
$('tune').onclick=()=>$('tune').setAttribute('aria-expanded',$('bar').classList.toggle('open'))
$('skip').onclick=()=>($('view').hidden?$('paper'):$('view')).focus()
$('more').onclick=()=>$('more').setAttribute('aria-expanded',$('nav').classList.toggle('open'))
document.querySelectorAll('.pc').forEach(a=>a.hidden=!['127.0.0.1','localhost'].includes(location.hostname))
if(WEB)document.querySelectorAll('.pc,.app').forEach(a=>a.remove())
document.addEventListener('keydown',e=>{
  if(!book||e.ctrlKey||e.altKey||e.metaKey||e.target.closest('select,input'))return
  if(e.key==='ArrowLeft')turn(1);else if(e.key==='ArrowRight')turn(-1)
  else if(e.key==='Escape'){if($('pop').hidden)$('back').click();else closePop()}
  else if(e.key==='t')toggleText();else if(e.key==='d')setMode(mode()==='double'?'single':'double')
})
addEventListener('resize',refit)
addEventListener('pagehide',()=>saveProgress(true))
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')saveProgress(true)})
$('names').value=prefs.names||'romaji'
$('names').onchange=e=>{prefs.names=e.target.value;savePrefs();route()}
history.scrollRestoration='manual';history.replaceState({step},'')
addEventListener('popstate',e=>{
  const to=e.state?.step,back=to<step
  if(to==null)history.replaceState({step:++step},'');else step=to
  // no iPhone, o gesto de voltar já desliza a tela: não anima de novo
  came={back,drawn:e.hasUAVisualTransition||Date.now()-edge<1500}
})
addEventListener('hashchange',go)
// a internet voltou: refaz sozinho o que tinha falhado na tela
addEventListener('online',()=>{for(const b of document.querySelectorAll('#view button,#paper button'))if(/entar de novo$/.test(b.textContent))b.click()})
addEventListener('scroll',()=>{if(!landing&&!sheet&&!$('view').hidden&&shown===location.hash)tops[step]=scrollY},{passive:true})
addEventListener('touchstart',e=>{const x=e.touches[0].clientX;edge=x<32||x>innerWidth-32?Date.now():0},{passive:true})
addEventListener('click',e=>{tapped=e.target.closest?.('a[href^="#/"]')},true)
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&sheet&&!$('view').hidden&&!document.querySelector('dialog[open]'))shutSheet()})
// o dedo ou o mouse parou em um mangá: a ficha já começa a vir
let aim
const aimAt=e=>{clearTimeout(aim);const a=WEB&&e.target.closest?.('a[href^="#/m/"]');if(a)aim=setTimeout(()=>call('/api/manga?id='+a.hash.slice(4)).catch(()=>{}),65)}
addEventListener('pointerover',e=>{if(e.pointerType==='mouse')aimAt(e)},{passive:true})
addEventListener('pointerdown',aimAt,{passive:true});addEventListener('pointercancel',()=>clearTimeout(aim),{passive:true})
route()
$('bell').onclick=()=>{$('alerts').showModal();drawAlerts()}
$('alerts-close').onclick=()=>$('alerts').close()
// clicar fora fecha; abrir um item troca de tela e fecha
$('alerts').onclick=e=>{if(e.target===$('alerts')&&e.offsetX< -4||e.target.closest('a'))$('alerts').close()}
// o que foi apagado também some da página inicial
$('alerts').onclose=()=>{if(changed&&['','#/'].includes(location.hash))route();changed=false}
setTimeout(badge,2500)
