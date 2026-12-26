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
const pages={'':explore,indice:indexPage,celular:phonePage,palavras:wordsPage,dados:dataPage,m:manga,estante:shelf,historico:history_,arquivos:files,achar:findPage,match:matchPage,wrapped:wrappedPage,ler:readOnline,local:readLocal}
async function route(){
  leave();nav.abort();nav=new AbortController();clearTimeout(poll)
  const {signal}=nav,[path,query]=location.hash.slice(2).split('?')
  let parts;try{parts=path.split('/').map(decodeURIComponent)}catch{parts=['']}
  const page=pages[parts[0]]||explore,reading=page===readOnline||page===readLocal
  $('reader').hidden=!reading;$('nav').hidden=$('view').hidden=reading
  for(const a of $('nav').querySelectorAll('a'))a.toggleAttribute('aria-current',a.hash===(parts[0]?'#/'+parts[0]:'#/'))
  $('nav').classList.remove('open');$('more').setAttribute('aria-expanded','false')
  if(!reading)$('view').replaceChildren(el('p',{textContent:'Carregando…'}))
  try{await page(signal,parts.slice(1),new URLSearchParams(query))}
  catch(e){if(signal.aborted)return
    const back=reading&&$('back').getAttribute('href')
    const box=el('div',{},el('p',{textContent:e.message}),el('div',{className:'row'},el('button',{textContent:'Tentar de novo',onclick:route}),back?el('a',{href:back,textContent:'Voltar'}):null))
    if(reading)$('paper').replaceChildren(box);else $('view').replaceChildren(box)}
}
function show(signal,...kids){if(!signal.aborted)$('view').replaceChildren(...kids.filter(Boolean))}

const coverOf=(id,cover,large)=>cover&&'/capa?'+new URLSearchParams(large?{id,g:1}:{id})
const picture=src=>el('img',{src,alt:'',loading:'lazy',decoding:'async',onerror(){if(this.dataset.retry)return this.replaceWith(el('span',{className:'noimg',textContent:'Sem capa'}));this.dataset.retry=1;this.src=src+(src.includes('?')?'&':'?')+'r=1'}})
function card(href,title,sub,img,p){
  return el('div',{className:'card'},el('a',{href},el('span',{className:'cover'},img?picture(img):'Sem capa'),p&&bar(p),el('strong',{textContent:title}),el('small',{textContent:sub})))
}

// ---------- progresso ----------
// n/total é a posição do capítulo na lista da fonte; sem isso, mostra só a posição dentro do capítulo
const share=p=>p.total?(p.n-1+(p.page+1)/p.pages)/p.total:(p.page+1)/p.pages
const whereIs=p=>`p. ${p.page+1} de ${p.pages}`+(p.total?` · ${p.n} de ${p.total} capítulos`:'')
function bar(p){const i=el('i'),b=el('span',{className:'prog'},i);i.style.width=share(p)*100+'%';b.setAttribute('aria-hidden','true');return b}
function resumeOf(r){
  const local=r.key.startsWith('local:'),id=r.key.slice(local?6:4)
  return {local,name:nameOf(r)||id,href:local?link('local',id):link('ler',r.source,id,r.lang,r.chapter),cover:large=>coverOf(id,r.cover,large)}
}
const historyCard=r=>{const x=resumeOf(r);return card(x.href,x.name,(x.local?'':r.label+' · ')+whereIs(r),x.cover(),r)}

// ---------- explorar e índice ----------
let facets,sources
async function searchPage(base,q){
  facets??=await api('/api/facets')
  const f=Object.fromEntries(['q','type','status','order','genre','page'].map(k=>[k,q.get(k)||'']))
  const go=change=>{const n=Object.entries({...f,page:'',...change}).filter(([,v])=>v);location.hash=base+(n.length?'?'+new URLSearchParams(n):'')}
  const input=el('input',{id:'q',type:'search',placeholder:'Buscar em inglês, romaji ou japonês',value:f.q})
  input.setAttribute('aria-label','Buscar título')
  const all=(first,list,names={})=>({'':first,...Object.fromEntries(list.map(v=>[v,names[v]||v]))})
  const form=el('form',{id:'filters',onsubmit(e){e.preventDefault();go({q:input.value})}},input,
    select(all('Todos os tipos',facets.types),f.type,'Tipo',v=>go({type:v})),
    select(all('Qualquer status',facets.statuses,STATUS),f.status,'Status',v=>go({status:v})),
    select(all('Todos os gêneros',facets.genres),f.genre,'Gênero',v=>go({genre:v})),
    select(ORDERS,f.order||'popular','Ordem',v=>go({order:v})),el('button',{textContent:'Buscar'}))
  const r=await api('/api/search',Object.entries({...f,order:f.order==='az'&&['en','ja'].includes(prefs.names)?'az_'+prefs.names:f.order}).filter(([,v])=>v),nav.signal)
  const last=Math.ceil(r.total/r.size),turnTo=(d,t,off)=>el('button',{textContent:t,disabled:off,onclick:()=>{go({page:String(r.page+d)});scrollTo(0,0)}})
  return {f,go,form,input,rows:r.rows,total:el('p',{className:'dim',textContent:(r.similar?`Nada com “${f.q}”. Parecidos: `:'')+r.total.toLocaleString('pt-BR')+(r.total===1?' título':' títulos')}),
    pager:last>1&&el('div',{className:'pager'},turnTo(-1,'← Anterior',!r.page),`${r.page+1} de ${last}`,turnTo(1,'Próxima →',r.page+1>=last))}
}
async function explore(signal,_,q){
  const s=await searchPage('#/',q),home=!Object.values(s.f).some(Boolean)
  const [past,news,today]=home?await Promise.all([api('/api/history',null,signal),api('/api/news',null,signal),api('/api/today',null,signal)]):[[]]
  show(signal,home&&frontPage(past,s.rows),home&&goalBox(today),...(home&&news.rows.length?newsBox(news.rows):[]),home&&past.length>1&&el('h2',{textContent:'Lendo agora'}),home&&past.length>1&&el('div',{className:'grid'},...past.slice(1,8).map(historyCard)),
    home&&el('h2',{textContent:'Para explorar'}),s.form,s.total,
    el('div',{className:'grid'},...s.rows.map(m=>card(link('m',m.id),nameOf(m),[m.type,m.score&&'★ '+m.score].filter(Boolean).join(' · '),coverOf(m.id,m.cover)))),s.pager)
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
    el('div',{className:'grid'},...rows.slice(0,14).map(r=>card(link('ler',r.source,r.key.slice(4),r.lang,r.chapter),nameOf(r)||'Fora do catálogo',`${r.label} · ${langName(r.lang)}`,coverOf(r.key.slice(4),r.cover))))]
}
function frontPage([p],rows){
  // cinco títulos populares que mudam a cada dia
  const day=Math.floor(Date.now()/864e5),mix=m=>(m.id*(day%89+7))%97
  const picks=rows.filter(m=>m.cover&&p?.key!=='mal:'+m.id).sort((a,b)=>mix(a)-mix(b)).slice(0,6)
  const x=p?resumeOf(p):(m=>({name:nameOf(m),href:link('m',m.id),cover:l=>coverOf(m.id,m.cover,l)}))(picks.pop()),art=x.cover(true)
  return el('div',{className:'front'},
    el('section',{className:'pn p0'},art?picture(art):null,el('div',{},el('h1',{textContent:p?'Continue de onde parou':'Comece por aqui'}),
      el('p',{textContent:x.name}),p&&el('p',{textContent:(x.local?'':p.label+' · ')+whereIs(p)}),p&&bar(p),el('a',{className:'go',href:x.href,textContent:p?'Continuar lendo':'Abrir ficha'}))),
    ...picks.slice(0,5).map((m,i)=>el('a',{className:'pn p'+(i+1),href:link('m',m.id)},picture(coverOf(m.id,m.cover,true)),el('b',{textContent:nameOf(m),lang:nameLang(m)}))))
}
async function indexPage(signal,_,q){
  const s=await searchPage('#/indice',q),order=s.f.order||'popular'
  const head=(t,cls,key)=>{const th=el('th',{className:cls,scope:'col'},key?el('button',{textContent:t,onclick:()=>s.go({order:key})}):t);if(key===order)th.setAttribute('aria-sort',key==='az'?'ascending':'descending');return th}
  const side=el('aside'),romaji=prefs.names==='en'||prefs.names==='ja'
  let timer,at=-1
  const links=s.rows.map((m,i)=>el('a',{href:link('m',m.id),textContent:nameOf(m),lang:nameLang(m),onfocus:()=>pick(i)}))
  const trs=s.rows.map((m,i)=>el('tr',{onmouseenter:()=>pick(i),onclick:e=>{if(!e.target.closest('a'))links[i].click()}},el('td',{},links[i]),
    el('td',{className:'opt',textContent:romaji?m.title:m.title_ja}),el('td',{className:'opt',textContent:m.type}),el('td',{className:'opt',textContent:m.genres.split('|').slice(0,2).join(' · ')}),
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
    if(e.ctrlKey||e.altKey||e.metaKey||e.target.closest('select'))return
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
// O mesmo capítulo em outro idioma tem outro id, mas o mesmo número.
const canonOf=c=>c?.n?'n:'+(isNaN(c.n)?c.n:+c.n):null
const out=(href,...kids)=>el('a',{href,target:'_blank',rel:'noopener noreferrer'},...kids)
const chaptersOf=(source,ref,lang,signal)=>api('/api/chapters',{source,ref,lang,...(prefs.fill!==false?{fill:1}:{})},signal)
const fillBox=redraw=>{const c=el('input',{type:'checkbox',checked:prefs.fill!==false,onchange:()=>{prefs.fill=c.checked;savePrefs();redraw()}});return el('label',{className:'tick'},c,'Completar com inglês')}
async function manga(signal,[id]){
  const m=await api('/api/manga',{id},signal)
  const online=el('div',{},el('p',{textContent:'Procurando capítulos…'}))
  show(signal,el('div',{className:'detail'},
    el('div',{},m.cover?picture(coverOf(m.id,m.cover,true)):null),
    el('div',{},el('h1',{textContent:nameOf(m),lang:nameLang(m)}),el('p',{className:'dim',textContent:otherNames(m)}),
      el('p',{textContent:[m.type,STATUS[m.status]||m.status,m.year,m.score&&'★ '+m.score,m.authors.replaceAll('|',' · ')].filter(Boolean).join(' · ')}),
      el('p',{textContent:m.genres.split('|').join(' · ')}),el('p',{textContent:m.synopsis}),
      el('div',{className:'row'},select(LISTS,m.list,'Estante',async v=>{try{await post('/api/list',{id:m.id,list:v});flash('Estante atualizada')}catch(e){flash(e.message)}})),
      online)))
  let ed,lang,seq=0
  const empty=new Set() // idiomas que a fonte anuncia, mas sem nenhum capítulo legível
  // O seletor fica na tela durante a busca e nos erros: dá para trocar sem esperar.
  const picker=()=>{
    const langs=ed?.langs.filter(l=>l===lang||!empty.has(l))||[]
    return langs.length>1||langs[0]&&langs[0]!==lang?select({...(langs.includes(lang)?{}:{'':'Idioma'}),...Object.fromEntries(langs.map(l=>[l,langName(l)]))},lang||'','Idioma',l=>{if(!l)return;lang=prefs.lang=l;savePrefs();load()}):null
  }
  const retry=()=>el('button',{textContent:'Tentar de novo',onclick:load})
  async function load(){
    const mine=++seq,stale=()=>signal.aborted||mine!==seq
    online.replaceChildren(el('div',{className:'row'},picker(),el('p',{textContent:'Procurando capítulos…'})))
    try{
      sources??=await api('/api/sources',null,signal)
      const source=Object.keys(sources)[0],found=ed||await api('/api/editions',{id,source},signal)
      if(stale())return
      const stores=found.official||[],shops=stores.length?[el('p',{},'Onde comprar ou ler com licença: ',...stores.flatMap((o,i)=>[i?' · ':'',out(o.url,o.name)]))]:[]
      // Sem português nem inglês, as edições oficiais vêm antes da lista.
      const officialBox=()=>el('section',{className:'where'},el('strong',{textContent:stores.length?'Onde ler com licença':'Sem capítulos em português ou inglês'}),
        el('p',{textContent:`${sources[source]} não tem capítulos deste título em português nem em inglês.`}),
        stores.length?el('div',{className:'row'},...stores.map(o=>{const a=out(o.url,o.name);a.className='go';return a})):null)
      if(!found.langs.length)return online.replaceChildren(officialBox(),el('p',{textContent:'Se tiver os arquivos, use Meus arquivos.'}),retry())
      ed=found
      // Sem escolha do usuário, abre direto no primeiro idioma que tem o que ler.
      let all
      const order=lang?[lang]:[...new Set([m.progress?.lang,prefs.lang,'pt-br','en',...ed.langs])].filter(l=>ed.langs.includes(l))
      let shown=order[0]
      for(const l of order){
        const got=await chaptersOf(source,ed.ref,l,signal)
        if(stale())return
        const some=got.some(c=>!c.url&&c.lang===l)
        if(!some)empty.add(l)
        if(some||!all){all=got;shown=l}
        if(some)break
      }
      lang=shown
      const list=all.filter(c=>!c.url),p=m.progress,isDone=c=>done.has(c.id)||done.has(canonOf(c)),done=new Set(m.read.done)
      const resume=p&&(list.find(c=>c.id===p.chapter)||p.canon&&list.find(c=>canonOf(c)===p.canon))
      const none=['pt-br','en'].every(l=>!ed.langs.includes(l)||empty.has(l))
      online.replaceChildren(...(none?[officialBox()]:[]),el('div',{className:'row'},picker(),lang!=='en'&&ed.langs.includes('en')?fillBox(load):null,
        list.length?el('a',{className:'go',href:link('ler',source,id,lang,(resume||list[0]).id),textContent:resume?`Continuar ${chapterLabel(resume)}, p. ${p.page+1}`:'Começar a ler'}):null),
        ...(p||done.size?[whereBox(p,list,resume,m.read,isDone)]:[]),
        el('ul',{className:'chapters'},...all.map(c=>el('li',{},c.url?out(c.url,el('span',{textContent:chapterLabel(c)}),el('small',{textContent:`Oficial, abre em ${c.by}`})):el('a',{href:link('ler',source,id,lang,c.id),className:c===resume?'now':isDone(c)?'done':''},el('span',{textContent:chapterLabel(c)}),el('small',{textContent:`${isDone(c)?'Lido · ':''}${c.lang!==lang?langName(c.lang)+' · ':''}${c.by||'Sem grupo'} · ${c.pages} p.`}))))),
        list.length?el('p',{textContent:`Capítulos de ${sources[source]}, com crédito aos grupos citados.`}):el('p',{textContent:'Nenhum capítulo legível neste idioma.'}),...(none?[]:shops))
    }catch(e){if(!stale())online.replaceChildren(el('div',{className:'row'},picker(),retry()),el('p',{textContent:e.message}))}
  }
  await load()
}

function whereBox(p,list,resume,read,isDone){
  const n=list.indexOf(resume)+1,left=list.length-n,finished=list.filter(isDone).length
  const now=resume?{...p,n,total:list.length}:p
  return el('section',{className:'where'},el('strong',{textContent:resume?`Você está no ${n}º de ${list.length} capítulos desta fonte`:p?`Última leitura: ${p.label}, em outra edição`:'Seu progresso'}),
    el('p',{textContent:[p&&`p. ${p.page+1} de ${p.pages}`,resume&&(left?`${left} depois deste`:'é o mais recente'),`${finished} ${finished===1?'terminado':'terminados'}`].filter(Boolean).join(' · ')}),
    now?bar(now):null,
    el('div',{className:'cells',ariaHidden:'true'},...list.map(c=>el('i',{title:chapterLabel(c),className:c===resume?'here':isDone(c)?'done':read.seen[c.id]||read.seen[canonOf(c)]?'half':''}))),
    el('small',{className:'dim',textContent:'Vermelho: onde você está. Cheio: terminado. Metade: começado.'}))
}

// ---------- estante e histórico ----------
async function shelf(signal){
  const rows=await api('/api/shelf',null,signal)
  show(signal,el('h1',{textContent:'Minha estante'}),!rows.length&&el('p',{textContent:'Vazia. Abra um título e escolha uma lista.'}),
    ...Object.entries(LISTS).flatMap(([k,name])=>{const list=rows.filter(r=>r.list===k)
      return list.length?[el('h2',{textContent:`${name} (${list.length})`}),el('div',{className:'grid'},...list.map(r=>card(link('m',r.id),nameOf(r)||'Fora do catálogo',r.pages?`${r.label} · ${whereIs(r)}`:r.type||'',coverOf(r.id,r.cover),r.pages&&r)))]:[]}))
}
async function history_(signal){
  const rows=await api('/api/history',null,signal)
  show(signal,el('h1',{textContent:'Histórico'}),!rows.length&&el('p',{textContent:'Nada lido ainda.'}),
    el('div',{className:'grid'},...rows.map(historyCard)))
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
let book=null,at=0,saveTimer,dirty=false,watcher
async function readOnline(signal,[source,id,lang,chapter]){
  start({title:'Carregando…',back:link('m',id)})
  sources??=await api('/api/sources',null,signal)
  if(!sources[source])return signal.aborted||location.replace(link('m',id)) // leitura salva de uma fonte que não existe aqui
  const ed=await api('/api/editions',{id,source},signal)
  const [m,list,info]=await Promise.all([api('/api/manga',{id},signal),chaptersOf(source,ed.ref,lang,signal).then(l=>l.filter(c=>!c.url)),api('/api/pages',{source,chapter},signal)])
  if(signal.aborted)return
  const i=list.findIndex(c=>c.id===chapter),c=list[i]
  open({key:'mal:'+id,source,chapter,canon:canonOf(c),lang,label:c?chapterLabel(c):'Capítulo',title:nameOf(m)+` (${[c?.by,sources[source]].filter(Boolean).join(', ')})`,back:link('m',id),
    pages:Array.from({length:info.count},(_,n)=>({src:'/page?'+new URLSearchParams({source,chapter,n:n+1}),blocks:[]})),
    list:list.map(x=>[link('ler',source,id,lang,x.id),chapterLabel(x)]),index:i,n:i+1,total:list.length,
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
  $('prev').disabled=$('next').disabled=$('seek').disabled=true;chrome()
}
function open(b,p){
  if(small.matches&&!prefs.hint){prefs.hint=true;savePrefs();flash('Toque no meio da página para esconder ou mostrar os controles.')}
  $('seek').disabled=false;$('seek').max=b.pages.length
  book=b;$('title').textContent=b.title
  $('chapter').hidden=!b.list.length;$('chapter').replaceChildren(...b.list.map(([href,t])=>new Option(t,href)));$('chapter').selectedIndex=b.index
  $('show').hidden=!b.pages.some(x=>x.blocks.length)
  if(b.id&&$('show').hidden)flash('Este volume ainda não tem OCR.')
  at=p&&(p.chapter===b.chapter||p.canon&&p.canon===b.canon)?Math.min(p.page,b.pages.length-1):0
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
  const paper=$('paper'),target=els[at],img=target.querySelector('img')
  target.scrollIntoView();const top=paper.scrollTop
  // a página atual é a que cruza o meio da tela
  watcher=new IntersectionObserver(es=>{const e=es.find(e=>e.isIntersecting);if(e){at=els.indexOf(e.target);moved()}},{root:$('paper'),rootMargin:'-50% 0px -50% 0px'})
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
  for(const p of book.pages.slice(at+pages.length,at+pages.length+4))new Image().src=p.src
  moved();textMode()
}
function textMode(){$('show').setAttribute('aria-pressed',!!prefs.show);$('paper').classList.toggle('show',!!prefs.show)}
function moved(){
  const last=Math.min(at+count(),book.pages.length)
  $('pos').textContent=`${at+1}${last>at+1?'–'+last:''} / ${book.pages.length}`
  $('seek').value=at+1;$('seek').dir=mode()==='scroll'?'ltr':'rtl'
  $('prev').disabled=!at&&book.index<=0
  $('next').disabled=last>=book.pages.length&&!(book.index>=0&&book.index+1<book.list.length)
  dirty=true;clearTimeout(saveTimer);saveTimer=setTimeout(saveProgress,700)
}
function saveProgress(keepalive=false){
  clearTimeout(saveTimer);if(!book||!dirty)return
  dirty=false;const {key,source,chapter,canon,label,lang,pages,n,total}=book
  post('/api/progress',{key,source,chapter,canon,label,lang,n,total,first:at,page:Math.min(at+count(),pages.length)-1,pages:pages.length},keepalive).catch(e=>{if(!keepalive)flash('Progresso não salvo: '+e.message)})
}
function leave(){saveProgress();watcher?.disconnect();closePop();book=null}

function render(p,lazy=false){
  const page=el('div',{className:'page'}),img=el('img',{alt:'',loading:lazy?'lazy':'eager'})
  const fit=()=>{ // cabe na altura e na parte que lhe cabe da largura
    if(!book)return
    if(mode()==='scroll'){page.style.cssText=p.w?`aspect-ratio:${p.w}/${p.h};container-type:size;min-height:0`:img.naturalWidth?'min-height:0':'';return}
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
function jump(i){at=i;if(mode()==='scroll')$('paper').children[at].scrollIntoView();else draw()}
function turn(d){
  if(!book)return
  const n=d>0?at+count():pairStart(at-1)
  if(d>0?n<book.pages.length:at>0){
    jump(n)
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
$('mode').onchange=()=>{if(book)setMode($('mode').value);$('mode').blur()}
$('chapter').onchange=()=>{location.hash=$('chapter').value;$('chapter').blur()}
$('shift').onclick=()=>{(prefs.shift??={})[book.key]=!prefs.shift[book.key];savePrefs();draw()}
// luz: a interface e a página mudam juntas; "auto" segue o aparelho
const LIGHTS={claro:'claro',papel:'papel (descansa a vista)',noite:'noite',auto:'igual ao aparelho'},dark=matchMedia('(prefers-color-scheme:dark)'),small=matchMedia('(max-width:760px)')
function light(){
  const v=prefs.light||'claro',glow=prefs.glow||100
  document.documentElement.dataset.luz=v==='auto'?dark.matches?'noite':'claro':v
  document.documentElement.style.setProperty('--glow',glow/100);$('glow').value=glow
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
  if(mode()!=='scroll'&&x<.35)turn(1);else if(mode()!=='scroll'&&x>.65)turn(-1)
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
$('more').onclick=()=>$('more').setAttribute('aria-expanded',$('nav').classList.toggle('open'))
document.querySelectorAll('.pc').forEach(a=>a.hidden=!['127.0.0.1','localhost'].includes(location.hostname))
document.addEventListener('keydown',e=>{
  if(!book||e.ctrlKey||e.altKey||e.metaKey||e.target.closest('select,input'))return
  if(e.key==='ArrowLeft')turn(1);else if(e.key==='ArrowRight')turn(-1)
  else if(e.key==='Escape'){if($('pop').hidden)$('back').click();else closePop()}
  else if(e.key==='t')toggleText();else if(e.key==='d')setMode(mode()==='double'?'single':'double')
})
addEventListener('resize',refit)
addEventListener('pagehide',()=>saveProgress(true))
$('names').value=prefs.names||'romaji'
$('names').onchange=e=>{prefs.names=e.target.value;savePrefs();route()}
addEventListener('hashchange',route)
route()
