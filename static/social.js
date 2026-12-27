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

  const mine=el('button',{id:'me',title:'Meu perfil'}),social=el('button',{id:'social'},'Social'),bar=el('div',{id:'conta'},social,mine)
  const panel=el('section',{id:'soc',hidden:true}),box=el('dialog',{id:'pf'})
  mine.setAttribute('aria-label','Meu perfil');mine.setAttribute('aria-haspopup','dialog')
  social.setAttribute('aria-expanded','false');social.setAttribute('aria-controls','soc');panel.setAttribute('aria-label','Social')
  $('nav').before(bar);document.body.append(panel,box)
  const paint=()=>mine.replaceChildren(face(me))
  const load=async()=>{me=await call('/api/me');paint()}
  mine.append(svg('gato'));load().catch(()=>{})

  // A lista só é pedida quando alguém abre o painel: consultar em laço manteria o banco acordado.
  function toggle(open){panel.hidden=!open;social.setAttribute('aria-expanded',open);if(open)drawSocial()}
  async function drawSocial(){
    const head=el('header',{},el('h2',{textContent:'Social'}),close(()=>{toggle(false);social.focus()}))
    panel.replaceChildren(head,el('p',{textContent:'Carregando…'}))
    try{
      const all=await call('/api/social'),row=u=>el('div',{className:'pw'},el('button',{className:'p',onclick:()=>person(u.id)},avatar(u),el('span',{},el('strong',{},online(u)?el('i',{className:'dot'}):null,u.eu?u.nome+' (você)':u.nome),el('small',{textContent:[ago(u.visto),u.key&&(nameOf(u)||'')].filter(Boolean).join(' · ')||'nada lido ainda'}))),u.eu?null:el('button',{className:'say',textContent:u.novas?`Conversar (${u.novas})`:'Conversar',onclick:()=>talk(u)}))
      window.newMessages(all.reduce((n,u)=>n+u.novas,0))
      const others=all.filter(u=>!u.eu),part=(t,l)=>l.length?[el('h3',{textContent:t}),...l.map(row)]:[],self=all.find(u=>u.eu)
      panel.replaceChildren(head,...part('Online agora',others.filter(online)),...part('Vistos antes',others.filter(u=>!online(u))),
        ...(others.length?[]:[el('p',{className:'dim',textContent:'Ninguém mais por aqui ainda.'})]),
        el('h3',{textContent:'Você'}),self?row(self):el('p',{className:'dim',textContent:'Seu perfil está escondido.'}))
    }catch(e){panel.replaceChildren(head,el('p',{textContent:e.message}),el('button',{textContent:'Tentar de novo',onclick:drawSocial}))}
  }
  social.onclick=()=>toggle(panel.hidden)
  let unread=0
  window.newMessages=n=>{unread=n;social.textContent=n?`Social (${n})`:'Social';social.classList.toggle('new',!!n);social.setAttribute('aria-label',n?`Social: ${n} ${n===1?'mensagem nova':'mensagens novas'}`:'Social')}

  // ---------- conversa ----------
  // Consulta só com a conversa aberta e a aba visível: a cada 10 s, a cada 30 s depois de 1 min parada, e para em 10 min.
  // Digitar, tocar na conversa ou voltar à aba retoma na hora.
  let wake=()=>{}
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')wake()})
  function talk(u){
    const ticket=opened=Symbol(),had=new Set();let last=0,moved=Date.now(),timer,busy=false
    const log=el('div',{className:'log',tabIndex:0}),err=el('p',{className:'err'}),input=el('input',{maxLength:500,placeholder:'Mensagem',autocomplete:'off'}),go=el('button',{className:'go',textContent:'Enviar'})
    log.setAttribute('role','log');log.setAttribute('aria-label','Conversa com '+u.nome);input.setAttribute('aria-label','Mensagem para '+u.nome);err.setAttribute('role','alert')
    const add=list=>{
      const low=log.scrollHeight-log.scrollTop-log.clientHeight<60
      for(const m of list)if(!had.has(m.id)){
        had.add(m.id);last=Math.max(last,m.id);moved=Date.now()
        const n=el('p',{className:m.minha?'mine':''},el('span',{textContent:m.texto}),el('small',{textContent:new Date(m.quando*1000).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}));n.dataset.id=m.id
        log.insertBefore(n,[...log.children].find(x=>+x.dataset.id>m.id)||null)
      }
      if(low)log.scrollTop=log.scrollHeight
    }
    const live=()=>opened===ticket&&box.open
    const poll=async()=>{
      clearTimeout(timer);timer=0;if(busy||!live())return
      busy=true
      if(document.visibilityState==='visible')try{const list=await call(`/api/chat?u=${u.id}&desde=${last}`);if(!live())return;add(list);if(u.novas){window.newMessages(Math.max(0,unread-u.novas));u.novas=0}if(err.dataset.net){err.textContent='';delete err.dataset.net}}catch(e){err.textContent=e.message;err.dataset.net=1}
      busy=false;const still=Date.now()-moved
      if(document.visibilityState==='visible'&&still<600e3)timer=setTimeout(poll,still>60e3?30e3:10e3)
    }
    wake=()=>{if(!live())return;const still=Date.now()-moved;moved=Date.now();if(!timer||still>60e3)poll()}
    input.oninput=log.onpointerdown=log.onkeydown=()=>wake()
    const form=el('form',{onsubmit:async e=>{
      e.preventDefault();const texto=input.value.trim();if(!texto||go.disabled)return
      go.disabled=true;err.textContent=''
      try{add([await send('/api/chat',{para:u.id,texto})]);input.value='';log.scrollTop=log.scrollHeight}catch(x){err.textContent=x.message}
      go.disabled=false;input.focus()
    }},input,go)
    box.setAttribute('aria-label','Conversa com '+u.nome)
    box.replaceChildren(el('header',{},el('h2',{textContent:u.nome}),close(()=>box.close())),log,err,form)
    if(!box.open)box.showModal()
    input.focus();poll()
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
  async function person(id){
    const own=id===me?.id,ticket=opened=Symbol()
    const top=t=>el('header',{},el('h2',{textContent:t}),close(()=>box.close()))
    box.setAttribute('aria-label',own?'Meu perfil':'Perfil')
    if(!box.open){box.replaceChildren(top(own?'Meu perfil':'Perfil'),el('p',{textContent:'Carregando…'}));box.showModal()}
    try{
      if(own)await WEB.sync().catch(()=>{})
      const u=await call('/api/perfil?u='+id);if(opened!==ticket)return
      const mineKeys=WEB.mine(),both=own?[]:u.lidos.filter(r=>mineKeys.has(r.key)),rest=own?u.lidos:u.lidos.filter(r=>!mineKeys.has(r.key))
      box.replaceChildren(top(own?'Meu perfil':'Perfil'),
        el('div',{className:'top'},avatar(own?me:u),el('div',{},el('strong',{textContent:u.nome}),el('p',{className:'dim',textContent:[`${u.lidos.length} ${u.lidos.length===1?'mangá lido':'mangás lidos'}`,ago(u.visto)].filter(Boolean).join(' · ')}))),
        ...(own?settings():[el('div',{className:'row'},el('button',{textContent:'Conversar',onclick:()=>talk(u)}))]),...shelfOf(`Em comum com você · ${both.length}`,both),...shelfOf(own?'Histórico':both.length?'Também leu':'Mangás lidos',rest,!own),
        ...(own?[el('div',{className:'row'},el('button',{textContent:'Apagar histórico',onclick:()=>{box.close();location.hash='#/historico'}}),el('button',{textContent:'Sair da conta',onclick:leaveAccount}))]:[]))
    }catch(e){if(opened===ticket)box.replaceChildren(top('Perfil'),el('p',{textContent:e.message}),el('button',{textContent:'Tentar de novo',onclick:()=>person(id)}))}
  }
  function settings(){
    const err=el('p',{className:'err'}),gallery=el('div',{className:'gal'}),shot=el('div',{className:'row'});err.setAttribute('role','alert')
    const change=async(path,body)=>{err.textContent='';try{me=await send(path,body);paint();draw();return true}catch(e){err.textContent=e.message;return false}}
    const file=el('input',{type:'file',accept:'image/png,image/jpeg,image/webp',hidden:true,onchange:async()=>{const f=file.files[0];file.value='';if(!f)return;err.textContent='';try{await change('/api/foto',{data:await shrink(f)})}catch(e){err.textContent=e.message}}})
    const draw=()=>{
      gallery.replaceChildren(...Object.keys(IC).map(k=>{const b=el('button',{title:k,onclick:async()=>{if(me.foto_v&&!await change('/api/foto',{data:null}))return;change('/api/me',{icone:k})}},svg(k));b.setAttribute('aria-label','Ícone '+k);b.setAttribute('aria-pressed',!me.foto_v&&me.icone===k);return b}))
      shot.replaceChildren(el('button',{textContent:me.foto_v?'Trocar a foto':'Enviar uma foto',onclick:()=>file.click()}),file,...(me.foto_v?[el('button',{textContent:'Tirar a foto',onclick:()=>change('/api/foto',{data:null})})]:[]))
      box.querySelector('.top .av')?.replaceChildren(face(me))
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
    try{await WEB.sync()}catch{if(!confirm('Não consegui enviar suas últimas leituras. Sair mesmo assim? Elas continuam guardadas neste navegador.'))return;try{await send('/api/sair',{})}catch{}return location.replace('/api/auth')}
    try{await send('/api/sair',{});WEB.forget();location.replace('/api/auth')}catch(e){flash(e.message)}
  }
  mine.onclick=()=>me?person(me.id):load().then(()=>person(me.id)).catch(e=>flash(e.message))
  box.onclick=e=>{const r=box.getBoundingClientRect();if(e.target.closest('a')||e.target===box&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))box.close()}
  box.onclose=()=>{if(box.open)return;opened=null;if(!panel.hidden)drawSocial()}
  document.addEventListener('click',e=>{if(!panel.hidden&&e.target.isConnected&&!e.target.closest('#soc,#social,#pf'))toggle(false)})
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!box.open&&!panel.hidden){toggle(false);social.focus()}})
  addEventListener('hashchange',()=>{toggle(false);if(box.open)box.close()})
}
