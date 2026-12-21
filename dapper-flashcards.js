/* Dapper Flashcards. Copyright (C) 2026 Coleman Nielsen
   SPDX-License-Identifier: GPL-3.0-or-later  (see LICENSE; name and logo excluded, see NOTICE) */
(()=>{
const KEY='dapper-flashcards-v1',GAP=[0,1,3,7,16,35],PAGE=40,$=id=>document.getElementById(id);
// Card: f front, b back, h hint, x box (0 = never studied), d date it is next due (YYYY-MM-DD).
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const day=(n=0)=>{const t=new Date();t.setDate(t.getDate()+n);return t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-'+String(t.getDate()).padStart(2,'0')};
const pl=(n,w)=>n+' '+w+(n==1?'':'s');
const card=(f,b,h='')=>({f,b,h,x:0,d:''});
const AMINO=`Alanine|A, Ala|Nonpolar|71.0371
Arginine|R, Arg|Basic|156.1011
Asparagine|N, Asn|Polar, uncharged|114.0429
Aspartic acid|D, Asp|Acidic|115.0269
Cysteine|C, Cys|Contains a thiol|103.0092
Glutamic acid|E, Glu|Acidic|129.0426
Glutamine|Q, Gln|Polar, uncharged|128.0586
Glycine|G, Gly|Side chain is a single hydrogen|57.0215
Histidine|H, His|Basic, imidazole ring|137.0589
Isoleucine|I, Ile|Nonpolar, branched|113.0841
Leucine|L, Leu|Nonpolar, branched|113.0841
Lysine|K, Lys|Basic|128.0950
Methionine|M, Met|Nonpolar, contains sulfur|131.0405
Phenylalanine|F, Phe|Aromatic|147.0684
Proline|P, Pro|Side chain loops back to the backbone|97.0528
Serine|S, Ser|Polar, hydroxyl group|87.0320
Threonine|T, Thr|Polar, hydroxyl group|101.0477
Tryptophan|W, Trp|Aromatic, largest side chain|186.0793
Tyrosine|Y, Tyr|Aromatic, hydroxyl group|163.0633
Valine|V, Val|Nonpolar, branched|99.0684`;
const sample=()=>({id:'dapper-amino-acids',name:'Amino acids',about:'The 20 standard amino acids: codes, side chains and residue masses.',cards:AMINO.split('\n').map(l=>{const[n,c,s,m]=l.split('|');return card(n,'**'+c+'**\n'+m+' Da',s)})});
/* ---- pictures ----
   Kept as blobs in IndexedDB, since localStorage is too small for them. The id is a hash of the bytes, so the same
   picture is stored once however many cards use it. Card text points to one as ![label](img:id). */
const IMG=/\(img:([\w.-]+)\)/g,TYPES=['image/png','image/jpeg','image/gif','image/webp'],pics=new Map();
const db=new Promise((yes,no)=>{const r=indexedDB.open('dapper-flashcards',1);r.onupgradeneeded=()=>r.result.createObjectStore('img');r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error)});db.catch(()=>{});
const tx=async(mode,f)=>{const t=(await db).transaction('img',mode),r=f(t.objectStore('img'));return new Promise((yes,no)=>{t.oncomplete=()=>yes(r&&r.result);t.onerror=t.onabort=()=>no(t.error)})};
const refs=ds=>new Set(ds.flatMap(d=>d.cards.flatMap(c=>[...(c.f+c.b+c.h).matchAll(IMG)].map(m=>m[1]))));
const hold=(id,b)=>{if(!pics.has(id))pics.set(id,{b,u:URL.createObjectURL(b)})};
async function keepPic(b){
 let id;try{id=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer()))].slice(0,10).map(x=>x.toString(16).padStart(2,'0')).join('')}catch(e){id=uid()}
 hold(id,b);try{await tx('readwrite',s=>s.put({b,t:Date.now()},id))}catch(e){say('This browser could not store that picture. It will be gone when you close the page unless you save the deck to a .xml file.',[],1)}
 return id}
async function loadPics(tidy){
 try{const[k,v]=await Promise.all([tx('readonly',s=>s.getAllKeys()),tx('readonly',s=>s.getAll())]),used=refs(S.decks),old=[];
  k.forEach((id,i)=>{if(tidy&&!used.has(id)&&Date.now()-v[i].t>864e5)old.push(id);else hold(id,v[i].b)});
  if(old.length)tx('readwrite',s=>{old.forEach(id=>s.delete(id))}).catch(()=>{});
  if(k.length){study();list()}}catch(e){}}
// Uploads are redrawn at a sensible size. That also drops the location data phones put in photos.
async function shrink(file){
 if(file.type=='image/gif'&&file.size<3e6)return file;
 const u=URL.createObjectURL(file),im=new Image();
 try{im.src=u;await im.decode();const svg=/svg/.test(file.type),w=im.naturalWidth||800,h=im.naturalHeight||600,k=svg?1200/Math.max(w,h):Math.min(1,1400/Math.max(w,h));
  const cv=document.createElement('canvas'),g=cv.getContext('2d');cv.width=Math.max(1,Math.round(w*k));cv.height=Math.max(1,Math.round(h*k));
  const out=(t,q)=>new Promise(r=>cv.toBlob(r,t,q)),jpg=()=>{g.globalCompositeOperation='source-over';g.fillStyle='#fff';g.fillRect(0,0,cv.width,cv.height);g.drawImage(im,0,0,cv.width,cv.height);return out('image/jpeg',.86)};
  if(file.type=='image/jpeg')return await jpg();
  g.drawImage(im,0,0,cv.width,cv.height);const p=await out('image/png');if(p.size<5e5)return p;const j=await jpg();return j.size<p.size/2?j:p;
 }finally{URL.revokeObjectURL(u)}}
async function insert(t,files){
 for(const f of files){try{const id=await keepPic(await shrink(f)),s=t.selectionStart??t.value.length,a=t.value.slice(0,s),label=f.name.replace(/\.\w+$/,'').replace(/[^\p{L}\p{N} -]+/gu,' ').trim()||'picture';
   t.setRangeText((a&&!a.endsWith('\n')?'\n':'')+'!['+label+'](img:'+id+')',s,t.selectionEnd??s,'end');t.dispatchEvent(new Event('input',{bubbles:true}));t.focus()}
  catch(e){say(f.name+' could not be opened as a picture. Try a PNG or JPEG copy.',[],1)}}}
const b64=b=>new Promise((yes,no)=>{const r=new FileReader();r.onload=()=>yes(r.result.slice(r.result.indexOf(',')+1));r.onerror=no;r.readAsDataURL(b)});
let into=null;
const pick='<button type="button" class="pic">Add picture</button>';
document.addEventListener('click',e=>{const b=e.target.closest('.pic');if(b){into=b.parentNode.querySelector('textarea');$('imgIn').click()}});
$('imgIn').onchange=e=>{const f=[...e.target.files];e.target.value='';if(into&&f.length)insert(into,f)};
const boxOf=e=>e.target.closest?.('.trio textarea'),isPic=f=>f.type.startsWith('image/');
document.addEventListener('paste',e=>{const t=boxOf(e),f=[...(e.clipboardData?.files||[])].filter(isPic);if(t&&f.length&&!e.clipboardData.types.includes('text/plain')){e.preventDefault();insert(t,f)}});

/* ---- Markdown ----
   Text is escaped before any formatting is added, so a deck from someone else cannot run code on this page. */
function inline(s){
 const keep=[],put=h=>'\u0001'+(keep.push(h)-1)+'\u0002';
 const go=t=>t.replace(/\*\*\*(?=\S)(.+?\S|\S)\*\*\*/g,'<b><i>$1</i></b>').replace(/\*\*(?=\S)(.*?\S)\*\*/g,'<b>$1</b>').replace(/(^|[^\w])__(?=\S)(.*?\S)__(?!\w)/g,'$1<b>$2</b>')
  .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g,'<i>$1</i>').replace(/(^|[^\w])_(?=[^\s_])(.*?[^\s_])_(?!\w)/g,'$1<i>$2</i>')
  .replace(/~~(?=\S)(.*?\S)~~/g,'<s>$1</s>').replace(/~([^\s~]+)~/g,'<sub>$1</sub>').replace(/\^([^\s^]+)\^/g,'<sup>$1</sup>');
 s=String(s).replace(/[\u0001\u0002]/g,'').replace(/(`+)([^`]|[^`].*?[^`])\1(?!`)/g,(_,q,c)=>put('<code>'+esc(c.trim()||c)+'</code>')).replace(/\\([\\`*_~^#|![\]().>+-])/g,(_,c)=>put(esc(c)));
 s=esc(s).replace(/!\[([^\]]*)\]\(((?:https:\/\/|data:image\/(?:png|jpeg|gif|webp);base64,)[^\s()]+)\)/g,(_,a,u)=>put('<img alt="'+a.replace(/[\u0001\u0002]/g,'')+'" src="'+u+'" referrerpolicy="no-referrer">'))
  .replace(/!\[([^\]]*)\]\(img:([\w.-]+)\)/g,(_,a,id)=>{const p=pics.get(id);a=a.replace(/[\u0001\u0002]/g,'');return put(p?'<img alt="'+a+'" src="'+p.u+'">':'<span class="lost">Picture missing'+(a?': '+a:'')+'</span>')})
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)/g,(_,t,u)=>put('<a href="'+u+'" target="_blank" rel="noopener noreferrer">')+t+put('</a>'));
 s=go(s);
 for(let n=0;n<4&&s.includes('\u0001');n++)s=s.replace(/\u0001(\d+)\u0002/g,(_,i)=>keep[i]??'');
 return s}
const LI=/^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/,FENCE=/^\s*```/,HEAD=/^(#{1,6})\s+(.*?)\s*#*$/,RULE=/^\s*([-*_])(\s*\1){2,}\s*$/,DASH=/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cells=l=>l.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(x=>x.trim().replace(/\\\|/g,'|'));
function blocks(ls){
 let o='',i=0;const table=i=>ls[i].includes('|')&&i+1<ls.length&&ls[i+1].includes('-')&&DASH.test(ls[i+1])&&cells(ls[i]).length==cells(ls[i+1]).length;
 const starts=i=>FENCE.test(ls[i])||HEAD.test(ls[i])||RULE.test(ls[i])||/^\s*>/.test(ls[i])||LI.test(ls[i])||table(i);
 while(i<ls.length){const l=ls[i];let m;
  if(!l.trim())i++;
  else if(FENCE.test(l)){const b=[];i++;while(i<ls.length&&!FENCE.test(ls[i]))b.push(ls[i++]);i++;o+='<pre><code>'+esc(b.join('\n'))+'</code></pre>'}
  else if(m=HEAD.exec(l)){o+='<p class="h'+Math.min(3,m[1].length)+'">'+inline(m[2])+'</p>';i++}
  else if(RULE.test(l)){o+='<hr>';i++}
  else if(/^\s*>/.test(l)){const b=[];while(i<ls.length&&/^\s*>/.test(ls[i]))b.push(ls[i++].replace(/^\s*> ?/,''));o+='<blockquote>'+blocks(b)+'</blockquote>'}
  else if(table(i)){const al=cells(ls[i+1]).map(c=>/^:.*:$/.test(c)?'center':/:$/.test(c)?'right':'left'),row=(l,t)=>{const c=cells(l);return'<tr>'+al.map((a,k)=>'<'+t+' style="text-align:'+a+'">'+inline(c[k]||'')+'</'+t+'>').join('')+'</tr>'};
   o+='<table><thead>'+row(l,'th')+'</thead><tbody>';i+=2;while(i<ls.length&&ls[i].includes('|'))o+=row(ls[i++],'td');o+='</tbody></table>'}
  else if(m=LI.exec(l)){const ind=m[1].length,num=/\d/.test(m[2]);o+=num?'<ol start="'+parseInt(m[2])+'">':'<ul>';
   while(i<ls.length&&(m=LI.exec(ls[i]))&&m[1].length>=ind&&/\d/.test(m[2])==num&&!RULE.test(ls[i])){
    const b=[m[3]],mine=m[1].length;i++;
    while(i<ls.length){const n=ls[i];if(!n.trim()){if(i+1<ls.length&&/^\s/.test(ls[i+1])&&ls[i+1].search(/\S/)>mine){b.push('');i++;continue}break}if(n.search(/\S/)<=mine)break;b.push(n.slice(Math.min(n.search(/\S/),mine+m[2].length+1)));i++}
    const loose=b.length>1&&(b.findIndex((x,k)=>k&&(!x.trim()||LI.test(x)||FENCE.test(x))));
    o+='<li>'+(loose>0?b.slice(0,loose).map(inline).join('<br>')+blocks(b.slice(loose)):b.map(inline).join('<br>'))+'</li>';
    if(i<ls.length&&!ls[i].trim()&&i+1<ls.length&&LI.test(ls[i+1]))i++;
   }
   o+=num?'</ol>':'</ul>'}
  else{const b=[l];i++;while(i<ls.length&&ls[i].trim()&&!starts(i))b.push(ls[i++]);o+='<p>'+b.map(x=>inline(x.trim())).join('<br>')+'</p>'}
 }
 return o}
const md=s=>blocks(String(s).replace(/\r\n?/g,'\n').replace(/\t/g,'    ').split('\n'));
const read=()=>{try{const j=JSON.parse(localStorage.getItem(KEY));if(j&&Array.isArray(j.decks)&&j.decks.length)return j}catch(e){}return null};
let S=read()||{decks:[sample()],sel:0},ses,undo=null,pend=null,page=0;
S.opt=Object.assign({side:'f',cap:20,shuf:true,prog:false},S.opt);
const D=()=>S.decks[S.sel]||S.decks[S.sel=0];
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){say('This browser could not save your changes. Save your decks to .xml files before you close the page.',[],1)}};

/* ---- message bar ---- */
let acts=[];
function say(t,a=[],bad=0){acts=a;const m=$('msg');m.hidden=!t;m.className='msg'+(bad?' bad':'');m.innerHTML='<p>'+esc(t)+'</p>'+a.concat([['Dismiss']]).map((x,i)=>'<button type="button" data-i="'+i+'">'+esc(x[0])+'</button>').join('')}
$('msg').onclick=e=>{const b=e.target.closest('button');if(!b)return;const a=acts[b.dataset.i];pend=null;say('');if(a)a[1]()};
const snap=()=>{undo=JSON.stringify([S.decks,S.sel])};
const undoable=t=>say(t,[['Undo',()=>{if(!undo)return;[S.decks,S.sel]=JSON.parse(undo);undo=null;save();start();all()}]]);
// Any later change makes the saved snapshot out of date, so its Undo button goes away.
const touch=()=>{if(undo){undo=null;if(acts[0]&&acts[0][0]=='Undo')say('')}};

/* ---- study ---- */
const ok=c=>c.f.trim()&&c.b.trim(),due=c=>!c.x||c.d<=day();
const mix=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
function start(mode='due',list){
 let q=list||D().cards.filter(ok);
 if(mode=='due'){q=q.filter(due);const o=S.opt.shuf?mix(q.slice()):q;let p=[...o.filter(c=>c.x),...o.filter(c=>!c.x)];if(+S.opt.cap)p=p.slice(0,+S.opt.cap);q=S.opt.shuf?mix(p):D().cards.filter(c=>p.includes(c))}
 else if(S.opt.shuf)q=mix(q.slice());
 ses={mode,q,total:q.length,done:0,miss:new Set(),hist:[],on:false};face();
}
const face=()=>{ses.on=false;ses.hint=false;ses.side=S.opt.side=='m'?(Math.random()<.5?'f':'b'):S.opt.side};
function grade(good){
 const c=ses.q[0];if(!c||!ses.on)return;touch();
 ses.hist.push({c,x:c.x,d:c.d,q:ses.q.slice(),m:new Set(ses.miss),done:ses.done,side:ses.side});if(ses.hist.length>50)ses.hist.shift();
 ses.q.shift();
 if(good){
  if(ses.miss.has(c)){c.x=1;c.d=day(1)}
  else if(due(c)){c.x=Math.min(5,c.x+1);c.d=day(GAP[c.x])}
  ses.done++;
 }else{ses.miss.add(c);c.x=1;c.d=day();ses.q.splice(Math.min(4,ses.q.length),0,c)}
 save();face();study();decks();
}
function back(){const h=ses.hist.pop();if(!h)return;touch();Object.assign(h.c,{x:h.x,d:h.d});ses.q=h.q;ses.miss=h.m;ses.done=h.done;ses.on=false;ses.hint=false;ses.side=h.side;save();study();decks()}
const TIE='<svg class="tie" viewBox="0 0 72 34" aria-hidden="true"><path d="M31 12 6 1Q1 0 1 6v22q0 6 5 5l25-11zM41 12 66 1q5-1 5 5v22q0 6-5 5L41 22z"/><rect class="k" x="29" y="9" width="14" height="16" rx="4"/></svg>';
const txt=s=>{const n=s.replace(/\]\([^)]*\)/g,'').length;return'<div class="txt'+(n>220||s.split('\n').length>7?' l':n>60||/^\s*([-*+] |\d+[.)] |#|>|\||```|!\[)/m.test(s)?' m':'')+'"><div class="md">'+md(s)+'</div></div>'};
function flip(){if(!ses.q.length)return;ses.on=!ses.on;const f=$('flip');f.classList.toggle('on',ses.on);sides();foot();f.focus({preventScroll:true})}
function sides(){const f=$('flip'),[a,z]=f.querySelectorAll('.face');a.inert=ses.on;z.inert=!ses.on}
function foot(){
 const c=ses.q[0];
 $('answers').innerHTML=ses.on?'<button type="button" data-a="miss">Missed it</button><button type="button" class="got" data-a="got">Got it</button>'
  :(c.h&&!ses.hint?'<button type="button" data-a="hint">Hint</button><button type="button" class="got" data-a="flip">Show answer</button>':'<button type="button" class="got wide" data-a="flip">Show answer</button>');
 $('hint').innerHTML=c.h&&(ses.on||ses.hint)?'<b>Hint</b>'+md(c.h):'';
}
function study(){
 const c=ses.q[0],cs=D().cards,good=cs.filter(ok),st=$('stage'),had=st.contains(document.activeElement);
 $('deckTitle').textContent=D().name||'Untitled deck';
 $('back1').disabled=!ses.hist.length;
 $('prog').style.width=(ses.total?ses.done/ses.total*100:0)+'%';
 const n=[['Due now',good.filter(c=>c.x&&due(c)).length],['Not studied yet',good.filter(c=>!c.x).length],['Learning',good.filter(c=>c.x&&c.x<4).length],['Know well',good.filter(c=>c.x>3).length]];
 $('stats').innerHTML=n.map(([k,v])=>'<div class="stat"><span>'+k+'</span><b>'+v+'</b></div>').join('');
 if(c){
  const a=ses.side=='b'?c.b:c.f,z=ses.side=='b'?c.f:c.b;
  $('status').textContent=ses.done+' of '+ses.total+' done'+(ses.miss.has(c)?', second look':'');
  st.innerHTML='<div class="flip" id="flip" tabindex="-1"><div class="turn"><div class="face a">'+TIE+txt(a)+'<span class="cue">Tap to flip</span></div><div class="face z">'+TIE+txt(z)+'<span class="cue">Did you know it?</span></div></div></div><div class="hint md" id="hint"></div><div class="answers" id="answers"></div>';
  if(ses.on)$('flip').classList.add('on');
  sides();foot();if(had)$('flip').focus({preventScroll:true});return;
 }
 let h,p,b=[];
 const left=good.filter(due).length,next=good.filter(c=>c.x&&!due(c)).map(c=>c.d).sort()[0];
 const when=next?new Date(next+'T12:00').toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'}):'';
 if(!good.length){h='This deck is empty';p='Add a card with a front and a back below, or load a deck from a .xml file.'}
 else if(ses.total){h='Round finished';const f=ses.total-ses.miss.size;p='You got '+f+' of '+ses.total+' on the first try.'+(left?' '+pl(left,'card')+' still waiting.':when?' The next review is '+when+'.':'')}
 else{h='All caught up';p='The next review is '+when+'.'}
 if(good.length){if(left)b.push(['due','Study the next round']);if(ses.miss.size)b.push(['missed','Go over the '+ses.miss.size+' you missed']);b.push(['all','Go through all '+pl(good.length,'card')])}
 $('status').textContent=D().about||pl(good.length,'card');
 st.innerHTML='<div class="done"><h3>'+h+'</h3><p>'+esc(p)+'</p><div class="actions">'+b.map(([k,t],i)=>'<button type="button" data-a="'+k+'"'+(i?'':' class="pri"')+'>'+t+'</button>').join('')+'</div></div>';
 if(had)st.querySelector('button')?.focus({preventScroll:true});
}
$('stage').onclick=e=>{if(e.target.closest('a'))return;const b=e.target.closest('button');if(!b){if(e.target.closest('#flip')&&!String(getSelection()))flip();return}const a=b.dataset.a;
 if(a=='flip')flip();else if(a=='hint'){ses.hint=true;foot();$('flip').focus({preventScroll:true})}else if(a=='miss')grade(false);else if(a=='got')grade(true);
 else{start(a,a=='missed'?[...ses.miss]:undefined);study()}};
$('back1').onclick=back;
addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey||e.altKey||e.repeat||e.target.closest?.('input,textarea,select'))return;
 if(e.key==' '){if(e.target.closest?.('button,summary,a'))return;e.preventDefault();flip()}
 else if(e.key=='1')grade(false);else if(e.key=='2')grade(true);else if(e.key=='u'||e.key=='U')back()});

/* ---- decks ---- */
function decks(){$('decks').innerHTML=S.decks.map((d,i)=>{const n=d.cards.filter(c=>ok(c)&&due(c)).length;return'<button type="button" data-i="'+i+'" aria-pressed="'+(i==S.sel)+'"><span>'+esc(d.name||'Untitled deck')+'<small>'+pl(d.cards.length,'card')+'</small></span>'+(n?'<b>'+n+' to study</b>':'')+'</button>'}).join('')}
$('decks').onclick=e=>{const b=e.target.closest('button');if(!b)return;const i=+b.dataset.i;S.sel=i;page=0;$('find').value='';save();start();all();$('decks').children[i].focus({preventScroll:true})};
$('addDeck').onclick=()=>{touch();S.decks.push({id:uid(),name:'New deck',about:'',cards:[]});S.sel=S.decks.length-1;page=0;$('find').value='';save();start();all();$('dName').focus();$('dName').select()};
$('rmDeck').onclick=()=>{snap();const n=D().name;S.decks.splice(S.sel,1);if(!S.decks.length)S.decks.push({id:uid(),name:'New deck',about:'',cards:[]});S.sel=Math.max(0,Math.min(S.sel,S.decks.length-1));page=0;save();start();all();undoable('Deleted the deck "'+n+'".')};
$('resetProg').onclick=()=>{snap();D().cards.forEach(c=>{c.x=0;c.d=''});save();start();all();undoable('Progress for "'+D().name+'" is back to the start.')};
$('dName').oninput=e=>{touch();D().name=e.target.value;save();decks();$('deckTitle').textContent=D().name||'Untitled deck'};
$('dAbout').oninput=e=>{touch();D().about=e.target.value;save()};

/* ---- cards ---- */
const L={f:'Front',b:'Back',h:'Hint'};
const open=new WeakSet(),shot=(c,k)=>c[k].trim()?md(c[k]):'';
const state=c=>!ok(c)?['Needs a front and a back before you can study it',1]:!c.x?['Not studied yet']:['Box '+c.x+' of 5, '+(due(c)?'due now':'due '+new Date(c.d+'T12:00').toLocaleDateString(undefined,{month:'short',day:'numeric'}))];
function list(){
 const q=$('find').value.trim().toLowerCase(),r=D().cards.map((c,i)=>[c,i]).filter(([c])=>!q||(c.f+'\n'+c.b+'\n'+c.h).toLowerCase().includes(q)),n=Math.max(1,Math.ceil(r.length/PAGE));page=Math.min(page,n-1);
 $('list').innerHTML=r.slice(page*PAGE,(page+1)*PAGE).map(([c,i])=>{const s=state(c);return'<div class="item" data-i="'+i+'"><div class="trio">'+['f','b','h'].map(k=>open.has(c)?'<div><label>'+L[k]+'<textarea rows="3" data-k="'+k+'">\n'+esc(c[k])+'</textarea></label>'+pick+'<div class="md shot">'+shot(c,k)+'</div></div>':'<div class="md">'+(k=='h'&&c.h?'<b class="tag">Hint</b>':'')+shot(c,k)+'</div>').join('')+'</div><div class="itemfoot"><span class="note'+(s[1]?' warn':'')+'">'+s[0]+'</span><div class="actions"><button type="button" data-e="1">'+(open.has(c)?'Done':'Edit')+'</button><button type="button" class="x">Delete</button></div></div></div>'}).join('')||(q?'<p class="note">No cards match that search.</p>':'');
 $('pager').innerHTML=n>1?'<button type="button" data-p="-1"'+(page?'':' disabled')+'>Previous</button><span class="note">Page '+(page+1)+' of '+n+'</span><button type="button" data-p="1"'+(page<n-1?'':' disabled')+'>Next</button>':'';
}
$('find').oninput=()=>{page=0;list()};
$('pager').onclick=e=>{const p=e.target.dataset.p;if(p){page+=+p;list();$('find').scrollIntoView({block:'start'})}};
$('list').oninput=e=>{const k=e.target.dataset.k,r=e.target.closest('.item');if(!k)return;touch();const c=D().cards[r.dataset.i];c[k]=e.target.value;save();e.target.closest('label').parentNode.querySelector('.shot').innerHTML=shot(c,k);
 const s=state(c),n=r.querySelector('.itemfoot .note');n.textContent=s[0];n.classList.toggle('warn',!!s[1]);
 if(!ok(c)&&ses.q.includes(c))drop(c);else if(ok(c)&&!ses.total)start();study();decks()};
$('list').onclick=e=>{const b=e.target.closest('button');if(!b||b.classList.contains('pic'))return;const i=+b.closest('.item').dataset.i,t=D().cards[i];if(b.dataset.e){open.has(t)?open.delete(t):open.add(t);list();const r=$('list').querySelector('[data-i="'+i+'"]');(r?.querySelector('textarea')||r?.querySelector('button'))?.focus();return}snap();const [c]=D().cards.splice(i,1);drop(c);save();all();undoable('Deleted the card "'+c.f.slice(0,60)+'".')};
function drop(c){const cur=ses.q[0]==c;if(ses.q.includes(c))ses.total--;ses.q=ses.q.filter(x=>x!=c);ses.miss.delete(c);ses.hist=[];if(cur)face()}
// Refresh the round for new cards only when nothing has been answered yet.
const fresh=()=>{if(!ses.done&&!ses.miss.size&&!ses.on||!ses.q.length)start()};
$('addForm').onsubmit=e=>{e.preventDefault();const[f,b,h]=['nF','nB','nH'].map(i=>$(i).value.trim());if(!f||!b){$(f?'nB':'nF').focus();return}
 touch();D().cards.push(card(f,b,h));['nF','nB','nH'].forEach(i=>{$(i).value='';$(i+'p').innerHTML=''});page=1e9;save();fresh();all();$('nF').focus()};
$('addForm').oninput=e=>{$(e.target.id+'p').innerHTML=e.target.value.trim()?md(e.target.value):''};
$('addForm').onkeydown=e=>{if(e.key=='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();$('addForm').requestSubmit()}};
// Spreadsheet cells that hold a line break or a quote arrive wrapped in quotes.
function rows(t){
 t=t.replace(/\r\n?/g,'\n');if(!t.includes('\t'))return t.split('\n').map(l=>l.split('|'));
 const out=[];let r=[],v='',q=false;
 for(let i=0;i<t.length;i++){const c=t[i];if(q){if(c=='"'){if(t[i+1]=='"'){v+='"';i++}else q=false}else v+=c}else if(c=='"'&&!v&&/"\s*(\t|\n|$)/.test(t.slice(i+1)))q=true;else if(c=='\t'){r.push(v);v=''}else if(c=='\n'){r.push(v);out.push(r);r=[];v=''}else v+=c}
 r.push(v);out.push(r);return out}
$('bulkAdd').onclick=()=>{const r=rows($('bulk').value).map(a=>a.map(x=>x.trim())).filter(a=>a.some(x=>x)),g=r.filter(a=>a[0]&&a[1]),bad=r.length-g.length;
 if(g.length){touch();D().cards.push(...g.map(a=>card(a[0],a[1],a[2]||'')));$('bulk').value='';page=1e9;save();fresh();all()}
 $('bulkNote').textContent=g.length?'Added '+pl(g.length,'card')+'.'+(bad?' Skipped '+pl(bad,'line')+' with no back.':''):'No cards found. Each line needs a front and a back.'};

/* ---- .xml files ---- */
// Characters that XML 1.0 does not allow are left out, so a saved file always opens again.
const xe=s=>esc(String(s??'').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,''));
// XML is text, so each picture is written as base64 inside its deck.
const toXml=(ds,prog,art)=>'<?xml version="1.0" encoding="UTF-8"?>\n<dapperFlashcards version="1" format="markdown">\n'+ds.map(d=>' <deck id="'+xe(d.id)+'" name="'+xe(d.name)+'">\n'+(d.about?'  <description>'+xe(d.about)+'</description>\n':'')+[...refs([d])].filter(i=>art.has(i)).map(i=>'  <image id="'+i+'" type="'+pics.get(i).b.type+'" encoding="base64">'+art.get(i)+'</image>\n').join('')+d.cards.map(c=>'  <card'+(prog&&c.x?' box="'+c.x+'" due="'+xe(c.d)+'"':'')+'>\n   <front>'+xe(c.f)+'</front>\n   <back>'+xe(c.b)+'</back>\n'+(c.h?'   <hint>'+xe(c.h)+'</hint>\n':'')+'  </card>\n').join('')+' </deck>\n').join('')+'</dapperFlashcards>\n';
function fromXml(t){
 const x=new DOMParser().parseFromString(t.replace(/^\uFEFF/,''),'application/xml'),root=x.documentElement;
 if(x.querySelector('parsererror'))throw Error('it is not valid XML');
 if(root.nodeName!='dapperFlashcards')throw Error('it is not a Dapper Flashcards deck');
 const kids=(n,k)=>[...n.children].filter(e=>e.nodeName==k),get=(n,k)=>(kids(n,k)[0]?.textContent||'').trim();
 const out=kids(root,'deck').map(d=>({id:d.getAttribute('id')||'',name:(d.getAttribute('name')||'Untitled deck').trim(),about:get(d,'description'),pics:kids(d,'image').map(n=>({id:n.getAttribute('id')||'',type:n.getAttribute('type')||'',data:n.textContent})),cards:kids(d,'card').map(c=>{
  const x=Math.max(0,Math.min(5,Math.floor(+c.getAttribute('box'))||0)),w=c.getAttribute('due')||'';
  return{f:get(c,'front'),b:get(c,'back'),h:get(c,'hint'),x,d:x?(/^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(w)?w:day()):''}}).filter(c=>c.f||c.b)}));
 if(!out.length)throw Error('it has no decks in it');return out}
async function unpack(d){
 const to=new Map();let lost=0;for(const p of d.pics){try{if(!TYPES.includes(p.type))throw 0;const s=atob(p.data.replace(/\s+/g,'')),u=new Uint8Array(s.length);for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);to.set(p.id,await keepPic(new Blob([u],{type:p.type})))}catch(e){lost++}}
 delete d.pics;d.cards.forEach(c=>['f','b','h'].forEach(k=>{c[k]=c[k].replace(IMG,(m,i)=>to.has(i)?'(img:'+to.get(i)+')':m)}));return lost}
async function download(name,ds){const art=new Map();for(const i of refs(ds))if(pics.has(i))art.set(i,await b64(pics.get(i).b));
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([toXml(ds,S.opt.prog,art)],{type:'application/xml'}));a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
$('saveXml').onclick=()=>download((D().name.replace(/[^\p{L}\p{N}\- ]+/gu,'').trim()||'Deck').replace(/ +/g,'_')+'_Flashcards.xml',[D()]);
$('saveAll').onclick=()=>download('Dapper_Flashcards.xml',S.decks);
const match=n=>S.decks.findIndex(d=>n.id?d.id==n.id:d.name==n.name);
const add=n=>{let m=n.name,i=2;while(S.decks.some(d=>d.name==m))m=n.name+' ('+i+++')';n.name=m;if(!n.id||S.decks.some(d=>d.id==n.id))n.id=uid();S.decks.push(n);S.sel=S.decks.length-1};
const shut=t=>{page=0;$('find').value='';save();start();all();if(t)say(t)};
// Updating swaps in the cards from the file. A card whose front is unchanged keeps your progress unless the file brings its own.
function merge(n){const i=match(n);if(i<0)return add(n);const o=S.decks[i],p=new Map(o.cards.map(c=>[c.f.trim(),c]));n.cards.forEach(c=>{const k=p.get(c.f);if(!c.x&&k){c.x=k.x;c.d=k.d}});n.id=o.id;S.decks[i]=n;S.sel=i}
async function load(files){
 const bad=[],got=[];for(const f of files){try{const ds=fromXml(await f.text());let n=0;for(const d of ds)n+=await unpack(d);if(n)bad.push(pl(n,'picture')+' in '+f.name+' could not be read.');got.push(...ds)}catch(e){bad.push(f.name+' could not be loaded because '+(e.message||'it could not be read')+'.')}}
 touch();const old=got.filter(n=>match(n)>=0),neu=got.filter(n=>match(n)<0);neu.forEach(add);
 const t=(neu.length?'Loaded '+neu.map(n=>'"'+n.name+'" ('+pl(n.cards.length,'card')+')').join(', ')+'. ':'')+bad.join(' ');
 if(neu.length)shut();
 if(old.length)say(t+(t?' ':'')+'You already have '+old.map(n=>'"'+S.decks[match(n)].name+'"').join(', ')+'. Updating uses the cards in the file and keeps your progress on cards you already had.',[['Update',()=>{old.forEach(merge);shut('Updated '+pl(old.length,'deck')+'.')}],['Keep both',()=>{old.forEach(add);shut('Added '+pl(old.length,'deck')+' as a copy.')}]]);
 else say(t,[],bad.length)}
$('loadXml').onclick=()=>$('xmlIn').click();
$('xmlIn').onchange=e=>{const f=[...e.target.files];e.target.value='';if(f.length)load(f)};
const hasFile=e=>[...(e.dataTransfer?.types||[])].includes('Files');
addEventListener('dragover',e=>{if(hasFile(e)){e.preventDefault();document.body.classList.add('drop')}});
addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drop')});
addEventListener('drop',e=>{if(hasFile(e)){e.preventDefault();document.body.classList.remove('drop');const fs=[...e.dataTransfer.files],p=fs.filter(isPic),t=boxOf(e),r=fs.filter(f=>!isPic(f));if(r.length)load(r);else if(p.length&&!t)say('Drop pictures onto the Front, Back or Hint box of a card.');if(p.length&&t)insert(t,p)}});

/* ---- options ---- */
const O={oSide:'side',oCap:'cap',oShuf:'shuf',withProg:'prog'};
Object.entries(O).forEach(([id,k])=>{const n=$(id),c=n.type=='checkbox';if(c)n.checked=S.opt[k];else n.value=S.opt[k];
 n.onchange=()=>{S.opt[k]=c?n.checked:n.value;save();if(k=='side'){if(!ses.on)face();study()}else if(k!='prog'){fresh();study()}}});
function all(){$('dName').value=D().name;$('dAbout').value=D().about;study();decks();list()}
// Another tab changed the decks: use its copy so neither tab overwrites the other.
addEventListener('storage',e=>{if(e.key!=KEY)return;const j=read();if(!j)return;undo=null;S.decks=j.decks;S.sel=Math.max(0,Math.min(S.sel,S.decks.length-1));start();all();loadPics()});
start();all();loadPics(true);
})();
