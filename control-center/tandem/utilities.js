// Tandem Services and Deploy tabs over the real Control Center API.
// Needs BURROW (before this file) and the core helpers html, one, many, b, ib, svg, buttons, row, title, back,
// armControl, render and refreshOverview (after it). Helpers are only called at event or render time.
const {utilities,utilityAction,formatBackupStatus}=(()=>{
 const NAME=/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/,UUID=/^[a-z0-9]{8,40}$/,DNS=/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i
 const SLUG=/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/,BRANCH=/^[\w./-]{1,100}$/,SUB=/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
 const PUBLIC=/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?$/
 const cfg=typeof BURROW==='object'&&BURROW?BURROW:{}
 const dns=v=>typeof v==='string'&&DNS.test(v)?v:''
 const MINI=dns(cfg.minidev),ZONE=dns(cfg.zone)
 const CORE=Array.isArray(cfg.coreContainers)?cfg.coreContainers.filter(n=>typeof n==='string'):['coolify','coolify-db','coolify-redis','coolify-proxy','coolify-sentinel','coolify-proxy-error-pages']
 const KEY=['home-n8n','home-postgres','home-ollama','home-litellm','coolify-proxy']
 const SERVICES=[['n8n',ZONE&&`https://n8n.${ZONE}`],['Coolify',MINI&&`http://${MINI}:8000`],['S3 Console',MINI&&`http://${MINI}:9001`],['Mailpit',MINI&&`http://${MINI}:8025`],['Webtop',MINI&&`https://${MINI}:3021`],['SearXNG',MINI&&`http://${MINI}:8888`]]
 const ROUTES=[['n8n','n8n on :5678'],['mcp','Burrow MCP on :3041'],['demo','demo tunnel on :18080'],['*','Coolify Traefik on :80']]
 const RESERVED=['n8n','demo','www','mcp','x']
 const PACK={railpack:'Railpack',nixpacks:'Nixpacks',static:'Static',dockerfile:'Dockerfile',dockercompose:'Compose'}
 const DEPLOY_PACKS=['railpack','nixpacks','static','dockerfile','dockercompose'],EDIT_PACKS=['railpack','nixpacks','dockerfile','static']
 const FIELDS=['subdomain','git_branch','build_pack','ports_exposes','base_directory','build_command','start_command']
 const STACKS=['batch2-sandboxes','batch3-hub'],STACK_NAMES=['Sandboxes','Hub'],PCS=['MiniDev','Dev']
 // Memory only: nothing here reaches storage or the console. Env values live only in the form's textarea.
 const u={s:null,busy:new Map(),doing:new Map(),done:new Map(),notes:new Map(),all:false,swap:{stack:0,dest:1,dry:true},detail:new Map(),gh:null,ghLoading:false,cap:null,capSeq:0,log:{key:'',text:'',timer:0},pick:0,css:false}
 const CSS=`.sheet a.ut-a{display:inline-flex;justify-content:center;align-items:center;gap:7px;border-radius:10px;min-height:36px;padding:7px 12px;font-size:13px;font-weight:550;background:var(--btn,var(--weak));color:inherit;text-decoration:none;white-space:nowrap;transition:background .2s}
.sheet a.ut-a:hover{background:var(--hover,var(--weak))}.sheet a.ut-a.quiet{background:none}.sheet a.ut-a.quiet:hover{background:var(--weak)}
.sheet .ut-log{margin:0;padding:12px;border-radius:10px;background:var(--track);border:1px solid var(--line);font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;user-select:text;-webkit-user-select:text}
.sheet .ut-note{margin:2px 0 12px;font-size:13px;overflow-wrap:anywhere}.sheet .ut-note.bad{color:var(--red)}.sheet .ut-hint{color:var(--mute);font-size:12px;margin:0}
.sheet .ut-pickset{border:0;padding:0;margin:0;display:grid;gap:8px;min-width:0}.sheet .ut-pickset legend{padding:0;margin:0 0 6px}.sheet .repofield [hidden]{display:none}
.sheet .ut-pick{border:1px solid var(--line);border-radius:10px;max-height:240px;overflow:auto;background:var(--track)}
.sheet .ut-pick label{display:flex;align-items:center;gap:8px;padding:10px 11px;border-top:1px solid var(--line);cursor:pointer;position:relative;min-width:0}
.sheet .ut-pick label:first-child{border-top:0}.sheet .ut-pick label[hidden]{display:none}
.sheet .ut-pick input{position:absolute;inset:0;opacity:0;margin:0;width:100%;height:100%;cursor:pointer}
.sheet .ut-pick label:has(input:checked){background:var(--selected)}.sheet .ut-pick label:has(input:focus-visible){outline:2px solid var(--blue);outline-offset:-2px}
.sheet button[aria-busy=true]{opacity:.8;cursor:progress}
.sheet .ut-pick .ut-repo{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:550}.sheet .ut-pick small{color:var(--mute);flex:none}`

 function css(){
  if(u.css||!document.head)return
  const el=document.createElement('style')
  el.textContent=CSS
  document.head.append(el)
  u.css=true
 }

 // ---- API ----
 const signedOut=()=>{location.replace('/');return {ok:false,signedOut:true,error:'Signed out'}}
 const offline={ok:false,error:'Request failed. Check the connection.'}
 async function call(url,body={},method='POST'){
  let res
  try{res=await fetch(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin'})}catch{return offline}
  if(res.status===401)return signedOut()
  let data=null
  try{data=await res.json()}catch{}
  if(!data||typeof data!=='object'||Array.isArray(data))return {ok:false,error:`Request failed (HTTP ${res.status})`}
  return {...data,ok:res.ok&&data.ok===true}
 }
 async function get(url,text=false){
  let res
  try{res=await fetch(url,{cache:'no-store',credentials:'same-origin'})}catch{return offline}
  if(res.status===401)return signedOut()
  try{return {ok:res.ok,data:text?await res.text():await res.json()}}catch{return {ok:false,error:`Request failed (HTTP ${res.status})`}}
 }
 const str=v=>typeof v==='string'?v:''
 const lastLine=t=>str(t).trim().split('\n').pop()?.trim()||''
 const fmtAge=ms=>{
  const m=Math.floor(Math.max(0,ms)/60000)
  if(m<1)return '<1m ago'
  if(m<60)return m+'m ago'
  const h=Math.floor(m/60)
  return h<24?h+'h ago':Math.floor(h/24)+'d ago'
 }
 const parseLogLine=line=>{
  const m=str(line).trim().match(/^(\d{4}-\d{2}-\d{2}T[^\s]+)\s+(.*)$/)
  if(!m)return null
  const ts=Date.parse(m[1])
  return Number.isFinite(ts)?{ts,msg:m[2]}:null
 }
 function formatBackupStatus(log,nowMs=Date.now()){
  const lines=Array.isArray(log)?log.map(x=>typeof x==='string'?x.trim():'').filter(Boolean):[]
  if(!lines.length)return ''
  const last=lines[lines.length-1],parsed=parseLogLine(last)
  if(!parsed)return last
  const age=fmtAge(nowMs-parsed.ts),msg=parsed.msg
  if(/backup OK/i.test(msg)){
   const snap=msg.match(/(\d+)\s+snapshots?/i)
   if(snap){const n=Number(snap[1]);return `${age} · OK · ${n} snap${n===1?'':'s'}`}
   return `${age} · OK`
  }
  if(/skipping backup/i.test(msg)){
   let okAge=''
   for(let k=lines.length-2;k>=0;k--){
    const prev=parseLogLine(lines[k])
    if(prev&&/backup OK/i.test(prev.msg)){okAge=fmtAge(nowMs-prev.ts);break}
   }
   return `${age} · Skipped${okAge?` · Last OK ${okAge}`:''}`
  }
  return `${age} · Issue`
 }
 const fail=r=>str(r.error)||str(r.message)||lastLine(r.output)||(typeof r.exitCode==='number'?`Failed (exit ${r.exitCode})`:'Request failed')
 const tail=t=>{t=str(t);return t.length>8000?'…'+t.slice(-8000):t}
 async function refresh(s){try{await refreshOverview(s)}catch{render(s)}}
 // The core rebuilds the sheet on render. An open form keeps its draft: the live node replaces its fresh copy.
 function keep(s){
  const f=one('form[data-edit]'),a=document.activeElement
  render(s)
  const n=f&&many('form[data-edit]').find(x=>x.dataset.edit===f.dataset.edit)
  if(n&&n!==f){n.replaceWith(f);if(f.contains(a))a.focus({preventScroll:true})}
 }

 // One request per target key. Busy and result state outlive re-renders; buttons are never touched after an await.
 // A key stays held from the click until the overview after the result lands, so stale data never re-enables a write.
 const held=k=>u.busy.has(k)||u.done.has(k)
 // refreshOverview skips its render on a first failed poll or an unsettled UI. Show state on a mounted sheet,
 // never over a stream, a form, an armed or held control, or a running core call.
 function show(st){if(!st.watch&&!st.ops&&(st.page||st.sub)&&!one('form[data-edit],.pending,.holding'))render(st)}
 async function task(s,key,label,req,okText,after,code=''){
  if(held(key))return
  u.busy.set(key,label);u.doing.set(key,code);u.notes.delete(key);render(s)
  const r=await req()
  u.busy.delete(key);u.doing.delete(key)
  if(r.signedOut)return
  u.notes.set(key,{ok:r.ok,text:r.ok?okText||str(r.message)||lastLine(r.output)||'Done':fail(r),out:tail(r.output)})
  if(r.ok&&after)after(r)
  u.done.set(key,r.ok?code:'')
  show(u.s||s)
  await refresh(u.s||s)
  u.done.delete(key)
  show(u.s||s)
 }

 // ---- State lookups ----
 const miniState=s=>s.data?.minidevMode?.state??null
 const devState=s=>s.data?.dev?.state??null
 function gate(s){
  if(typeof navigator!=='undefined'&&navigator.onLine===false)return 'This device is offline. Changes unlock when it reconnects.'
  if(!s.data)return 'MiniDev status is unavailable. Changes unlock when it is back.'
  if(miniState(s)==='performance')return 'MiniDev is paused. Resume Work mode to make changes.'
  return ''
 }
 const why=s=>s.data&&miniState(s)==='performance'?'Paused':'Offline'
 const ready=s=>!gate(s)&&devState(s)==='work'
 const containers=s=>Array.isArray(s.data?.containers)?s.data.containers.filter(c=>c&&NAME.test(str(c.name))):[]
 const apps=s=>Array.isArray(s.data?.coolify?.apps)?s.data.coolify.apps.filter(a=>a&&UUID.test(str(a.uuid))):[]
 const findBox=(s,n)=>containers(s).find(c=>c.name===n)
 const findApp=(s,id)=>apps(s).find(a=>a.uuid===id)
 const listed=s=>!gate(s)&&!s.data?.coolify?.error
 const named=v=>Array.isArray(v)?v.filter(x=>x&&UUID.test(str(x.uuid))):[]
 function appUrl(a){
  const raw=str(a?.fqdn).split(',')[0].trim()
  try{const x=new URL(raw);if(x.protocol!=='http:'&&x.protocol!=='https:')return '';x.protocol='https:';return x.href}catch{return ''}
 }
 const slug=r=>(r.replace(/\.git$/,'').split('/').pop()||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,63).replace(/^-+|-+$/g,'')

 // ---- Markup ----
 const off=v=>v?'disabled':''
 const link=(href,label,cls='act')=>`<a class="ut-a ${cls}" href="${html(href)}" target="_blank" rel="noopener noreferrer">${svg('out')}${html(label)}</a>`
 const say=(t,bad)=>`<p class="ut-note${bad?' bad':''}" role="${bad?'alert':'status'}">${html(t)}</p>`
 const note=k=>{const n=u.notes.get(k);return n?say(n.text,!n.ok):''}
 const out=k=>{const n=u.notes.get(k);return n?.out?`<pre class="ut-log">${html(n.out)}</pre>`:''}
 const state=(s,k,fallback)=>gate(s)?why(s):u.busy.get(k)||(u.done.get(k)&&u.notes.get(k)?.text)||fallback
 // The clicked button carries the pending label; the target's other writes stay disabled while it is held.
 const act=(k,code,label,pic,style,lock)=>u.busy.has(k)&&u.doing.get(k)===code
  ?b(html(code),html(u.busy.get(k)),pic,style,'disabled aria-busy="true"'):b(html(code),label,pic,style,off(lock))
 // Expected run state after a confirmed write, until the overview catches up.
 const expect=(k,live)=>{const op=str(u.done.get(k)).split('/')[0];return ['halt','pause','delete'].includes(op)?false:op==='start'||op==='restart'||live}
 const BOX={running:'Running',exited:'Stopped',created:'Not started',paused:'Paused',restarting:'Restarting',dead:'Dead'}
 // A missing target is gone only when the list is trustworthy; Performance mode and Coolify errors send empty lists.
 const gone=(s,t,what,trusted)=>back(s,t)+say(trusted?`This ${what} no longer exists.`:gate(s)||str(s.data?.coolify?.error)||'Waiting for MiniDev status.')

 // Loaded on demand, never with the overview poll. Only the newest request may write u.cap.
 function loadCap(fresh){
  const seq=++u.capSeq
  u.cap={...u.cap,loading:true,at:Date.now()}
  get('/api/cap-fork'+(fresh?'?fresh=1':'')).then(r=>{
   if(seq!==u.capSeq||r.signedOut)return
   const d=r.ok&&r.data&&typeof r.data==='object'?r.data:null
   u.cap={data:d||u.cap.data,error:d?'':str(r.data?.error)||str(r.error)||'Could not load Cap status.',loading:false,at:Date.now()}
   if(u.s)show(u.s)
  })
 }
 const ghLink=(x,label)=>str(x?.url).startsWith('https://github.com/')?link(x.url,label):''
 function capCard(g){
  if(!u.cap||!u.cap.loading&&Date.now()-u.cap.at>60000)loadCap()
  const {data:d,error,loading}=u.cap,errs=d?.errors||{}
  const tag=(x,k,none)=>str(x?.tag)||(errs[k]?'Unavailable':none)
  const run=d?.run,build=run?str(run.status==='completed'?run.conclusion:run.status).replace(/_/g,' '):errs.run?'unavailable':'none yet'
  const mac=str(d?.mac?.version)||str(d?.mac?.tag)||'Not reported yet'
  const problem=error||Object.values(errs).map(str).filter(Boolean)[0]
  return `<h2>Cap 120 fps</h2>`
   +row('Upstream '+html(d?tag(d.upstream,'upstream','No release yet'):loading?'Loading…':'Unavailable'),'Mac installed: '+html(d?mac:'…'),act('cap','capbuild','Build now','up','act',!!(g||held('cap'))))
   +(d?row('Fork '+html(tag(d.release,'release','No release yet')),'Last build: '+html(build),ghLink(d.release,'Release')+ghLink(run,'Run')):'')
   +(problem?say(problem,true):'')+note('cap')
 }

 function services(s,g,gated){
  const list=containers(s),shown=u.all?list:KEY.map(n=>list.find(c=>c.name===n)).filter(Boolean)
  const busy=u.busy.get('backup'),hb=held('backup'),log=Array.isArray(s.data?.backupLog)?s.data.backupLog.filter(x=>typeof x==='string'):[]
  const backupSummary=formatBackupStatus(log)
  const backupSub=busy||(u.notes.get('backup')?.ok?u.notes.get('backup').text:'')||(backupSummary||(ready(s)?'Restic snapshot':'Both computers need Work mode'))
  const running=list.filter(c=>c.state==='running').length
  const empty=!s.data?'Waiting for MiniDev status.':miniState(s)==='performance'?'Containers are paused in Performance Mode.':'No containers found.'
  return title('Services',b('refresh',u.busy.has('refresh')?'Refreshing…':'Refresh','replay','quiet',off(u.busy.has('refresh'))))+gated
   +`<div class="links">${SERVICES.map(([n,h])=>h&&!g?link(h,n):b('none',html(n),'out','act','disabled')).join('')}</div>`
   +row('Backup to Dev D:',html(backupSub),b('backup',busy?'Backing up…':'Back up','up','act',(busy?'aria-busy="true" ':'')+off(hb||!ready(s)))+b('log','Log','line','act'))
   +(u.notes.get('backup')?.ok===false?note('backup'):'')
   +row('Swap stack',html(u.busy.get('swap')||u.notes.get('swap')?.text||'Sandboxes or Hub'),b('swap','Configure','tune'))
   +capCard(g)
   +`<div class="between"><h2>${u.all?'All':'Key'} containers</h2>${b('all',u.all?'Key only':'All containers','','quiet')}</div>`
   +(list.length?`<p class="ut-hint">${running} of ${list.length} running</p>`:'')
   +(shown.length?shown.map(c=>row(html(c.name),html(state(s,'c:'+c.name,c.state==='running'?`Running · ${str(c.mem)||'n/a'} · ${str(c.cpu)||'0%'} CPU`:str(c.status)||str(c.state))),ib(html('box/'+c.name),'right','Manage '+c.name))).join(''):say(empty))
 }

 function backupLog(s){
  const log=Array.isArray(s.data?.backupLog)?s.data.backupLog.filter(x=>typeof x==='string'):[]
  return back(s,'Backup log')+note('backup')+out('backup')
   +(log.length?`<pre class="ut-log">${html(log.join('\n'))}</pre>`:say(s.data?'No backups logged yet.':'Waiting for MiniDev status.'))
 }

 function swap(s,g){
  const {stack,dest,dry}=u.swap,busy=u.busy.get('swap'),hs=held('swap')
  const sub=busy||g||(dry?'Checks the move without changing anything':ready(s)?'Both computers ready':'Both computers need Work mode')
  return back(s,'Swap stack')+row('Stack','',buttons('stack',STACK_NAMES,stack))+row('Destination','',buttons('dest',PCS,dest))
   +row('Mode',dry?'Dry run':'Moves the containers',buttons('swapmode',['Dry run','Swap'],dry?0:1))
   +row('Move services',html(sub),b('move',busy?html(busy):dry?'Check':'Move','patch','mainact',(busy?'aria-busy="true" ':'')+off(hs||g||(!dry&&!ready(s)))))
   +note('swap')+out('swap')
 }

 function box(s,name,g){
  if(!NAME.test(name))return gone(s,'Container','container',true)
  const c=findBox(s,name)
  if(!c)return gone(s,name,'container',!gate(s))
  const k='c:'+name,lock=!!(g||held(k)),running=expect(k,c.state==='running'),core=CORE.includes(name)
  // Stopped shows one action, Start. Core containers keep a disabled Stop that says why.
  const stop=core?b(html('halt/'+name),'Stop','stop','risk','disabled title="Coolify core: stop from the host"'):act(k,'halt/'+name,'Stop','stop','risk',lock)
  const tools=running?act(k,'restart/'+name,'Restart','replay','act',lock)+stop:act(k,'start/'+name,'Start','start','act',lock)
  const now=[BOX[c.state]||str(c.state),str(c.status)].filter(Boolean).join(' · ')
  return back(s,name)+row('Container',html(state(s,k,now)),tools)+note(k)
   +`<h2>Logs</h2>`+(g?say(s.data?'Docker paused':'MiniDev is off'):logBlock('box/'+name))
 }

 const logBlock=key=>`<pre class="ut-log" data-ut-log="${html(key)}">${html(u.log.key===key?u.log.text:'Loading…')}</pre>`

 function app(s,id,g,gated){
  if(!UUID.test(id))return gone(s,'App','app',true)
  const a=findApp(s,id)
  if(!a)return gone(s,'App','app',listed(s))
  const k='a:'+id,lock=!!(g||held(k)),st=str(a.status),running=expect(k,st.startsWith('running')),url=appUrl(a)
  return back(s,str(a.name)||id)+gated
   +row(html(str(a.repo)||'No repository'),html(str(a.branch))+' · '+html(state(s,k,st||'Unknown')),b(html('edit/'+id),'Edit','tune','act',off(lock))+(url?link(url,'Open'):''))
   +note(k)
   +row('Deployment',html(url?new URL(url).host:'No domain'),running?act(k,'deploy/'+id,'Redeploy','up','act',lock)+act(k,'pause/'+id,'Stop','stop','risk',lock):act(k,'deploy/'+id,'Start','start','act',lock))
   +row('Delete app','Stops the container and removes its Coolify config and volumes',act(k,'delete/'+id,'Delete','trash','risk',lock))
   +`<h2>Logs</h2>`+(g?say(s.data?'Docker paused':'MiniDev is off'):logBlock('app/'+id))
 }

 function deploy(s,g,gated){
  const list=apps(s),err=str(s.data?.coolify?.error)
  return title('Deploy',b('edit/new','New app','plus','mainact',off(g)))+gated+note('deploy')
   +(err?say(err,true):'')
   +`<h2>Coolify apps</h2>`
   +(list.length?list.map(a=>row(html(str(a.name)||a.uuid),html(str(a.repo))+' · '+html(state(s,'a:'+a.uuid,str(a.status)||'Unknown')),b(html('app/'+a.uuid),'Manage','tune','act',off(g)))).join(''):say(s.data?'No apps yet. Deploy one with New app.':'Waiting for MiniDev status.'))
   +`<h2>Tunnel routes</h2>`
   +(ZONE?ROUTES.map(([sub,to])=>{const h=`${sub}.${ZONE}`;return row(html(h),html(to),sub==='*'?'':link('https://'+h,'Open','quiet'))}).join(''):say('Zone is not configured.'))
 }

 // ---- Forms (kept across re-renders by the core while s.sub is edit/<id>) ----
 function radios(name,label,values,current,cls='',attrs=''){
  return `<fieldset class="segments ${cls}"><legend>${html(label)}</legend><div>${values.map(([v,t])=>
   `<label><input type="radio" name="${name}" value="${html(v)}" ${v===current?'checked':''} ${attrs}><span>${html(t)}</span></label>`).join('')}</div></fieldset>`
 }
 const formTail=(main,extra='')=>`<p class="formerror" role="alert"></p><div class="tail">${b('close','Cancel','','quiet')}${extra}<button class="mainact" value="${main[0]}">${main[1]}</button></div>`

 function edit(s,id,g,gated){
  if(!UUID.test(id))return gone(s,'Edit app','app',true)
  const a=findApp(s,id)
  if(listed(s)&&!a)return gone(s,'Edit app','app',true)
  const d=u.detail.get(id),name=str(a?.name)||str(d?.app?.name)||id
  if(!d||d.loading){loadDetail(id);return back(s,'Edit '+name)+gated+say('Loading settings…')}
  if(d.error)return back(s,'Edit '+name)+gated+say(d.error,true)+b(html('retry/'+id),'Try again','replay')
  const x=d.app,field=(n,label,attrs='')=>`<label>${label}<input name="${n}" value="${html(x[n])}" ${attrs}></label>`
  const packs=[...EDIT_PACKS,...(x.build_pack&&!EDIT_PACKS.includes(x.build_pack)?[x.build_pack]:[])].map(p=>[p,PACK[p]||p])
  const ek='e:'+id,lock=!!(g||held(ek))
  return back(s,'Edit '+name)+gated
   +`<form data-edit="${id}" autocomplete="off" novalidate><div class="formdata"><p class="full">${html(x.git_repository)}</p>`
   +field('subdomain',`Subdomain · .${html(ZONE)}`,'required maxlength="63" pattern="[a-z0-9]([a-z0-9\\-]*[a-z0-9])?" autocapitalize="off" spellcheck="false"')
   +field('git_branch','Branch','required maxlength="100" autocapitalize="off" spellcheck="false"')
   +radios('build_pack','Build pack',packs,x.build_pack||'railpack','full')
   +field('ports_exposes','Port','required inputmode="numeric" pattern="\\d{1,5}"')+field('base_directory','Base directory','placeholder="/"')
   +field('build_command','Build command','placeholder="Auto-detected" spellcheck="false"')+field('start_command','Start command','placeholder="Auto-detected" spellcheck="false"')
   +`<label class="full">Add or replace env vars · values are write-only<textarea rows="3" name="envText" placeholder="KEY=value" spellcheck="false" autocomplete="off" autocapitalize="off"></textarea><span class="ut-hint">A key that exists gets the new value. Never logged.</span></label></div>`
   +formTail(['redeploy','Save &amp; redeploy'],'<button class="act" value="save">Save</button>')+`</form>`
   +`<h2>Environment keys</h2>`+note(ek)
   +(d.envs.length?d.envs.map(e=>row(html(e.key),[e.is_buildtime&&'Build',e.is_runtime&&'Runtime'].filter(Boolean).join(' · ')||'Environment key',b(html(`envrm/${id}/${e.uuid}`),'Remove','','risk',off(lock)))).join(''):say('No env vars.'))
 }

 function deployForm(s,g,gated){
  const t='Deploy a GitHub repo',c=s.data?.coolify
  if(c){const p=named(c.projects),v=named(c.servers);if(listed(s)||p.length&&v.length){u.projects=p;u.servers=v}}
  if(!u.projects)return back(s,t)+gated+say(str(c?.error)||'Waiting for MiniDev status.',!!c?.error)
  if(!u.gh){loadRepos();return back(s,t)+gated+say('Loading repositories…')}
  if(!u.projects.length||!u.servers.length)return back(s,t)+gated+say(str(c?.error)||'Coolify has no project or server yet.',true)
  const gh=u.gh,on=gh.connected
  const pick=gh.repos.length?gh.repos.map(r=>`<label data-ut-name="${html((r.fullName+' '+r.description).toLowerCase())}"><input type="radio" name="gitRepository" value="${html(r.fullName)}" data-branch="${html(r.defaultBranch)}" required><span class="ut-repo">${html(r.fullName)}</span><small>${r.isPrivate?'Private':'Public'} · ${html(r.defaultBranch)}</small></label>`).join(''):''
  const repo=`<div class="repofield full">`
   +(on?radios('source','GitHub source',[['github-app','My repositories'],['public','Public URL']],'github-app')
     +`<fieldset class="ut-pickset" data-ut-source="github-app"><legend>Repository · ${html(gh.appName||'GitHub App')}</legend>`
     +(pick?`<input type="search" data-ut-search placeholder="Search ${gh.repos.length} repos" aria-label="Search repositories" autocomplete="off"><div class="ut-pick">${pick}</div><p class="ut-hint" data-ut-empty hidden>No repos match.</p>`:say('The GitHub App sees no repositories.'))
     +`</fieldset>`:`<input type="hidden" name="source" value="public">`)
   +`<label data-ut-source="public" ${on?'hidden':''}>GitHub URL<input type="url" name="gitRepository" placeholder="https://github.com/owner/repo" required pattern="https://github\\.com/[A-Za-z0-9_.\\-]+/[A-Za-z0-9_.\\-]+(\\.git)?" ${on?'disabled':''} autocapitalize="off" spellcheck="false"></label>`
   +(on?'':`<p class="ut-hint">${html(gh.error||'No GitHub App in Coolify')}: public repos only. Add one under Coolify → Sources.</p>`)
   +(on&&gh.error?say(gh.error,true):'')+`</div>`
  return back(s,t)+gated
   +`<form data-edit="new" autocomplete="off"><div class="formdata">${repo}`
   +`<label>Branch<input name="gitBranch" value="main" required maxlength="100" autocapitalize="off" spellcheck="false"></label>`
   +`<label>Subdomain · .${html(ZONE)}<input name="subdomain" required maxlength="63" pattern="[a-z0-9]([a-z0-9\\-]*[a-z0-9])?" placeholder="my-app" autocapitalize="off" spellcheck="false"></label>`
   +radios('buildPack','Build pack',DEPLOY_PACKS.map(p=>[p,PACK[p]]),'railpack','full')
   +`<label>Port<input name="portsExposes" value="3000" required inputmode="numeric" pattern="\\d{1,5}"></label>`
   +radios('serverUuid','Server',u.servers.map(x=>[x.uuid,str(x.name)||x.uuid]),u.servers[0].uuid)
   +radios('projectUuid','Project',u.projects.map(x=>[x.uuid,str(x.name)||x.uuid]),u.projects[0].uuid,'full')
   +`<label class="full">Environment variables (.env)<textarea rows="3" name="envText" placeholder="KEY=value" spellcheck="false" autocomplete="off" autocapitalize="off"></textarea><span class="ut-hint">Optional. Applied at build and runtime; never logged.</span></label></div>`
   +formTail(['deploy','Deploy'])+`</form>`
 }

 function loadDetail(id){
  if(u.detail.has(id))return
  const entry={loading:true}
  u.detail.set(id,entry)
  get(`/api/coolify/${id}`).then(r=>{
   if(u.detail.get(id)!==entry)return
   if(r.signedOut)return u.detail.delete(id)
   const d=r.data,a=d&&typeof d==='object'?d.app:null
   if(r.ok&&a&&typeof a==='object'){
    const app={name:str(a.name),git_repository:str(a.git_repository)}
    for(const k of FIELDS)app[k]=str(a[k])
    const envs=(Array.isArray(d.envs)?d.envs:[]).filter(e=>e&&UUID.test(str(e.uuid))&&typeof e.key==='string').map(e=>({uuid:e.uuid,key:e.key,is_buildtime:e.is_buildtime===true,is_runtime:e.is_runtime===true}))
    u.detail.set(id,{app,envs})
   }else u.detail.set(id,{error:str(d?.error)||r.error||'Could not load app settings'})
   if(u.s?.sub==='edit/'+id)render(u.s)
  })
 }

 function loadRepos(){
  if(u.ghLoading)return
  u.ghLoading=true
  get('/api/github/repos').then(r=>{
   u.ghLoading=false
   if(r.signedOut)return
   const d=r.ok&&r.data&&typeof r.data==='object'?r.data:null
   u.gh=d?{connected:d.connected===true,appName:str(d.appName),error:str(d.error),
    repos:(Array.isArray(d.repos)?d.repos:[]).filter(x=>x&&SLUG.test(str(x.fullName))).map(x=>({fullName:x.fullName,defaultBranch:BRANCH.test(str(x.defaultBranch))?x.defaultBranch:'main',isPrivate:x.isPrivate===true,description:str(x.description)}))}
    :{connected:false,appName:'',error:'Could not load repos',repos:[]}
   if(u.s?.sub==='edit/new')render(u.s)
  })
 }

 const fields=f=>new FormData(f)
 const formError=(f,t)=>{const p=one('.formerror',f);if(p)p.textContent=t}
 const lockForm=(f,on)=>{for(const x of many('button:not([type=button])',f))x.disabled=on}
 // Renders itself: refreshOverview never renders while a dirty form is on screen.
 function leave(s,sub){if(s.sub!==sub)return;s.sub=(s.history??=[]).pop()||null;render(s,true)}

 async function saveApp(s,f,id,redeploy){
  const k='f:'+id
  if(u.busy.has(k))return
  const g=gate(s)
  if(g)return formError(f,g+' Your draft is kept.')
  if(!findApp(s,id))return formError(f,listed(s)?'This app no longer exists.':'Coolify status is unavailable. Your draft is kept.')
  const d=u.detail.get(id)
  if(!d?.app)return formError(f,'Settings are not loaded. Go back and open Edit again.')
  const fd=fields(f),changed={}
  for(const n of FIELDS){const v=String(fd.get(n)??'');if(v!==d.app[n])changed[n]=v}
  // Only changed fields are checked and sent: an untouched custom domain, port list or compose pack stays valid.
  if(changed.subdomain!==undefined&&(!SUB.test(changed.subdomain)||RESERVED.includes(changed.subdomain)))return formError(f,'Subdomain: lowercase letters, digits, inner dashes. n8n, demo, www, mcp and x are reserved.')
  const br=changed.git_branch,port=changed.ports_exposes
  if(br!==undefined&&(!BRANCH.test(br)||br.startsWith('-')||br.includes('..')))return formError(f,'Enter a valid branch.')
  if(port!==undefined&&(!/^\d{1,5}$/.test(port)||+port<1||+port>65535))return formError(f,'Port must be 1 to 65535.')
  formError(f,'');u.busy.set(k,'Saving…');lockForm(f,true)
  const r=await call(`/api/coolify/${id}`,{...changed,envText:String(fd.get('envText')??''),redeploy},'PATCH')
  u.busy.delete(k)
  if(r.signedOut)return
  lockForm(f,false)
  if(!r.ok)return formError(f,fail(r)+' Your draft is kept.')
  const env=f.elements?.namedItem?.('envText')
  if(env)env.value=''
  u.detail.delete(id)
  u.notes.set('a:'+id,{ok:true,text:str(r.message)||'Saved.'})
  leave(u.s||s,'edit/'+id)
  await refresh(u.s||s)
 }

 async function createApp(s,f){
  if(u.busy.has('deploy'))return
  const g=gate(s)
  if(g)return formError(f,g+' Your draft is kept.')
  const fd=fields(f),v=n=>String(fd.get(n)??'').trim()
  const body={source:v('source')||'github-app',gitRepository:v('gitRepository'),gitBranch:v('gitBranch'),subdomain:v('subdomain').toLowerCase(),buildPack:v('buildPack'),portsExposes:v('portsExposes'),projectUuid:v('projectUuid'),serverUuid:v('serverUuid'),envText:String(fd.get('envText')??'')}
  if(!(body.source==='public'?PUBLIC:SLUG).test(body.gitRepository))return formError(f,body.source==='public'?'Use https://github.com/owner/repo.':'Pick a repository.')
  if(!BRANCH.test(body.gitBranch)||body.gitBranch.startsWith('-')||body.gitBranch.includes('..'))return formError(f,'Enter a valid branch.')
  if(!SUB.test(body.subdomain))return formError(f,'Subdomain: lowercase letters, digits, inner dashes.')
  if(RESERVED.includes(body.subdomain))return formError(f,`${body.subdomain}.${ZONE} is reserved by the tunnel.`)
  if(!/^\d{1,5}$/.test(body.portsExposes)||+body.portsExposes<1||+body.portsExposes>65535)return formError(f,'Port must be 1 to 65535.')
  if(!DEPLOY_PACKS.includes(body.buildPack)||!UUID.test(body.projectUuid)||!UUID.test(body.serverUuid))return formError(f,'Pick a build pack, server and project.')
  formError(f,'');u.busy.set('deploy','Deploying…');lockForm(f,true)
  const r=await call('/api/deploy',body)
  u.busy.delete('deploy')
  if(r.signedOut)return
  lockForm(f,false)
  if(!r.ok)return formError(f,fail(r)+' Your draft is kept.')
  const env=f.elements?.namedItem?.('envText')
  if(env)env.value=''
  u.notes.set('deploy',{ok:true,text:str(r.output)||'Deploying.'})
  leave(u.s||s,'edit/new')
  await refresh(u.s||s)
 }

 document.addEventListener('submit',e=>{
  const f=e.target
  if(!f?.matches?.('form[data-edit]'))return
  e.preventDefault()
  const s=u.s,id=f.dataset.edit
  if(!s)return
  if(id==='new')createApp(s,f)
  else if(UUID.test(id))saveApp(s,f,id,e.submitter?.value==='redeploy')
 })
 document.addEventListener('invalid',e=>{
  const f=e.target?.closest?.('form[data-edit]')
  if(!f)return
  e.preventDefault()
  if(e.target!==one(':invalid:not(fieldset)',f))return
  const name=e.target.closest('fieldset')?.querySelector('legend')?.textContent||e.target.labels?.[0]?.firstChild?.textContent||'Field'
  formError(f,name.trim()+' · '+e.target.validationMessage)
  e.target.focus()
 },true)
 function autoSub(f,repo){
  if(f.dataset.utSubEdited)return
  const sub=f.elements.namedItem('subdomain')
  if(sub)sub.value=slug(repo)
 }
 document.addEventListener('change',e=>{
  const t=e.target,f=t?.closest?.('form[data-edit="new"]')
  if(!f)return
  if(t.name==='source'){
   const want=t.value==='public'?'public':'github-app'
   for(const el of many('[data-ut-source]',f)){
    const on=el.dataset.utSource===want
    el.hidden=!on
    if(el.matches('fieldset'))el.disabled=!on
    else for(const i of many('input',el))i.disabled=!on
   }
   formError(f,'')
  }else if(t.name==='gitRepository'&&t.type==='radio'){
   const br=f.elements.namedItem('gitBranch')
   if(br&&t.dataset.branch)br.value=t.dataset.branch
   autoSub(f,t.value)
  }
 })
 document.addEventListener('input',e=>{
  const t=e.target,f=t?.closest?.('form[data-edit="new"]')
  if(!f)return
  if(t.name==='subdomain')f.dataset.utSubEdited='1'
  else if(t.name==='gitRepository'&&t.type==='url')autoSub(f,t.value.trim())
  else if(t.matches('[data-ut-search]')){
   const q=t.value.trim().toLowerCase()
   let n=0
   for(const l of many('.ut-pick label',f)){const show=!q||l.dataset.utName.includes(q);l.hidden=!show;n+=show}
   const empty=one('[data-ut-empty]',f)
   if(empty)empty.hidden=n>0
  }
 })
 document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target?.matches?.('[data-ut-search]'))e.preventDefault()})

 // ---- Logs: polled every 4 s while a box or app sheet is open, written in place so forms and scroll survive ----
 function logTarget(s){
  if(!s||(s.page!==1&&s.page!==2)||gate(s))return null
  const [a,v=''] =str(s.sub).split('/')
  if(a==='box'&&findBox(s,v))return {key:'box/'+v,url:`/api/containers/${encodeURIComponent(v)}/logs`}
  if(a==='app'&&findApp(s,v))return {key:'app/'+v,url:`/api/coolify/${v}/logs`}
  return null
 }
 function stopLogs(){clearInterval(u.log.timer);u.log={key:'',text:'',timer:0}}
 async function pullLogs(key,url){
  if(document.hidden)return
  const r=await get(url,true)
  if(u.log.key!==key)return
  if(r.signedOut)return stopLogs()
  const t=str(r.data).trim()
  u.log.text=(r.ok?t||'(no log lines)':t||r.error||'Could not load logs.').slice(-20000)
  const pre=many('pre[data-ut-log]').find(p=>p.dataset.utLog===key)
  if(!pre)return
  const end=pre.scrollHeight-pre.scrollTop-pre.clientHeight<24
  pre.textContent=u.log.text
  if(end)pre.scrollTop=pre.scrollHeight
 }
 function syncLogs(s){
  const t=logTarget(s)
  if(t?.key!==u.log.key){
   stopLogs()
   if(!t)return
   u.log={key:t.key,text:'Loading…',top:0,end:true,timer:setInterval(()=>{
    if(logTarget(u.s)?.key!==t.key)return stopLogs()
    pullLogs(t.key,t.url)
   },4000)}
   pullLogs(t.key,t.url)
  }
  // A re-render builds a fresh <pre>: put the reader back where they were, or at the tail.
  const pre=many('pre[data-ut-log]').find(p=>p.dataset.utLog===u.log.key)
  if(pre)pre.scrollTop=u.log.end?pre.scrollHeight:u.log.top
 }
 document.addEventListener('scroll',e=>{
  const p=e.target
  if(p?.classList?.contains('ut-pick')){u.pick=p.scrollTop;return}
  if(p?.dataset?.utLog!==u.log.key||!p.isConnected)return
  u.log.top=p.scrollTop;u.log.end=p.scrollHeight-p.scrollTop-p.clientHeight<24
 },true)

 function utilities(s){
  u.s=s;css()
  const [a,v='']=str(s.sub).split('/'),g=gate(s)
  const gated=g?`<p role="status">${html(g)}</p>${b('home','Computers','left')}`:''
  let body
  try{
   body=a==='log'?backupLog(s):a==='swap'?swap(s,g):a==='box'?box(s,v,g):a==='app'?app(s,v,g,gated)
    :a==='edit'?(v==='new'?deployForm(s,g,gated):edit(s,v,g,gated)):s.page===1?services(s,g,gated):deploy(s,g,gated)
  }catch{body=back(s,'Unavailable')+say('This view could not be shown.',true)}
  queueMicrotask(()=>{
   syncLogs(s)
   const pick=one('.ut-pick')
   if(pick)pick.scrollTop=u.pick
  })
  return `<div class="sheet">${body}</div>`
 }

 function utilityAction(s,code,button,confirmed){
  u.s=s
  const [op,v='',w='']=str(code).split('/'),path=s.history??=[]
  const open=next=>{if(s.sub===next){s.sub=path.pop()||null}else{path.push(s.sub||null);s.sub=next}render(s,true)}
  const g=gate(s)
  switch(op){
  case 'back':case 'close':s.sub=path.pop()||null;return render(s,true)
  case 'log':case 'swap':return open(op)
  case 'box':if(NAME.test(v))open('box/'+v);return
  case 'app':if(UUID.test(v)&&!g)open('app/'+v);return
  case 'edit':
   if(g)return
   if(v==='new'){if(!u.ghLoading)u.gh=null;u.pick=0;return open('edit/new')}
   if(UUID.test(v)&&findApp(s,v)){u.detail.delete(v);open('edit/'+v)}
   return
  case 'retry':if(UUID.test(v)){u.detail.delete(v);render(s)}return
  case 'all':u.all=!u.all;return render(s)
  case 'stack':case 'dest':u.swap[op]=v==='1'?1:0;return render(s)
  case 'swapmode':u.swap.dry=v!=='1';return render(s)
  case 'refresh':
   if(u.busy.has('refresh'))return
   u.busy.set('refresh','Refreshing…');if(s.page===1)loadCap(true);render(s)
   return refresh(s).finally(()=>{u.busy.delete('refresh');render(u.s||s)})
  case 'backup':
   if(!ready(s)||held('backup'))return
   return task(s,'backup','Backing up…',()=>call('/api/backup'),'Backup complete',null,'backup')
  case 'capbuild':
   if(g||held('cap'))return
   return task(s,'cap','Triggering…',()=>call('/api/cap-fork'),'Build triggered',()=>loadCap(true),'capbuild')
  case 'move':{
   const {stack,dest,dry}=u.swap,label=`${STACK_NAMES[stack]} to ${PCS[dest]}`
   if(g||held('swap')||(!dry&&!ready(s)))return
   if(!dry&&!confirmed)return armControl(button,'Swap?','Move '+label)
   return task(s,'swap',dry?'Checking…':'Moving '+label+'…',()=>call('/api/swap',{stack:STACKS[stack],direction:dest?'to-dev':'to-minidev',dryRun:dry}),(dry?'Dry run passed: ':'Moved ')+label,null,'move')
  }
  case 'start':case 'restart':case 'halt':{
   const c=NAME.test(v)&&findBox(s,v),k='c:'+v
   if(!c||g||held(k))return
   if(op==='halt'){
    if(CORE.includes(v)||c.state!=='running')return
    if(!confirmed)return armControl(button,'Stop?','Stop '+v)
   }
   const act=op==='halt'?'stop':op
   return task(s,k,{start:'Starting…',restart:'Restarting…',stop:'Stopping…'}[act],()=>call(`/api/containers/${encodeURIComponent(v)}/${act}`),{start:'Started',restart:'Restarted',stop:'Stopped'}[act],null,code)
  }
  case 'deploy':case 'pause':case 'delete':{
   const a=UUID.test(v)&&findApp(s,v),k='a:'+v
   if(!a||g||held(k))return
   const name=str(a.name)||v
   if(op==='delete'){
    if(!confirmed)return armControl(button,'Delete?','Delete '+name+'. Stops the container and removes its Coolify config and volumes.')
    return task(s,k,'Deleting…',()=>call(`/api/coolify/${v}`,{},'DELETE'),'Deleted '+name,()=>{
     const st=u.s||s
     if(st.sub==='app/'+v||st.sub==='edit/'+v){st.sub=null;(st.history??=[]).length=0}
     u.notes.set('deploy',{ok:true,text:'Deleted '+name})
    },code)
   }
   return op==='pause'
    ?task(s,k,'Stopping…',()=>call(`/api/coolify/${v}/stop`),'Stopped',null,code)
    :task(s,k,'Deploying…',()=>call(`/api/coolify/${v}/start`),'Deployment requested',null,code)
  }
  case 'envrm':{
   const d=UUID.test(v)&&u.detail.get(v),e=d?.envs?.find(x=>x.uuid===w),k='e:'+v
   if(!e||g||held(k)||!findApp(s,v))return
   if(!confirmed)return armControl(button,'Remove?','Remove '+e.key)
   u.busy.set(k,'Removing…');u.notes.delete(k);keep(s)
   return call(`/api/coolify/${v}/envs/${w}`,{},'DELETE').then(r=>{
    u.busy.delete(k)
    if(r.signedOut)return
    if(r.ok&&u.detail.get(v)===d)d.envs=d.envs.filter(x=>x.key!==e.key)
    u.notes.set(k,{ok:r.ok,text:r.ok?'Removed '+e.key:fail(r)})
    keep(u.s||s)
   })
  }
  default:return
  }
 }

 return {utilities,utilityAction,formatBackupStatus}
})()
