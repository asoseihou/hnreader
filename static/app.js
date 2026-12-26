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
async function api(path,params,signal){
  const r=await fetch(path+(params?'?'+new URLSearchParams(params):''),{signal})
  const v=await r.json();if(!r.ok)throw Error(v.error);return v
}
async function post(path,body,keepalive=false){
  const r=await fetch(path,{method:'POST',keepalive,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const v=await r.json();if(!r.ok)throw Error(v.error);return v
}

// ---------- rotas ----------
// Cada navegação cancela os pedidos da anterior: resposta atrasada nunca pinta a tela nova.
let nav=new AbortController(),poll
const link=(...p)=>'#/'+p.map(encodeURIComponent).join('/')
const pages={'':explore,m:manga,estante:shelf,historico:history_,arquivos:files,achar:findPage,match:matchPage,wrapped:wrappedPage,ler:readOnline,local:readLocal}
async function route(){
  leave();nav.abort();nav=new AbortController();clearTimeout(poll)
  const {signal}=nav,[path,query]=location.hash.slice(2).split('?')
  let parts;try{parts=path.split('/').map(decodeURIComponent)}catch{parts=['']}
  const page=pages[parts[0]]||explore,reading=page===readOnline||page===readLocal
  $('reader').hidden=!reading;$('nav').hidden=$('view').hidden=reading
  for(const a of $('nav').querySelectorAll('a'))a.toggleAttribute('aria-current',a.hash===(parts[0]?'#/'+parts[0]:'#/'))
  if(!reading)$('view').replaceChildren(el('p',{textContent:'Carregando…'}))
  try{await page(signal,parts.slice(1),new URLSearchParams(query))}
  catch(e){if(signal.aborted)return
    const box=el('div',{},el('p',{textContent:e.message}),el('button',{textContent:'Tentar de novo',onclick:route}))
    if(reading)$('paper').replaceChildren(box);else $('view').replaceChildren(box)}
}
function show(signal,...kids){if(!signal.aborted)$('view').replaceChildren(...kids.filter(Boolean))}

function card(href,title,sub,img){
  const pic=img&&el('img',{src:img,alt:'',loading:'lazy',decoding:'async',onerror(){this.replaceWith('Sem capa')}})
  return el('div',{className:'card'},el('a',{href},el('span',{className:'cover'},pic||'Sem capa'),el('strong',{textContent:title}),el('small',{textContent:sub})))
}

// ---------- explorar ----------
let facets,sources
async function explore(signal,_,q){
  facets??=await api('/api/facets')
  const f=Object.fromEntries(['q','type','status','order','genre','page'].map(k=>[k,q.get(k)||'']))
  const go=(change)=>{const n=Object.entries({...f,page:'',...change}).filter(([,v])=>v);location.hash='#/'+(n.length?'?'+new URLSearchParams(n):'')}
  const input=el('input',{id:'q',type:'search',placeholder:'Buscar em inglês, romaji ou japonês',value:f.q})
  input.setAttribute('aria-label','Buscar título')
  const all=(first,list,names={})=>({'':first,...Object.fromEntries(list.map(v=>[v,names[v]||v]))})
  const form=el('form',{id:'filters',onsubmit(e){e.preventDefault();go({q:input.value})}},input,
    select(all('Todos os tipos',facets.types),f.type,'Tipo',v=>go({type:v})),
    select(all('Qualquer status',facets.statuses,STATUS),f.status,'Status',v=>go({status:v})),
    select(all('Todos os gêneros',facets.genres),f.genre,'Gênero',v=>go({genre:v})),
    select(ORDERS,f.order||'popular','Ordem',v=>go({order:v})),el('button',{textContent:'Buscar'}))
  const r=await api('/api/search',Object.entries({...f,order:f.order==='az'&&['en','ja'].includes(prefs.names)?'az_'+prefs.names:f.order}).filter(([,v])=>v),signal)
  const last=Math.ceil(r.total/r.size),turnTo=(d,t,off)=>el('button',{textContent:t,disabled:off,onclick:()=>{go({page:String(r.page+d)});scrollTo(0,0)}})
  show(signal,form,el('p',{textContent:r.total.toLocaleString('pt-BR')+' títulos'}),
    el('div',{className:'grid'},...r.rows.map(m=>card(link('m',m.id),nameOf(m),[m.type,m.score&&'★ '+m.score].filter(Boolean).join(' · '),m.cover))),
    last>1&&el('div',{className:'pager'},turnTo(-1,'← Anterior',!r.page),`${r.page+1} de ${last}`,turnTo(1,'Próxima →',r.page+1>=last)))
}

// ---------- ficha ----------
const chapterLabel=c=>(c.n?'Cap. '+c.n:'Único')+(c.title?' · '+c.title:'')
const pickLang=(langs,want)=>[want,prefs.lang,'pt-br','en'].find(l=>langs.includes(l))||langs[0]
async function manga(signal,[id]){
  const m=await api('/api/manga',{id},signal)
  const online=el('div',{},el('p',{textContent:'Procurando capítulos…'}))
  show(signal,el('div',{className:'detail'},
    el('div',{},m.cover?el('img',{src:m.cover,alt:''}):null),
    el('div',{},el('h1',{textContent:nameOf(m),lang:nameLang(m)}),el('div',{className:'ja',textContent:otherNames(m)}),
      el('p',{textContent:[m.type,STATUS[m.status]||m.status,m.year,m.score&&'★ '+m.score,m.authors.replaceAll('|',' · ')].filter(Boolean).join(' · ')}),
      el('p',{textContent:m.genres.split('|').join(' · ')}),el('p',{textContent:m.synopsis}),
      el('div',{className:'row'},select(LISTS,m.list,'Estante',async v=>{try{await post('/api/list',{id:m.id,list:v});flash('Estante atualizada')}catch(e){flash(e.message)}})),
      online)))
  let source=m.progress?.source||prefs.source
  async function load(){
    try{
      sources??=await api('/api/sources',null,signal)
      if(!sources[source])source=Object.keys(sources)[0]
      const from=()=>Object.keys(sources).length>1?select(sources,source,'Fonte',v=>{prefs.source=source=v;savePrefs();online.replaceChildren(el('p',{textContent:'Procurando capítulos…'}));load()}):null
      const wanted=source,ed=await api('/api/editions',{id,source},signal)
      if(wanted!==source)return
      if(!ed.langs.length)return online.replaceChildren(el('div',{className:'row'},from()),el('p',{textContent:`Sem capítulos em ${sources[source]}. Se tiver os arquivos, use Meus arquivos.`}))
      const draw=async lang=>{
        const list=await api('/api/chapters',{source:wanted,ref:ed.ref,lang},signal),p=m.progress
        if(wanted!==source)return
        const resume=p&&list.find(c=>c.id===p.chapter)
        const pick=select(Object.fromEntries(ed.langs.map(l=>[l,langName(l)])),lang,'Idioma',l=>{prefs.lang=l;savePrefs();draw(l).catch(fail)})
        online.replaceChildren(el('div',{className:'row'},from(),pick,
          list.length?el('a',{href:link('ler',source,id,lang,(resume||list[0]).id),textContent:resume?`Continuar ${chapterLabel(resume)}, p. ${p.page+1}`:'Começar a ler'}):null),
          el('ul',{className:'chapters'},...list.map(c=>el('li',{},el('a',{href:link('ler',source,id,lang,c.id),className:c===resume?'now':''},el('span',{textContent:chapterLabel(c)}),el('small',{textContent:`${c.by||'Sem grupo'} · ${c.pages} p.`}))))),
          list.length?el('p',{textContent:`Capítulos de ${sources[source]}, com crédito aos grupos citados.`}):el('p',{textContent:'Nenhum capítulo legível neste idioma.'}))
      }
      await draw(pickLang(ed.langs,m.progress?.lang))
    }catch(e){fail(e)}
  }
  function fail(e){if(!signal.aborted)online.replaceChildren(el('p',{textContent:e.message}),el('button',{textContent:'Tentar de novo',onclick:load}))}
  await load()
}

// ---------- estante e histórico ----------
async function shelf(signal){
  const rows=await api('/api/shelf',null,signal)
  show(signal,el('h1',{textContent:'Minha estante'}),!rows.length&&el('p',{textContent:'Vazia. Abra um título e escolha uma lista.'}),
    ...Object.entries(LISTS).flatMap(([k,name])=>{const list=rows.filter(r=>r.list===k)
      return list.length?[el('h2',{textContent:`${name} (${list.length})`}),el('div',{className:'grid'},...list.map(r=>card(link('m',r.id),nameOf(r)||'Fora do catálogo',r.type||'',r.cover)))]:[]}))
}
async function history_(signal){
  const rows=await api('/api/history',null,signal)
  show(signal,el('h1',{textContent:'Histórico'}),!rows.length&&el('p',{textContent:'Nada lido ainda.'}),
    el('div',{className:'grid'},...rows.map(r=>{const local=r.key.startsWith('local:'),id=r.key.slice(local?6:4)
      return card(local?link('local',id):link('ler',r.source,id,r.lang,r.chapter),nameOf(r)||id,`${local?'':r.label+' · '}p. ${r.page+1} de ${r.pages}`,r.cover)})))
}

// ---------- arquivos locais ----------
const imgURL=(v,p)=>'/img?'+new URLSearchParams({v,p})
async function files(signal){
  const [list,st]=await Promise.all([api('/api/library',null,signal),api('/api/ocr',null,signal)])
  const status=el('p',{role:'status'}),out=[]
  for(const serie of new Set(list.map(v=>v.serie))){
    out.push(el('h2',{textContent:serie}),el('div',{className:'grid'},...list.filter(v=>v.serie===serie).map(v=>{
      const c=card(v.pages?link('local',v.id):'#/arquivos',v.volume,v.pages?v.pages+' páginas':'Compactado: processe o OCR para abrir',v.cover&&imgURL(v.id,v.cover))
      if(!v.ocr)c.append(el('button',{textContent:'Processar OCR',disabled:!!st.id,onclick:async()=>{try{await post('/api/ocr',{id:v.id});route()}catch(e){flash(e.message)}}}))
      return c})))
  }
  show(signal,el('h1',{textContent:'Meus arquivos'}),el('p',{},'Coloque volumes em ',el('code',{textContent:'biblioteca\\Série\\Volume'}),' ou ',el('code',{textContent:'biblioteca\\Série\\Volume.cbz'}),'. O OCR e o dicionário funcionam aqui.'),status,...out)
  const watch=s=>{
    status.textContent=s.id?`OCR de ${s.id}: ${s.done} de ${s.total||'?'} páginas.`:s.error||''
    if(s.id)poll=setTimeout(async()=>{try{const n=await api('/api/ocr',null,signal);n.id?watch(n):route()}catch{if(!signal.aborted)status.textContent='O leitor foi encerrado. Abra-o de novo.'}},2000)
  }
  if(!signal.aborted)watch(st)
}

// ---------- leitor ----------
let book=null,at=0,saveTimer,dirty=false,watcher
async function readOnline(signal,[source,id,lang,chapter]){
  start({title:'Carregando…',back:link('m',id)})
  sources??=await api('/api/sources',null,signal)
  const ed=await api('/api/editions',{id,source},signal)
  const [m,list,info]=await Promise.all([api('/api/manga',{id},signal),api('/api/chapters',{source,ref:ed.ref,lang},signal),api('/api/pages',{source,chapter},signal)])
  if(signal.aborted)return
  const i=list.findIndex(c=>c.id===chapter),c=list[i]
  open({key:'mal:'+id,source,chapter,lang,label:c?chapterLabel(c):'Capítulo',title:nameOf(m)+` (${[c?.by,sources[source]].filter(Boolean).join(', ')})`,back:link('m',id),
    pages:Array.from({length:info.count},(_,n)=>({src:'/page?'+new URLSearchParams({source,chapter,n:n+1}),blocks:[]})),
    list:list.map(x=>[link('ler',source,id,lang,x.id),chapterLabel(x)]),index:i,
    scroll:['Manhwa','Manhua'].includes(m.type)},m.progress)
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
  for(const k of ['chapter','shift','show'])$(k).hidden=true
  $('prev').disabled=$('next').disabled=true
}
function open(b,p){
  book=b;$('title').textContent=b.title
  $('chapter').hidden=!b.list.length;$('chapter').replaceChildren(...b.list.map(([href,t])=>new Option(t,href)));$('chapter').selectedIndex=b.index
  $('show').hidden=!b.pages.some(x=>x.blocks.length)
  if(b.id&&$('show').hidden)flash('Este volume ainda não tem OCR.')
  at=p?.chapter===b.chapter?Math.min(p.page,b.pages.length-1):0
  layout()
}
const mode=()=>prefs.modes?.[book.key]||(book.scroll?'scroll':prefs.mode||'single')
const odd=()=>prefs.shift?.[book.key]?0:1 // capa sozinha na página dupla
const count=()=>mode()==='double'&&at>=odd()?2:1
const pairStart=i=>mode()!=='double'?i:i<odd()?0:i-(i-odd())%2

function layout(){
  watcher?.disconnect();const scroll=mode()==='scroll'
  $('reader').classList.toggle('scroll',scroll);$('mode').value=mode()
  if(!scroll)return draw()
  closePop();$('shift').hidden=true
  const els=book.pages.map(p=>render(p,true));$('paper').replaceChildren(...els)
  els[at].scrollIntoView()
  // a página atual é a que cruza o meio da tela
  watcher=new IntersectionObserver(es=>{const e=es.find(e=>e.isIntersecting);if(e){at=els.indexOf(e.target);moved()}},{root:$('paper'),rootMargin:'-50% 0px -50% 0px'})
  els.forEach(e=>watcher.observe(e));moved();textMode()
}
function draw(){
  closePop();at=pairStart(at)
  const pages=book.pages.slice(at,at+count())
  $('paper').replaceChildren(...pages.map(p=>render(p)))
  $('shift').hidden=mode()!=='double'
  for(const p of book.pages.slice(at+pages.length,at+pages.length+2))new Image().src=p.src
  moved();textMode()
}
function textMode(){$('show').setAttribute('aria-pressed',!!prefs.show);$('paper').classList.toggle('show',!!prefs.show)}
function moved(){
  const last=Math.min(at+count(),book.pages.length)
  $('pos').textContent=`${at+1}${last>at+1?'–'+last:''} / ${book.pages.length}`
  $('prev').disabled=!at&&book.index<=0
  $('next').disabled=last>=book.pages.length&&!(book.index>=0&&book.index+1<book.list.length)
  dirty=true;clearTimeout(saveTimer);saveTimer=setTimeout(saveProgress,700)
}
function saveProgress(keepalive=false){
  clearTimeout(saveTimer);if(!book||!dirty)return
  dirty=false;const {key,source,chapter,label,lang,pages}=book
  post('/api/progress',{key,source,chapter,label,lang,first:at,page:Math.min(at+count(),pages.length)-1,pages:pages.length},keepalive).catch(e=>{if(!keepalive)flash('Progresso não salvo: '+e.message)})
}
function leave(){saveProgress();watcher?.disconnect();closePop();book=null}

function render(p,lazy=false){
  const page=el('div',{className:'page'}),img=el('img',{alt:'',loading:lazy?'lazy':'eager'})
  const fit=()=>{ // cabe na altura e na parte que lhe cabe da largura
    if(!book)return
    if(mode()==='scroll'){page.style.cssText=p.w?`aspect-ratio:${p.w}/${p.h};container-type:size`:img.naturalWidth?'min-height:0':'';return}
    const r=(p.w||img.naturalWidth)/(p.h||img.naturalHeight);if(!r)return
    const h=Math.min($('paper').clientHeight,$('paper').clientWidth/count()/r)
    page.style.height=h+'px';page.style.width=h*r+'px'
  }
  page.fit=fit;img.onload=fit
  img.onerror=()=>{const f=el('div',{className:'fail'},el('button',{textContent:'Página falhou. Tentar de novo',onclick:()=>{f.replaceWith(img);img.src=p.src+'&t='+Date.now()}}));img.replaceWith(f)}
  img.src=p.src;page.append(img)
  p.blocks.forEach(b=>{
    const [x0,y0,x1,y1]=b.box
    const d=el('div',{className:'block'+(b.vertical?' v':''),lang:'ja'},...b.lines.map(l=>el('span',{textContent:l})))
    Object.assign(d.style,{left:x0/p.w*100+'%',top:y0/p.h*100+'%',minWidth:(x1-x0)/p.w*100+'%',minHeight:(y1-y0)/p.h*100+'%',fontSize:b.font_size/p.h*100+'cqh'})
    d.onclick=e=>word(e,d,b,p)
    page.append(d)
  })
  requestAnimationFrame(fit)
  return page
}
function turn(d){
  if(!book)return
  const n=d>0?at+count():pairStart(at-1)
  if(d>0?n<book.pages.length:at>0){
    at=n;if(mode()==='scroll')$('paper').children[at].scrollIntoView();else draw()
  }else{const c=book.index>=0&&book.list[book.index+d];if(c)location.hash=c[0]}
}

// ---------- dicionário ----------
let lookupId=0
async function word(e,d,b,p){
  if(String(getSelection()))return // seleção manual, ex.: para o Yomitan
  const caret=document.caretPositionFromPoint?.(e.clientX,e.clientY),node=caret?.offsetNode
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
  for(const x of r.entries){
    const gloss=x.senses.slice(0,5).map(s=>s.gloss.join('; '))
    const add=el('button',{textContent:'+ Anki',onclick:async()=>{
      add.disabled=true
      try{
        await post('/api/anki',{id,img:p.img,page:pages.indexOf(p)+1,box:b.box,sentence:text,start:r.start,end:r.end,
          term:x.kanji.includes(r.term)||x.kana.includes(r.term)?r.term:x.kanji[0]||x.kana[0],reading:x.kana[0],meaning:gloss.map((g,i)=>`${i+1}. ${g}`).join('\n')})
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
$('mode').onchange=()=>{if(book)setMode($('mode').value);$('mode').blur()}
$('chapter').onchange=()=>{location.hash=$('chapter').value;$('chapter').blur()}
$('shift').onclick=()=>{(prefs.shift??={})[book.key]=!prefs.shift[book.key];savePrefs();draw()}
document.addEventListener('click',e=>{if(!e.target.closest('#pop,.block'))closePop()})
document.addEventListener('keydown',e=>{
  if(!book||e.ctrlKey||e.altKey||e.metaKey||e.target.closest('select,input'))return
  if(e.key==='ArrowLeft')turn(1);else if(e.key==='ArrowRight')turn(-1)
  else if(e.key==='Escape'){if($('pop').hidden)$('back').click();else closePop()}
  else if(e.key==='t')toggleText();else if(e.key==='d')setMode(mode()==='double'?'single':'double')
})
addEventListener('resize',()=>document.querySelectorAll('.page').forEach(p=>p.fit()))
addEventListener('pagehide',()=>saveProgress(true))
$('names').lastElementChild.value=prefs.names||'romaji'
$('names').lastElementChild.onchange=e=>{prefs.names=e.target.value;savePrefs();route()}
addEventListener('hashchange',route)
route()
