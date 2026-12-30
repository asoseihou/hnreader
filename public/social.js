'use strict' // sem isto, as funções daqui colidem com as de app.js
// Perfil e Social: pop-ups só do site, carregados por web.js depois de app.js. Usa el, api, call, card e coverOf de app.js.
// Ícones originais: [fundo, desenho, formas]; "B" é a cor do fundo
const IC={gato:['#d5281e','#fff','<path d="M4 4l4 4h8l4-4v11c0 4-4 6-8 6s-8-2-8-6z"/><circle cx="9" cy="13" r="1.4" fill="B"/><circle cx="15" cy="13" r="1.4" fill="B"/><path d="M11 16h2l-1 1.4z" fill="B"/>'],
onigiri:['#f3e8d0','#111','<path d="M12 3c2 0 8 11 8 14s-2 4-8 4-8-1-8-4S10 3 12 3z"/><path d="M9 15h6v6H9z" fill="B"/>'],
lua:['#111','#f3e8d0','<path d="M15 3a9 9 0 1 0 6 12A8 8 0 0 1 15 3z"/>'],
espada:['#fff','#d5281e','<path d="M21 3l-1 4L10 17l-3-3L17 4zM5 13l6 6-2 1-1-1-3 3-3-3 3-3-1-1z"/>'],
fantasma:['#d9d9d9','#111','<path d="M5 21V11a7 7 0 0 1 14 0v10l-3-2-2 2-2-2-2 2-2-2z"/><circle cx="9.5" cy="11" r="1.5" fill="B"/><circle cx="14.5" cy="11" r="1.5" fill="B"/>'],
peixe:['#111','#fff','<path d="M2 12c4-7 11-7 15-1l5-4v10l-5-4C13 19 6 19 2 12z"/><circle cx="7" cy="11" r="1.3" fill="B"/>'],
fuji:['#d5281e','#111','<path d="M9 6h6l7 14H2z"/><path d="M9 6h6l2.2 4.4L15 12l-2-2-2 3-2-2-1.7.4z" fill="#fff"/>'],
livro:['#f3e8d0','#d5281e','<path d="M3 5c4-1 7 0 9 2 2-2 5-3 9-2v14c-4-1-7 0-9 2-2-2-5-3-9-2z"/><path d="M11.500 8h1v11h-1z" fill="B"/>'],
daruma:['#fff','#d5281e','<circle cx="12" cy="12.500" r="9"/><ellipse cx="12" cy="11" rx="6" ry="5" fill="B"/><circle cx="9.500" cy="11" r="1.6" fill="#111"/><circle cx="14.500" cy="11" r="1.6" fill="#111"/>'],
flor:['#111','#e98b85','<circle cx="12" cy="7" r="4"/><circle cx="16.800" cy="10.500" r="4"/><circle cx="15" cy="16" r="4"/><circle cx="9" cy="16" r="4"/><circle cx="7.200" cy="10.500" r="4"/><circle cx="12" cy="12" r="2.500" fill="B"/>'],
raio:['#d5281e','#fff','<path d="M13 2L4 14h6l-1 8 9-12h-6z"/>'],
cha:['#d9d9d9','#d5281e','<path d="M4 9h13v1h1.500a3 3 0 0 1 0 6H16a6 6 0 0 1-5 4h-1a6 6 0 0 1-6-6zM17 12v2h1.500a1 1 0 0 0 0-2zM8 3h1.500v4H8zM12 3h1.500v4H12z"/>']}
{
  let me=null,opened=null
  const svg=(name)=>{const [b,f,s]=IC[name]||IC.gato,n=el('span',{className:'ic'});n.style.background=b;n.innerHTML=`<svg viewBox="0 0 24 24" fill="${f}" aria-hidden="true">${s.replaceAll('"B"','"'+b+'"')}</svg>`;return n}
  const face=u=>u.foto_v?el('span',{className:'ic'},el('img',{src:`/api/foto?u=${u.id}&v=${u.foto_v}`,alt:'',onerror(){this.parentNode.replaceWith(svg(u.icone))}})):svg(u.icone)
  const avatar=u=>el('span',{className:'av'},face(u))
  const online=u=>u.visto!=null&&u.visto<300
  const ago=s=>s==null?'':s<300?'online':s<3600?`há ${Math.round(s/60)} min`:s<86400?`há ${Math.round(s/3600)} h`:s<172800?'ontem':`há ${Math.floor(s/86400)} dias`
  const send=(path,body)=>call(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const close=on=>{const b=el('button',{className:'x',textContent:'✕',onclick:on});b.setAttribute('aria-label','Fechar');return b}

  const mine=el('button',{id:'me',title:'Meu perfil'}),social=el('button',{id:'social'})
  // no celular aparece só o desenho; no computador, só o texto
  const drawn=(text,d='M3 4h18v12h-9l-5 5v-5H3z')=>{const s=el('span',{className:'l',textContent:text}),i=el('span',{className:'i'});i.innerHTML=`<svg viewBox="0 0 24 24" width="25" height="25" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;return [i,s]}
  const touch=matchMedia('(pointer:coarse)'),shutMenu=()=>{$('nav').classList.remove('open');$('more').setAttribute('aria-expanded','false')}
  const panel=el('section',{id:'soc',hidden:true}),box=el('dialog',{id:'pf'})
  mine.setAttribute('aria-label','Meu perfil');mine.setAttribute('aria-haspopup','dialog')
  social.setAttribute('aria-expanded','false');social.setAttribute('aria-controls','soc');panel.setAttribute('aria-label','Social')
  social.append(...drawn('Social'));$('more').before(social);$('extra').prepend(mine);panel.tabIndex=-1;document.body.append(panel,box)
  const paint=()=>mine.replaceChildren(face(me),el('span',{className:'nome',textContent:'Meu perfil'}))
  const load=async()=>{me=await call('/api/me');paint()}
  mine.append(svg('gato'));load().catch(()=>{})

  const bubble=n=>{const b=el('b',{className:'bn',textContent:n>9?'9+':n});b.setAttribute('aria-label',n>9?'mais de 9 mensagens novas':n===1?'1 mensagem nova':n+' mensagens novas');return b}
  const balloon=()=>{const n=el('span',{className:'ic'});n.style.background='#111';n.innerHTML='<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M3 4h18v12h-9l-5 5v-5H3z"/></svg>';return n}
  // A lista só é pedida quando alguém abre o painel: consultar em laço manteria o banco acordado.
  function toggle(open){panel.hidden=!open;social.setAttribute('aria-expanded',open);if(open){panel.focus();drawSocial()}}
  const sayTo=u=>{const b=el('button',{className:'say',onclick:()=>talk(u)},...drawn('Conversar'));b.setAttribute('aria-label','Conversar com '+u.nome);return b}
  async function drawSocial(){
    const head=el('header',{},el('h2',{textContent:'Social'}),close(()=>{toggle(false);social.focus()}))
    panel.replaceChildren(head,el('p',{textContent:'Carregando…'}))
    try{
      const [all,geral]=await Promise.all([call('/api/social'),call('/api/geral?resumo=1')]),dot=u=>u.novas?u.badge=bubble(u.novas):null,row=u=>el('div',{className:'pw'},el('button',{className:'p',onclick:()=>person(u.id)},el('span',{className:'av'},face(u),dot(u)),el('span',{},el('strong',{},online(u)?el('i',{className:'dot'}):null,u.eu?u.nome+' (você)':u.nome),el('small',{textContent:[ago(u.visto),u.key&&(nameOf(u)||'')].filter(Boolean).join(' · ')||'nada lido ainda'}))),u.eu?null:sayTo(u))
      window.newMessages(all.reduce((n,u)=>n+u.novas,geral.novas));geral.geral=true
      const others=all.filter(u=>!u.eu),part=(t,l)=>l.length?[el('h3',{textContent:t}),...l.map(row)]:[],self=all.find(u=>u.eu)
      const room=el('button',{className:'geral',onclick:()=>talk(geral)},el('span',{className:'av'},balloon(),dot(geral)),el('span',{},el('strong',{textContent:geral.nome}),el('small',{textContent:geral.ultima||'Ninguém escreveu ainda'})))
      panel.replaceChildren(head,room,...part('Online agora',others.filter(online)),...part('Vistos antes',others.filter(u=>!online(u))),
        ...(others.length?[]:[el('p',{className:'dim',textContent:'Ninguém mais por aqui ainda.'})]),
        el('h3',{textContent:'Você'}),self?row(self):el('p',{className:'dim',textContent:'Seu perfil está escondido.'}))
    }catch(e){panel.replaceChildren(head,el('p',{textContent:e.message}),el('button',{textContent:'Tentar de novo',onclick:drawSocial}))}
  }
  social.onclick=()=>{shutMenu();toggle(panel.hidden)}
  let unread=0
  window.newMessages=n=>{unread=n;social.replaceChildren(...drawn('Social'),...(n?[bubble(n)]:[]));social.setAttribute('aria-label',n?`Social: ${n>9?'mais de 9':n} ${n===1?'mensagem nova':'mensagens novas'}`:'Social')}

  // ---------- conversa ----------
  // Uma janela para as duas: com uma pessoa (some em 6 horas) ou o chat geral (permanente, u.geral).
  // Consulta só com a janela aberta e a aba visível: a cada 10 s (geral, 15 s), a cada 30 s depois de 1 min parada, e para em 10 min.
  // Digitar, tocar na conversa ou voltar à aba retoma na hora.
  let wake=()=>{}
  // O teclado do iPhone cobre a página sem avisar o CSS: a conversa ocupa só a parte que sobra à vista.
  const seen=window.visualViewport
  function fit(){
    const on=box.open&&box.className==='chat'&&seen&&seen.scale<1.05&&document.documentElement.clientHeight-seen.height>120,log=box.querySelector('.log'),end=log&&log.scrollHeight-log.scrollTop-log.clientHeight<80
    box.style.cssText=on?`top:${seen.offsetTop}px;bottom:auto;margin:0;height:${seen.height}px;max-height:none`:''
    if(end)log.scrollTop=log.scrollHeight
  }
  for(const e of ['resize','scroll'])seen?.addEventListener(e,fit)
  box.addEventListener('close',fit)
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')wake()})
  function talk(u){
    const ticket=opened=Symbol(),all=u.geral,path=all?'/api/geral':'/api/chat',title=u.nome,label=all?'Mensagem para todos':'Mensagem para '+u.nome
    let msgs=[],last=0,wiped=0,moved=Date.now(),timer,busy=false,older=false,line=false
    const log=el('div',{className:'log',tabIndex:0}),err=el('p',{className:'err'}),input=el('textarea',{rows:1,maxLength:500,placeholder:label,autocomplete:'off'}),go=el('button',{className:'go'},...drawn('Enviar','M3 20.500 21.500 12 3 3.500V10l12 2-12 2z'))
    go.setAttribute('aria-label','Enviar');log.setAttribute('role','log');log.setAttribute('aria-label',title);input.setAttribute('aria-label',label);err.setAttribute('role','alert')
    const day=m=>new Date(m.quando*1000).toDateString()
    const dayName=m=>{const d=new Date(m.quando*1000),n=new Date(),y=new Date();y.setDate(n.getDate()-1);return d.toDateString()===n.toDateString()?'Hoje':d.toDateString()===y.toDateString()?'Ontem':d.toLocaleDateString('pt-BR',{day:'numeric',month:'long',...(d.getFullYear()!==n.getFullYear()&&{year:'numeric'})})}
    // a mensagem e o que vem antes dela: dia, "novas mensagens" e o nome de quem começou a falar
    const nodes=(m,prev)=>{
      const out=[],text=[m.texto,el('small',{textContent:new Date(m.quando*1000).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})})]
      let first=!prev||prev.nome_antes||prev.apagada||prev.de!==m.de||prev.minha!==m.minha
      if(!prev||day(prev)!==day(m)){out.push(el('div',{className:'day',textContent:dayName(m)}));first=true}
      if(m.nome_antes){out.push(el('div',{className:'sys'},el('b',{textContent:m.nome}),' mudou o nome de ',el('b',{textContent:m.nome_antes}),' para ',el('b',{textContent:m.texto})));return out}
      if(m.apagada){out.push(el('div',{className:'gone',textContent:(m.minha?'Você':all?m.nome:u.nome)+' apagou uma mensagem'}));return out}
      if(all&&u.novas0&&u.lida&&!line&&!m.minha&&m.id>u.lida){line=true;first=true;out.push(el('div',{className:'novas',textContent:'Novas mensagens'}))}
      const n=el('div',{className:'m'+(m.minha?' mine':all?'':' one')+(first?' first':'')})
      if(all&&!m.minha&&first){const a=el('button',{className:'av',onclick:()=>person(m.de)},face({id:m.de,icone:m.icone,foto_v:m.foto_v}));a.setAttribute('aria-label','Perfil de '+m.nome);n.append(a,el('span',{className:'who',textContent:m.nome}))}
      const t=el(m.minha?'button':'div',{className:'t'},...text)
      if(m.minha)t.onclick=()=>{
        const had=n.querySelector('.del');if(had)return had.remove()
        const b=el('button',{className:'del',textContent:'Apagar mensagem',onclick:async()=>{b.disabled=true;err.textContent='';try{await send(path,{apagar:m.id});add([{...m,texto:'',apagada:true}])}catch(e){err.textContent=e.message;b.disabled=false}}});n.append(b)
      }
      n.append(t);return [...out,n]
    }
    const paint=()=>{
      line=false
      log.replaceChildren(...(older?[el('button',{className:'old',textContent:'Ver mensagens anteriores',onclick:past})]:[]),...msgs.flatMap((m,i)=>nodes(m,msgs[i-1])),...(msgs.length?[]:[el('p',{className:'empty',textContent:'Ninguém escreveu ainda. Mande a primeira mensagem.'})]))
    }
    async function past(e){
      e.target.disabled=true
      try{const got=await call(path+'?antes='+msgs[0].id),list=got.filter(m=>m.id>wiped&&!(m.nome_antes&&m.apagada));if(!live())return;const h=log.scrollHeight-log.scrollTop;older=got.length===50;msgs=[...list,...msgs];paint();log.scrollTop=log.scrollHeight-h}catch(x){err.textContent=x.message;e.target.disabled=false}
    }
    const add=rows=>{
      const low=log.scrollHeight-log.scrollTop-log.clientHeight<60,at=log.scrollTop,mark=rows.filter(m=>m.nome_antes&&m.apagada).at(-1)
      let redo=false
      if(mark?.id>wiped){wiped=mark.id;last=Math.max(last,wiped);older=false;msgs=msgs.filter(m=>m.id>wiped);redo=true} // quem administra limpou o chat
      const list=rows.filter(m=>m.id>wiped),have=new Map(msgs.map(m=>[m.id,m])),fresh=list.filter(m=>!have.has(m.id)&&!(m.apagada&&m.id<msgs[0]?.id))
      for(const m of list)if(m.apagada&&have.get(m.id)?.apagada===false){Object.assign(have.get(m.id),m);redo=true}
      if(redo){paint();log.scrollTop=low?log.scrollHeight:at}
      if(!fresh.length){if(!msgs.length)paint();return}
      const prev=msgs.at(-1);moved=Date.now();msgs=[...msgs,...fresh].sort((a,b)=>a.id-b.id);last=msgs.at(-1).id
      const renamed=fresh.filter(m=>m.nome_antes).at(-1);if(renamed){u.nome=renamed.texto;if(!top.querySelector('form'))name()}
      // só acrescenta: refazer a lista faria o leitor de tela repetir tudo
      if(prev&&fresh.every(m=>m.id>prev.id))fresh.forEach((m,i)=>log.append(...nodes(m,fresh[i-1]||prev)));else paint()
      if(low||!prev)log.scrollTop=log.scrollHeight
    }
    const live=()=>opened===ticket&&box.open
    const poll=async()=>{
      clearTimeout(timer);timer=0;if(busy||!live())return
      busy=true
      if(document.visibilityState==='visible')try{
        const start=!last,list=await call(all?`${path}?desde=${last}`:`${path}?u=${u.id}&desde=${last}`);if(!live())return
        if(all&&start)older=list.length===50
        add(list)
        if(u.novas){window.newMessages(Math.max(0,unread-u.novas));u.novas=0;u.badge?.remove()}
        if(err.dataset.net){err.textContent='';delete err.dataset.net}
      }catch(e){err.textContent=e.message;err.dataset.net=1}
      busy=false;const still=Date.now()-moved
      if(document.visibilityState==='visible'&&still<600e3)timer=setTimeout(poll,still>60e3?30e3:all?15e3:10e3)
    }
    wake=()=>{if(!live())return;const still=Date.now()-moved;moved=Date.now();if(!timer||still>60e3)poll()}
    // no celular Enter quebra linha e o botão envia; no computador Enter envia e Shift+Enter quebra linha
    // Enter que confirma uma palavra no teclado japonês nunca envia
    input.onkeydown=e=>{if(e.key==='Enter'&&!touch.matches&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();form.requestSubmit()}}
    log.onclick=()=>{if(touch.matches)input.blur()}
    const grow=()=>{const end=log.scrollHeight-log.scrollTop-log.clientHeight<80;input.style.height='auto';input.style.height=input.scrollHeight+4+'px';if(end)log.scrollTop=log.scrollHeight}
    input.oninput=()=>{grow();wake()};log.onpointerdown=log.onkeydown=()=>wake()
    const form=el('form',{onsubmit:async e=>{
      e.preventDefault();const texto=input.value.trim();if(!texto||go.disabled)return
      go.disabled=true;err.textContent='';if(touch.matches)input.blur() // fecha o teclado do celular
      try{add([{apagada:false,...await send(path,all?{texto}:{para:u.id,texto})}]);input.value='';grow();log.scrollTop=log.scrollHeight}catch(x){err.textContent=x.message}
      go.disabled=false;if(!touch.matches)input.focus()
    }},input,go)
    // o nome do chat geral: qualquer pessoa muda, e a troca aparece na conversa
    const top=el('header'),shut=close(()=>box.close())
    function name(){
      const h=el('h2',{textContent:u.nome});if(!all)return top.replaceChildren(h,shut)
      const pen=pencil('Mudar o nome do chat',edit)
      const wipe=me?.admin&&el('button',{className:'wipe',textContent:'Limpar',onclick:async()=>{
        if(!confirm('Limpar o chat para todos? Somem todas as mensagens e os avisos de troca de nome. O nome do chat continua. Não dá para desfazer.'))return
        wipe.disabled=true;err.textContent='';try{add([await send(path,{limpar:true})]);flash('Chat limpo')}catch(e){err.textContent=e.message}
        wipe.disabled=false
      }})
      wipe&&wipe.setAttribute('aria-label','Limpar o chat para todos')
      top.replaceChildren(el('div',{className:'nm'},h,pen),...(wipe?[wipe]:[]),shut);log.setAttribute('aria-label',u.nome);box.setAttribute('aria-label',u.nome)
    }
    function edit(){
      const field=el('input',{value:u.nome,maxLength:30,autocomplete:'off',enterKeyHint:'done'}),save=el('button',{className:'go',textContent:'Salvar'}),back=()=>{name();top.querySelector('.pen').focus()}
      field.setAttribute('aria-label','Nome do chat')
      field.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();back()}}
      top.replaceChildren(el('form',{onsubmit:async e=>{
        e.preventDefault();const nome=field.value.trim();if(!nome||nome===u.nome)return back()
        save.disabled=true;err.textContent=''
        try{const m=await send(path,{nome});u.nome=m.texto;back();add([m]);log.scrollTop=log.scrollHeight}catch(x){err.textContent=x.message;save.disabled=false}
      }},field,save),shut);field.select()
    }
    name()
    u.novas0=u.novas
    box.className='chat';box.setAttribute('aria-label',all?title:'Conversa com '+u.nome)
    box.replaceChildren(top,log,err,form)
    if(!box.open)box.showModal()
    if(!touch.matches)input.focus()
    fit();poll()
  }

  function want(id){
    const b=el('button',{onclick:async()=>{b.disabled=true;try{await post('/api/list',{id,list:WEB.lists()[id]?.list==='quero'?'':'quero'})}catch(e){flash(e.message)}b.disabled=false;draw()}})
    const draw=()=>{const l=WEB.lists()[id]?.list;b.hidden=!!l&&l!=='quero';b.textContent=l==='quero'?'✕ Tirar de Quero ler':'Quero ler';b.setAttribute('aria-pressed',l==='quero')}
    draw();return b
  }
  function book(r,button){
    const ext=extKey(r.key),id=ext?null:+r.key.slice(4)
    const c=ext?card(link('ext',...ext),r.title||ext[1],'',extCover(...ext)):card(link('m',id),nameOf(r)||'Título','',coverOf(id,r.cover))
    if(button&&id)c.append(want(id));return c
  }
  const shelfOf=(title,rows,button)=>rows.length?[el('h3',{textContent:title}),el('div',{className:'mini'},...rows.map(r=>book(r,button)))]:[]
  const pencil=(label,onclick)=>{const b=el('button',{className:'pen',title:label,onclick});b.setAttribute('aria-label',label);b.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M3 17.200V21h3.800L18 9.800 14.200 6zM20.700 7a1 1 0 0 0 0-1.400l-2.300-2.300a1 1 0 0 0-1.400 0l-1.700 1.700 3.700 3.700z"/></svg>';return b}
  // o nome da própria conta: editar e salvar no mesmo lugar
  function myName(){
    const spot=el('div',{className:'eu'})
    const show=focus=>{const p=pencil('Mudar meu nome',edit);spot.replaceChildren(el('strong',{textContent:me.nome}),p);if(focus)p.focus()}
    const edit=()=>{
      const field=el('input',{value:me.nome,minLength:3,maxLength:16,required:true,autocomplete:'username',autocapitalize:'none',spellcheck:false,enterKeyHint:'done'}),save=el('button',{className:'go',textContent:'Salvar'}),err=el('p',{className:'err'})
      field.setAttribute('aria-label','Meu nome');err.setAttribute('role','alert')
      field.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();show(true)}}
      spot.replaceChildren(el('form',{onsubmit:async e=>{
        e.preventDefault();const nome=field.value.trim();if(nome===me.nome)return show(true)
        save.disabled=true;err.textContent=''
        try{me=await send('/api/me',{nome});show(true);flash('Nome salvo. Use '+me.nome+' para entrar na conta.');if(!panel.hidden)drawSocial()}catch(x){err.textContent=x.message;save.disabled=false}
      }},field,save),el('small',{textContent:'De 3 a 16 letras ou números, sem espaço. Você também entra na conta com este nome.'}),err);field.select()
    }
    show();return spot
  }
  async function person(id){
    const own=id===me?.id,ticket=opened=Symbol()
    const top=t=>el('header',{},el('h2',{textContent:t}),close(()=>box.close()))
    box.className='';box.setAttribute('aria-label',own?'Meu perfil':'Perfil')
    if(!box.open){box.replaceChildren(top(own?'Meu perfil':'Perfil'),el('p',{textContent:'Carregando…'}));box.showModal()}
    try{
      if(own)await Promise.all([WEB.sync().catch(()=>{}),load()])
      const u=await call('/api/perfil?u='+id);if(opened!==ticket)return
      const mineKeys=WEB.mine(),both=own?[]:u.lidos.filter(r=>mineKeys.has(r.key)),rest=own?u.lidos:u.lidos.filter(r=>!mineKeys.has(r.key))
      box.replaceChildren(top(own?'Meu perfil':'Perfil'),
        el('div',{className:'top'},avatar(own?me:u),el('div',{},own?myName():el('strong',{textContent:u.nome}),el('p',{className:'dim',textContent:[`${u.lidos.length} ${u.lidos.length===1?'mangá lido':'mangás lidos'}`,ago(u.visto)].filter(Boolean).join(' · ')}))),
        ...(own?settings():[el('div',{className:'row'},el('button',{textContent:'Conversar',onclick:()=>talk(u)}))]),...shelfOf(`Em comum com você · ${both.length}`,both),...shelfOf(own?'Histórico':both.length?'Também leu':'Mangás lidos',rest,!own),
        ...(own?[el('div',{className:'row'},me.admin?el('button',{textContent:'Administrar contas',onclick:accounts}):null,el('button',{textContent:'Apagar histórico',onclick:()=>{box.close();location.hash='#/historico'}}),el('button',{textContent:'Sair da conta',onclick:leaveAccount}))]:[]))
    }catch(e){if(opened===ticket)box.replaceChildren(top('Perfil'),el('p',{textContent:e.message}),el('button',{textContent:'Tentar de novo',onclick:()=>person(id)}))}
  }
  // Só aparece para quem administra; o servidor confere de novo.
  async function accounts(){
    const ticket=opened=Symbol(),top=el('header',{},el('h2',{textContent:'Administrar contas'}),close(()=>box.close())),err=el('p',{className:'err'}),back=el('button',{textContent:'Voltar ao perfil',onclick:()=>person(me.id)})
    err.setAttribute('role','alert');box.className='';box.setAttribute('aria-label','Administrar contas');box.replaceChildren(top,el('p',{textContent:'Carregando…'}))
    try{
      const all=await call('/api/admin');if(opened!==ticket)return
      const row=u=>{
        const n=el('div',{className:'adm'},el('span',{className:'av'},face(u)),el('span',{},el('strong',{textContent:u.nome+(u.id===me.id?' (você)':u.admin?' (administra)':'')}),el('small',{textContent:`${ago(u.visto)} · ${u.lidos} ${u.lidos===1?'mangá':'mangás'} · desde ${new Date(u.criado*1000).toLocaleDateString('pt-BR')}`})))
        if(!u.admin){
          const b=el('button',{textContent:'Remover',onclick:async()=>{
            if(!confirm(`Remover a conta de ${u.nome}? Somem o perfil, o histórico, a estante e as mensagens dessa pessoa. Não dá para desfazer.`))return
            b.disabled=true;err.textContent=''
            try{await send('/api/admin',{id:u.id,nome:u.nome});n.remove();total.textContent=count(--left);flash('Conta removida: '+u.nome)}catch(e){err.textContent=e.message;b.disabled=false}
          }});b.setAttribute('aria-label','Remover a conta de '+u.nome)
          const c=el('button',{textContent:'Gerar código',onclick:async()=>{
            c.disabled=true;err.textContent=''
            try{
              const {codigo}=await send('/api/admin',{id:u.id,nome:u.nome,codigo:true}),old=n.querySelector('.cod')
              const copy=el('button',{textContent:'Copiar',onclick:()=>navigator.clipboard.writeText(codigo).then(()=>flash('Código copiado'),()=>flash('Não deu para copiar. Selecione o código.'))})
              const line=el('p',{className:'cod'},el('strong',{textContent:codigo}),copy,el('small',{textContent:`Envie só para ${u.nome}. Vale 24 horas e uma vez, em Entrar → Esqueci minha senha. Depois de fechar, ele não aparece de novo.`}));line.setAttribute('role','status')
              old?old.replaceWith(line):n.append(line)
            }catch(e){err.textContent=e.message}
            c.disabled=false
          }});c.setAttribute('aria-label','Gerar código de senha nova para '+u.nome);n.append(el('span',{className:'acts'},c,b))
        }
        return n
      }
      let left=all.length;const count=n=>n===1?'1 conta':n+' contas',total=el('p',{className:'dim',textContent:count(left)})
      box.replaceChildren(top,total,err,...all.map(row),el('div',{className:'row'},back))
    }catch(e){if(opened===ticket)box.replaceChildren(top,el('p',{textContent:e.message}),back)}
  }
  function settings(){
    const ticket=opened,err=el('p',{className:'err'}),gallery=el('div',{className:'gal'}),shot=el('div',{className:'row'});err.setAttribute('role','alert')
    const change=async(path,body)=>{err.textContent='';try{me=await send(path,body);paint();draw();return true}catch(e){err.textContent=e.message;return false}}
    const file=el('input',{type:'file',accept:'image/png,image/jpeg,image/webp',hidden:true,onchange:async()=>{const f=file.files[0];file.value='';if(!f)return;err.textContent='';try{await change('/api/foto',{data:await shrink(f)})}catch(e){err.textContent=e.message}}})
    const draw=()=>{
      gallery.replaceChildren(...Object.keys(IC).map(k=>{const b=el('button',{title:k,onclick:async()=>{if(me.foto_v&&!await change('/api/foto',{data:null}))return;change('/api/me',{icone:k})}},svg(k));b.setAttribute('aria-label','Ícone '+k);b.setAttribute('aria-pressed',!me.foto_v&&me.icone===k);return b}))
      shot.replaceChildren(el('button',{textContent:me.foto_v?'Trocar a foto':'Enviar uma foto',onclick:()=>file.click()}),file,...(me.foto_v?[el('button',{textContent:'Tirar a foto',onclick:()=>change('/api/foto',{data:null})})]:[]))
      if(opened===ticket)box.querySelector('.top .av')?.replaceChildren(face(me)) // a resposta pode chegar com o perfil de outra pessoa aberto
    }
    const tick=(k,t)=>{const c=el('input',{type:'checkbox',checked:me[k],onchange:async()=>{if(!await change('/api/me',{[k]:c.checked}))c.checked=!c.checked}});return el('label',{className:'tick'},c,t)}
    draw()
    return [el('h3',{textContent:'Sua foto ou ícone'}),shot,gallery,err,el('h3',{textContent:'Privacidade'}),tick('aparece','Aparecer no Social'),tick('mostra_online','Mostrar quando estou online')]
  }
  // Corta o centro e reduz no próprio aparelho; a foto original nunca é enviada.
  async function shrink(f){
    if(!['image/png','image/jpeg','image/webp'].includes(f.type))throw Error('Use uma imagem PNG, JPEG ou WebP.')
    if(f.size>12e6)throw Error('A imagem passa de 12 MB.')
    let b;try{b=await createImageBitmap(f)}catch{throw Error('Não consegui abrir essa imagem.')}
    const s=Math.min(b.width,b.height),c=el('canvas',{width:192,height:192}),x=c.getContext('2d')
    x.fillStyle='#fff';x.fillRect(0,0,192,192);x.imageSmoothingQuality='high';x.drawImage(b,(b.width-s)/2,(b.height-s)/2,s,s,0,0,192,192)
    const blob=t=>new Promise(r=>c.toBlob(r,t,.85));let o=await blob('image/webp');if(o?.type!=='image/webp')o=await blob('image/jpeg') // Safari antigo
    const u=new Uint8Array(await o.arrayBuffer());let t='';for(const n of u)t+=String.fromCharCode(n);return btoa(t)
  }
  async function leaveAccount(){
    // a conta cheia recusa leituras sem dar erro: o que não subiu não pode ser apagado daqui
    let unsent;try{await WEB.sync();unsent=WEB.unsent()}catch{unsent=true}
    if(unsent&&!confirm('Não consegui enviar suas últimas leituras. Sair mesmo assim? Elas continuam guardadas neste navegador.'))return
    try{await send('/api/sair',{});if(!unsent)WEB.forget();location.replace('/api/auth')}catch(e){flash('Você ainda está na conta. '+e.message)}
  }
  mine.onclick=()=>me?person(me.id):load().then(()=>person(me.id)).catch(e=>flash(e.message))
  box.onclick=e=>{const r=box.getBoundingClientRect();if(e.target.closest('a')||e.target===box&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))box.close()}
  box.onclose=()=>{if(box.open)return;opened=null;if(!panel.hidden)drawSocial()}
  document.addEventListener('click',e=>{if(!panel.hidden&&e.target.isConnected&&!e.target.closest('#soc,#social,#pf'))toggle(false)})
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!box.open&&!panel.hidden){toggle(false);social.focus()}})
  addEventListener('hashchange',()=>{toggle(false);if(box.open)box.close()})
}
