'use strict' // sem isto, as funções daqui vazam e colidem com as de app.js
// Só no site: estante, progresso e meta ficam no navegador, com as regras de store.rs, e sincronizam com a conta.
// O login grava o cookie leitor_web com o número da conta; no app do PC ele não existe e este arquivo não faz nada.
const signedIn=()=>/(?:^|; )leitor_web=(\d+)/.exec(document.cookie)?.[1],account=signedIn()
if(account){
  const KEY='leitor_dados:'+account,day=(d=new Date())=>d.toLocaleDateString('en-CA'),now=()=>Date.now()/1000
  const read=()=>({list:{},gone:{},prog:{},seen:{},done:{},news:{},known:{},refs:{},checked:0,goal:0,goalAt:0,off:{},wiped:{},sync:{rev:0,rows:{}},...JSON.parse(localStorage.getItem(KEY)||'{}')})
  const save=d=>{try{localStorage.setItem(KEY,JSON.stringify(d))}catch{throw Error('O navegador está sem espaço para guardar seu progresso.')}}
  // O histórico de antes das contas vai para a primeira conta que entrar neste navegador; a cópia fica guardada.
  const old=localStorage.getItem('leitor_dados')
  if(old&&!localStorage.getItem(KEY)){localStorage.setItem(KEY,old);localStorage.setItem('leitor_dados_antigo',old);localStorage.removeItem('leitor_dados')}
  // as sugestões guardadas são de quem usou este navegador por último
  if(localStorage.getItem('leitor_conta')!==account)try{localStorage.removeItem('leitor_lancamentos');localStorage.setItem('leitor_conta',account)}catch{}
  const malId=k=>k.startsWith('mal:')?+k.slice(4):null
  async function titles(rows,id,signal){
    const ids=[...new Set(rows.map(id).filter(Boolean))].slice(0,500)
    const info=new Map((ids.length?await call('/api/catalog?ids='+ids,{signal}):[]).map(m=>[m.id,m]))
    return rows.map(r=>{const m=info.get(id(r));return m?{...r,title:m.title,title_en:m.title_en,title_ja:m.title_ja,cover:m.cover,type:m.type,genres:m.genres}:r})
  }
  const history=d=>Object.values(d.prog).sort((a,b)=>b.updated-a.updated).slice(0,200)
  const perDay=(d,since='')=>{const n={};for(const t of Object.values(d.seen))for(const c of Object.values(t))for(const x of Object.values(c))if(x>=since)n[x]=(n[x]||0)+1;return n}
  const before=s=>{const d=new Date(s+'T12:00');d.setDate(d.getDate()-1);return day(d)}
  function today(){
    const d=read(),n=perDay(d),t=day();let streak=0
    if(d.goal)for(let x=n[t]>=d.goal?t:before(t);n[x]>=d.goal;x=before(x))streak++
    return {goal:d.goal,pages:n[t]||0,streak}
  }
  // Como news.rs: a primeira verificação só memoriza; depois, capítulo fora da lista é novidade.
  let checking,checkError=null
  function checkNews(){return checking??=(async()=>{
    checkError=null
    for(const [id,l] of Object.entries(read().list))if(l.list==='lendo')try{
      const key='mal:'+id,r=await call('/api/chapters-all?'+new URLSearchParams({id,lang:read().prog[key]?.lang||'',fill:0})),list=r.chapters.filter(c=>!c.url),d=read()
      if(!list.length||!d.list[id])continue
      const old=d.known[key]?.[r.lang],have=new Set(old)
      if(old)for(const c of list)if(!have.has(c.canon))(d.news[key]??=[]).push({chapter:c.id,canon:c.canon,label:c.n?'Cap. '+c.n:'Único',lang:c.lang,source:c.source,found:now()})
      ;(d.known[key]??={})[r.lang]=[...new Set([...have,...list.map(c=>c.canon)])];d.refs[id]=[r.sources[0].ref,now()];save(d)
    }catch(e){checkError=e.message}
    const d=read();d.checked=now();save(d)
  })().finally(()=>checking=null)}
  // espera a tela abrir antes de usar a rede
  setTimeout(function again(){if(now()-read().checked>6*3600)checkNews();setTimeout(again,1800e3)},4000)

  // ---------- sincronização ----------
  // Uma linha por mangá: p = onde parou, l = lista, d = capítulos lidos, s = páginas lidas ("0-19@dia"). "meta" guarda a meta.
  const sorted=o=>Object.fromEntries(Object.entries(o).sort(([a],[b])=>a<b?-1:a>b?1:0))
  const ranges=pages=>{const out=[];for(const [n,x] of Object.entries(pages).map(([n,x])=>[+n,x]).sort((a,b)=>a[0]-b[0])){const last=out.at(-1);if(last&&last[1]===n-1&&last[2]===x)last[1]=n;else out.push([n,n,x])}return out.map(([a,b,x])=>`${a}-${b}@${x}`).join()}
  const spread=text=>{const o={};for(const part of text.split(',')){const m=/^(\d+)-(\d+)@(.*)$/.exec(part);if(m)for(let i=+m[1];i<=+m[2]&&i<5000;i++)o[i]=m[3]}return o}
  const full=o=>o&&Object.keys(o).length
  // Avisos já vistos (1) ou apagados (2), na conta: dia*10+estado. Guarda 120 dias, no máximo 2000.
  const today10=()=>Math.floor(Date.now()/864e5)*10,trim=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v>today10()-1200).sort((a,b)=>b[1]-a[1]).slice(0,2000))
  const marks=(d,state)=>Object.keys(d.off).filter(i=>d.off[i]%10>=state)
  function mark(d,ids,state){let n=0;for(const i of ids)if(!(d.off[i]%10>=state)){d.off[i]=today10()+state;n++}if(n)d.off=trim(d.off);return n}
  function pack(d,key){
    if(key==='meta')return d.goalAt?{g:d.goal,t:d.goalAt}:null
    if(key==='avisos')return full(d.off)?{a:sorted(d.off)}:null
    const id=malId(key),l=id&&(d.list[id]?{v:d.list[id].list,a:d.list[id].added,t:d.list[id].t||d.list[id].added}:d.gone[id]?{v:'',t:d.gone[id]}:null),o={}
    if(d.prog[key])o.p=sorted(JSON.parse(JSON.stringify(d.prog[key])))
    if(l)o.l=l
    if(full(d.done[key]))o.d=sorted(d.done[key])
    if(full(d.seen[key]))o.s=sorted(Object.fromEntries(Object.entries(d.seen[key]).map(([c,p])=>[c,ranges(p)])))
    if(d.wiped[key])o.z=d.wiped[key]
    return full(o)?o:null
  }
  function unpack(d,key,o){
    if(key==='meta'){d.goal=o.g;d.goalAt=o.t;return}
    if(key==='avisos'){d.off=o.a||{};return}
    const id=malId(key),set=(box,v)=>{if(v)box[key]=v;else delete box[key]}
    set(d.wiped,o.z);set(d.prog,o.p);set(d.done,o.d);set(d.seen,o.s&&Object.fromEntries(Object.entries(o.s).map(([c,t])=>[c,spread(t)])))
    if(id){delete d.list[id];delete d.gone[id];if(o.l?.v)d.list[id]={list:o.l.v,added:o.l.a,t:o.l.t};else if(o.l)d.gone[id]=o.l.t}
  }
  // Os dois aparelhos mudaram o mesmo mangá: vale a leitura mais recente, e o que foi lido em cada um se soma.
  function join(a,b,key){
    if(key==='meta')return a.t>=b.t?a:b
    if(key==='avisos'){const o={...a.a};for(const [i,v] of Object.entries(b.a||{}))o[i]=i in o?Math.max(o[i]-o[i]%10,v-v%10)+Math.max(o[i]%10,v%10):v;return {a:sorted(trim(o))}}
    // histórico apagado em um aparelho não volta pelo outro: só fica o que foi lido depois
    const z=Math.max(a.z||0,b.z||0),since=z&&day(new Date(z*1000)),keep=(o,f)=>o&&Object.fromEntries(Object.entries(o).filter(([,v])=>f(v)))
    if(z)[a,b]=[a,b].map(x=>x.z===z?x:!(x.p?.updated>z)?{l:x.l}:{...x,d:keep(x.d,v=>v>=since),s:keep(x.s&&Object.fromEntries(Object.entries(x.s).map(([c,t])=>[c,ranges(keep(spread(t),v=>v>=since))])),Boolean)})
    const newer=(x,y,t)=>!x?y:!y?x:(x[t]||0)>=(y[t]||0)?x:y,both=(x={},y={},f)=>{const o={...x};for(const [k,v] of Object.entries(y))o[k]=k in o?f(o[k],v):v;return full(o)?o:undefined}
    const early=(x,y)=>x&&y?(x<y?x:y):x||y
    return JSON.parse(JSON.stringify({z:z||undefined,p:newer(a.p,b.p,'updated'),l:newer(a.l,b.l,'t'),d:both(a.d,b.d,early),s:both(a.s,b.s,(x,y)=>ranges(both(spread(x),spread(y),early)))}))
  }
  const print=o=>{const t=JSON.stringify(o);let h=5381;for(let i=0;i<t.length;i++)h=(h*33^t.charCodeAt(i))>>>0;return t.length+'.'+h}
  const alone=(key,o)=>{const d={prog:{},done:{},seen:{},list:{},gone:{},off:{},wiped:{}};unpack(d,key,o);return print(pack(d,key))}
  // a mesma regra do servidor: uma chave que ele recusa travaria o envio de todas as outras
  const VALID=/^(meta|avisos|mal:\d{1,9}|ext:[a-z]{1,20}:[^\0\p{Cs}]{1,200})$/u
  // leitura com chave recusada nunca sobe: antes de apagar os dados daqui, é preciso avisar
  const stuck=d=>[d.prog,d.done,d.seen].some(o=>Object.keys(o).some(k=>!VALID.test(k)))
  const pending=d=>[...new Set(['meta','avisos',...Object.keys(d.prog),...Object.keys(d.done),...Object.keys(d.seen),...Object.keys(d.wiped),...[...Object.keys(d.list),...Object.keys(d.gone)].map(i=>'mal:'+i)])].filter(k=>VALID.test(k)).flatMap(key=>{const o=pack(d,key);if(!o)return [];const h=print(o);return d.sync.rows[key]?.[1]===h?[]:[{key,o,h}]})
  { // o que este navegador já tinha visto ou apagado antes de ir para a conta
    const d=read(),had=k=>{try{return JSON.parse(localStorage.getItem(k))||[]}catch{return []}}
    if(mark(d,had('leitor_apagados'),2)+mark(d,had('leitor_avisos'),1))save(d)
    for(const k of ['leitor_apagados','leitor_avisos'])localStorage.removeItem(k)
  }
  const used=new Map()
  let running,again=false,lastSync=0,timer,due=0
  function sync(keepalive=false){
    clearTimeout(timer);timer=0
    if(running){again=true;return running}
    return running=(async()=>{
      let changed=false
      for(let turn=0;turn<60;turn++){
        again=false
        // acima de 150 mil letras o servidor recusa: fica aqui, sem ocupar o lugar das outras
        const d=read(),all=pending(d),rows=[];let size=0
        for(const r of all){const n=JSON.stringify(r.o).length*3;if(n>45e4)continue;if(rows.length&&(rows.length>=150||size+n>(keepalive?50e3:1.5e6)))break;size+=n;rows.push(r)}
        const uso=[...used].map(([k,v])=>[...k.split(' '),...v]);used.clear()
        let r;try{r=await call('/api/sync',{method:'POST',keepalive:keepalive&&size<50e3,headers:{'Content-Type':'application/json'},body:JSON.stringify({conta:+account,since:d.sync.rev,rows:rows.map(r=>[r.key,d.sync.rows[r.key]?.[0]||0,r.o]),uso})})}
        catch(e){for(const [s,v,b,n] of uso)count(s+' '+v,b,n);throw e}
        if(signedIn()!==account)throw Error('A conta mudou em outra aba.') // gravar agora recriaria os dados que a saída apagou
        const n=read(),ok=new Set(r.ok)
        for(const x of rows)if(ok.has(x.key))n.sync.rows[x.key]=[r.rev,x.h]
        for(const [key,rev,doc] of r.rows){
          const mine=pack(n,key),clean=!mine||n.sync.rows[key]?.[1]===print(mine)
          unpack(n,key,clean?doc:join(mine,doc,key));n.sync.rows[key]=[rev,alone(key,doc)];changed=true
        }
        n.sync.rev=r.rev;save(n);lastSync=Date.now();window.newMessages?.(r.novas||0)
        if(!again&&all.length===rows.length&&rows.every(x=>ok.has(x.key))&&!pending(n).length)break
        if(!again&&!ok.size&&!r.rows.length)break // a conta chegou ao limite: não insiste
      }
      return changed
    })().finally(()=>running=null)
  }
  const soon=(ms=3000)=>{if(timer&&due<=Date.now()+ms)return;clearTimeout(timer);due=Date.now()+ms;timer=setTimeout(()=>sync().catch(()=>{}),ms)}
  function count(k,bytes,n){const v=used.get(k)||[0,0];used.set(k,[v[0]+bytes,v[1]+n])}
  // Consumo por fonte: tamanho do que veio da rede; o que saiu do cache não conta.
  // O Safari esconde o tamanho das imagens de outro endereço (devolve tudo zero): ali vale a média medida por página.
  // shortcut: média fixa, e página reaberta no mesmo dia depois de fechar o app conta de novo; trocar se o Safari passar a informar o tamanho
  const guessed=new Set()
  function weigh(e,eco,source){
    if(e.responseStatus>=400||e.encodedBodySize>e.transferSize)return 0 // falhou, ou veio do cache (inteira ou só confirmada)
    if(e.transferSize)return e.transferSize
    if(!/^Apple/.test(navigator.vendor)||guessed.has(e.name))return 0
    guessed.add(e.name);return eco?220e3:source==='mangadex'?700e3:265e3
  }
  try{new PerformanceObserver(l=>{for(const e of l.getEntries()){
    const u=new URL(e.name),own=u.origin===location.origin,q=u.searchParams
    if(own?u.pathname!=='/page':!q.has('c'))continue
    const source=(q.get(own?'source':'src')||(own?'':'mangadex')).toLowerCase(),bytes=weigh(e,q.get('eco')==='1',source)
    if(bytes)count(source+(own?' vercel':' cloudflare'),bytes,1)
  }}).observe({type:'resource',buffered:true})}catch{}
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='hidden')setTimeout(()=>{if(pending(read()).length)sync(true).catch(()=>{})})
    else if(Date.now()-lastSync>5*60e3)refresh()
  })
  // Traz o que foi lido em outro aparelho e redesenha só as telas de lista.
  const refresh=()=>sync().then(changed=>{if(changed&&['','#/','#/estante','#/historico'].includes(location.hash))route();if(changed)window.badge?.()}).catch(()=>{})
  addEventListener('load',()=>setTimeout(refresh,300))
  // navegando pelo site, confere no máximo uma vez por minuto se há leitura ou mensagem nova
  addEventListener('hashchange',()=>{if(Date.now()-lastSync>60e3)refresh()})
  addEventListener('online',refresh)

  window.WEB={
    sync,strayed:()=>signedIn()!==account,unsent:()=>{const d=read();return stuck(d)||pending(d).length>0},lists:()=>read().list,mine:()=>new Set(Object.keys(read().prog)),
    // o modo de leitura fica guardado por mangá e contaria a quem usar o navegador depois o que foi lido
    forget(){for(const k of [KEY,'leitor_lancamentos','leitor_dados_antigo'])localStorage.removeItem(k);const p=JSON.parse(localStorage.getItem('leitor')||'{}');delete p.modes;delete p.shift;localStorage.setItem('leitor',JSON.stringify(p))},
    marks:state=>marks(read(),state),mark(ids,state){const d=read();if(mark(d,ids,state)){save(d);soon()}},
    'GET /api/manga':async({id},signal)=>{
      const m=await call('/api/manga?id='+encodeURIComponent(id),{signal}),d=read(),k='mal:'+m.id
      return {...m,list:d.list[m.id]?.list||'',progress:d.prog[k]||null,read:{seen:Object.fromEntries(Object.entries(d.seen[k]||{}).map(([c,p])=>[c,Object.keys(p).length])),done:Object.keys(d.done[k]||{})}}
    },
    'GET /api/progress':async({key})=>read().prog[key]||null,
    'GET /api/history':async(_,signal)=>titles(history(read()),r=>malId(r.key),signal),
    // apaga leitura, capítulos e páginas lidas; a estante fica
    'POST /api/history':async({key})=>{
      const d=read(),t=now()
      for(const k of key?[key]:new Set([...Object.keys(d.prog),...Object.keys(d.done),...Object.keys(d.seen)])){delete d.prog[k];delete d.done[k];delete d.seen[k];d.wiped[k]=t}
      save(d);if(!key)localStorage.removeItem('leitor_dados_antigo')
      try{await sync()}catch{soon();return {offline:true}}
    },
    'GET /api/shelf':async(_,signal)=>{
      const d=read()
      return titles(Object.entries(d.list).sort((a,b)=>b[1].added-a[1].added).map(([id,l])=>{const p=d.prog['mal:'+id]||{};return {id:+id,list:l.list,label:p.label,page:p.page,pages:p.pages,n:p.n,total:p.total}}),r=>r.id,signal)
    },
    'GET /api/today':async()=>today(),
    'GET /api/news':async(_,signal)=>{
      const d=read(),rows=Object.entries(d.news).flatMap(([key,l])=>l.filter(n=>!(d.off[key+' '+n.canon]%10>=2)&&!d.seen[key]?.[n.canon]&&!(n.canon in (d.done[key]||{}))).map(n=>({key,...n}))).sort((a,b)=>b.found-a.found).slice(0,60)
      return {running:!!checking,error:checkError,rows:await titles(rows,r=>malId(r.key),signal)}
    },
    'POST /api/news':async({clear,drop,chapter})=>{const d=read(),out=drop?(d.news[drop]||[]).filter(n=>n.chapter===chapter).map(n=>drop+' '+n.canon):clear?Object.entries(d.news).flatMap(([k,l])=>l.map(n=>k+' '+n.canon)):[];if(drop||clear){mark(d,out,2);if(drop)d.news[drop]=(d.news[drop]||[]).filter(n=>n.chapter!==chapter);else d.news={};save(d);soon()}else checkNews()},
    'GET /api/releases':async(_,signal)=>{
      const d=read(),past=history(d),known=[...Object.keys(d.list),...past.map(p=>malId(p.key)).filter(Boolean)]
      const ids=[...new Set([...past.map(p=>malId(p.key)).filter(Boolean).map(String),...Object.keys(d.list).filter(i=>d.list[i].list!=='quero')])].filter(i=>d.list[i]?.list!=='largado').slice(0,40)
      const refs=new Set(past.filter(p=>p.key.startsWith('ext:mangadex:')).map(p=>p.key.slice(13)).slice(0,20));let error
      for(const id of ids){
        const hit=read().refs[id];let ref=hit?.[0]
        if(!hit||!ref&&now()-hit[1]>7*86400)try{ref=(await call('/api/ref?id='+id,{signal})).ref;const n=read();n.refs[id]=[ref,now()];save(n)}catch(e){if(signal?.aborted)throw e;error=e}
        if(ref)refs.add(ref)
      }
      if(!refs.size&&error)throw error
      return {...await call('/api/releases?refs='+[...refs],{signal}),known}
    },
    'GET /api/wrapped':async({period},signal)=>{
      const d=read(),t=day(),since={mes:t.slice(0,8)+'01',ano:t.slice(0,4)+'-01-01',tudo:'0'}[period],days=perDay(d,since),names=Object.keys(days).sort()
      let opened=0,finished=0,run=0,streak=0,last='';const keys=[],bars={},genres={}
      for(const [key,t] of Object.entries(d.seen)){let pages=0;for(const c of Object.values(t)){const n=Object.values(c).filter(x=>x>=since).length;pages+=n;if(n)opened++}if(pages)keys.push({key,pages,title:d.prog[key]?.title})}
      for(const t of Object.values(d.done))finished+=Object.values(t).filter(x=>x>=since).length
      for(const x of names){run=before(x)===last?run+1:1;streak=Math.max(streak,run);last=x;const b=period==='mes'?x:x.slice(0,7);bars[b]=(bars[b]||0)+days[x]}
      const top=await titles(keys.sort((a,b)=>b.pages-a.pages),r=>malId(r.key),signal)
      for(const r of top)for(const g of (r.genres||'').split('|').filter(Boolean))genres[g]=(genres[g]||0)+r.pages
      return {pages:Object.values(days).reduce((a,b)=>a+b,0),days:names.length,streak,titles:keys.length,opened,finished,genres:Object.entries(genres).sort((a,b)=>b[1]-a[1]).slice(0,5),top:top.slice(0,5),bars:Object.entries(bars)}
    },
    'POST /api/goal':async({pages})=>{if(!(pages>=0&&pages<=2000))throw Error('Meta entre 0 e 2000 páginas');const d=read();d.goal=Math.floor(pages);d.goalAt=now();save(d);soon();return today()},
    'POST /api/list':async({id,list})=>{const d=read();if(list){d.list[id]={list,added:d.list[id]?.added||now(),t:now()};delete d.gone[id]}else if(d.list[id]){delete d.list[id];d.gone[id]=now()}save(d);soon()},
    'POST /api/match':({picks})=>{const d=read();return call('/api/match',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({picks,known:[...Object.keys(d.list),...Object.keys(d.prog).map(malId)].filter(Boolean)})})},
    'POST /api/progress':async({first,...p})=>{
      const d=read(),mark=p.canon||p.chapter,t=day(),seen=(d.seen[p.key]??={}),done=(d.done[p.key]??={})
      d.prog[p.key]={...p,title:p.title?.replace(/ \([^()]*\)$/,''),updated:now()}
      for(let i=first;i<=p.page;i++)(seen[mark]??={})[i]??=t
      const end=p.page===p.pages-1&&!done[mark]
      if(p.page===p.pages-1)done[mark]||=t
      save(d);soon(end?3000:4*60e3)
    },
    // dia vazio: lido fora daqui, não conta na meta nem no Wrapped
    'POST /api/read':async({key,marks,...p})=>{
      const d=read(),done=(d.done[key]??={})
      for(const c in done)if(!done[c])delete done[c]
      for(const c of marks)done[c]??=''
      if(marks.length){const pages=Math.max(1,p.pages);d.prog[key]={...p,key,canon:marks.at(-1),page:pages-1,pages,updated:now()}}
      else{const x=d.prog[key];if(x&&!d.seen[key]?.[x.canon]&&!d.seen[key]?.[x.chapter])delete d.prog[key]}
      save(d);soon()
    }
  }
  for(const p of ['library','words','ocr','backup','covers','celular'])WEB['GET /api/'+p]=async()=>{throw Error('Esta parte existe só no app do computador.')}
  // perfil e Social só existem no site
  document.head.append(Object.assign(document.createElement('link'),{rel:'stylesheet',href:'/social.css'}))
  // só depois de app.js, de quem social.js depende; antes, com social.js em cache, ele rodava primeiro e os botões sumiam
  addEventListener('DOMContentLoaded',()=>document.head.append(Object.assign(document.createElement('script'),{src:'/social.js'})))
}
