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
    el('button',{textContent:'Verificar agora',onclick:async()=>{try{await post('/api/news',{});flash('Verificando. As novidades aparecem em Explorar.')}catch(e){flash(e.message)}}}))
}
