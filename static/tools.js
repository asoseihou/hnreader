// Telas de Finder, Match e Wrapped. Usa os utilitários de app.js.
const hitCard=(m,sub)=>card(link('m',m.id),nameOf(m),sub,m.cover)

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
        el('img',{src:m.cover,alt:''}),el('strong',{textContent:nameOf(m),lang:nameLang(m)}),el('small',{textContent:m.genres.split('|').slice(0,3).join(' · ')}))
      return show(signal,el('h1',{textContent:'Qual você leria?'}),el('p',{textContent:`${i+1} de ${pairs.length}`}),
        el('div',{className:'pair'},option(a,b),option(b,a)),el('p',{},el('button',{textContent:'Pular este par',onclick:()=>step(i+1)})))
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
  const head=[el('h1',{textContent:'Wrapped'}),el('div',{className:'row'},select(PERIODS,period,'Período',v=>location.hash=link('wrapped',v)))]
  if(!w.pages)return show(signal,...head,el('p',{textContent:'Nada lido neste período.'}))
  const max=Math.max(...w.bars.map(b=>b[1])),stat=(v,t)=>el('div',{},el('strong',{textContent:n(v)}),t)
  const label=d=>new Date(d+(d.length===7?'-01':'')+'T12:00').toLocaleDateString('pt-BR',d.length===7?{month:'short',year:'2-digit'}:{day:'numeric',month:'short'})
  show(signal,...head,
    el('div',{className:'stats'},stat(w.pages,'páginas'),stat(w.titles,'títulos'),stat(w.opened,'capítulos abertos'),stat(w.finished,'capítulos terminados'),stat(w.days,'dias de leitura'),stat(w.streak,'dias seguidos no recorde')),
    el('h2',{textContent:period==='mes'?'Páginas por dia':'Páginas por mês'}),
    el('ul',{className:'bars'},...w.bars.map(([d,v])=>{const bar=el('span');bar.style.width=v/max*100+'%';return el('li',{},el('small',{textContent:label(d)}),el('div',{},bar),n(v))})),
    el('h2',{textContent:'Mais lidos'}),
    el('div',{className:'grid'},...w.top.map(m=>{const local=m.key.startsWith('local:'),id=m.key.slice(local?6:4);return card(link(local?'local':'m',id),nameOf(m)||id,n(m.pages)+' páginas',m.cover)})),
    w.genres.length&&el('h2',{textContent:'Gêneros'}),w.genres.length&&el('p',{textContent:w.genres.map(([g,v])=>`${g} (${n(v)} p.)`).join(' · ')}))
}
