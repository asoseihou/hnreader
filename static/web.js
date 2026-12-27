// Só no site: estante, progresso e meta ficam no navegador de cada pessoa, com as regras de store.rs.
// O login grava o cookie leitor_web; no app do PC ele não existe e este arquivo não faz nada.
const isWeb = /(?:^|; )leitor_web=1/.test(document.cookie) || localStorage.getItem('leitor_web') === '1' || !['127.0.0.1','localhost','tauri.localhost'].includes(location.hostname) || location.hostname.endsWith('vercel.app');
if(isWeb){
  const KEY='leitor_dados',day=(d=new Date())=>d.toLocaleDateString('en-CA'),now=()=>Date.now()/1000
  const read=()=>({list:{},prog:{},seen:{},done:{},news:{},known:{},refs:{},checked:0,goal:0,...JSON.parse(localStorage.getItem(KEY)||'{}')})
  const save=d=>{try{localStorage.setItem(KEY,JSON.stringify(d))}catch{throw Error('O navegador está sem espaço para guardar seu progresso.')}}
  if(!localStorage.getItem(KEY)){
    // leituras da primeira versão do site
    const d=read();for(const h of JSON.parse(localStorage.getItem('leitor_hist')||'[]'))d.prog[h.key]={...h,updated:h.time/1000}
    save(d);for(const k of ['leitor_hist','leitor_prog','leitor_shelf'])localStorage.removeItem(k)
  }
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
  window.WEB={
    'GET /api/manga':async({id},signal)=>{
      const m=await call('/api/manga?id='+encodeURIComponent(id),{signal}),d=read(),k='mal:'+m.id
      return {...m,list:d.list[m.id]?.list||'',progress:d.prog[k]||null,read:{seen:Object.fromEntries(Object.entries(d.seen[k]||{}).map(([c,p])=>[c,Object.keys(p).length])),done:Object.keys(d.done[k]||{})}}
    },
    'GET /api/progress':async({key})=>read().prog[key]||null,
    'GET /api/history':async(_,signal)=>titles(history(read()),r=>malId(r.key),signal),
    'GET /api/shelf':async(_,signal)=>{
      const d=read()
      return titles(Object.entries(d.list).sort((a,b)=>b[1].added-a[1].added).map(([id,l])=>{const p=d.prog['mal:'+id]||{};return {id:+id,list:l.list,label:p.label,page:p.page,pages:p.pages,n:p.n,total:p.total}}),r=>r.id,signal)
    },
    'GET /api/today':async()=>today(),
    'GET /api/news':async(_,signal)=>{
      const d=read(),rows=Object.entries(d.news).flatMap(([key,l])=>l.filter(n=>!d.seen[key]?.[n.canon]&&!(n.canon in (d.done[key]||{}))).map(n=>({key,...n}))).sort((a,b)=>b.found-a.found).slice(0,60)
      return {running:!!checking,error:checkError,rows:await titles(rows,r=>malId(r.key),signal)}
    },
    'POST /api/news':async({clear,drop,chapter})=>{if(drop){const d=read();d.news[drop]=(d.news[drop]||[]).filter(n=>n.chapter!==chapter);save(d)}else if(clear){const d=read();d.news={};save(d)}else checkNews()},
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
    'POST /api/goal':async({pages})=>{if(!(pages>=0&&pages<=2000))throw Error('Meta entre 0 e 2000 páginas');const d=read();d.goal=Math.floor(pages);save(d);return today()},
    'POST /api/list':async({id,list})=>{const d=read();if(list)d.list[id]={list,added:d.list[id]?.added||now()};else delete d.list[id];save(d)},
    'POST /api/match':({picks})=>{const d=read();return call('/api/match',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({picks,known:[...Object.keys(d.list),...Object.keys(d.prog).map(malId)].filter(Boolean)})})},
    'POST /api/progress':async({first,...p})=>{
      const d=read(),mark=p.canon||p.chapter,t=day(),seen=(d.seen[p.key]??={}),done=(d.done[p.key]??={})
      d.prog[p.key]={...p,title:p.title?.replace(/ \([^()]*\)$/,''),updated:now()}
      for(let i=first;i<=p.page;i++)(seen[mark]??={})[i]??=t
      if(p.page===p.pages-1)done[mark]||=t
      save(d)
    },
    // dia vazio: lido fora daqui, não conta na meta nem no Wrapped
    'POST /api/read':async({key,marks,...p})=>{
      const d=read(),done=(d.done[key]??={})
      for(const c in done)if(!done[c])delete done[c]
      for(const c of marks)done[c]??=''
      if(marks.length){const pages=Math.max(1,p.pages);d.prog[key]={...p,key,canon:marks.at(-1),page:pages-1,pages,updated:now()}}
      else{const x=d.prog[key];if(x&&!d.seen[key]?.[x.canon]&&!d.seen[key]?.[x.chapter])delete d.prog[key]}
      save(d)
    }
  }
  for(const p of ['library','words','ocr','backup','covers','celular'])WEB['GET /api/'+p]=async()=>{throw Error('Esta parte existe só no app do computador.')}
}
