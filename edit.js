/* Bahia Smile — édition directe sur le site.
   Chargé par index.html uniquement si une session existe dans ce navigateur.
   Il vérifie ensuite is_site_admin(); sinon il ne fait rien.
   Toutes les écritures passent par Supabase : la sécurité reste assurée par RLS. */
(function(){
'use strict';
const B=window.__BS;
if(!B||window.__bsEdit)return;
window.__bsEdit=1;

const BUCKET='case-photos';
const SB_LIB='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
let sb=null,editing=false,bar=null,hint=null,hl=null,nodeMap=null;

/* ---------- utilitaires ---------- */
function h(tag,props){
  const el=document.createElement(tag);
  for(const k in (props||{})){
    const v=props[k];
    if(k==='class')el.className=v;
    else if(k==='text')el.textContent=v;
    else if(k.slice(0,2)==='on')el.addEventListener(k.slice(2),v);
    else el.setAttribute(k,v);
  }
  for(let i=2;i<arguments.length;i++){const c=arguments[i];if(c)el.append(c)}
  return el;
}
function loadScript(src){return new Promise((ok,ko)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=ko;document.head.appendChild(s)})}
function say(t){if(!hint)return;hint.textContent=t;clearTimeout(say.t);say.t=setTimeout(()=>{hint.textContent=editing?'Cliquez sur un texte ou une image à modifier':''},2600)}

/* ---------- images : redimensionnement + envoi (même logique que admin.html) ---------- */
async function toBlob(file,max){
  max=max||1600;
  const bmp=await createImageBitmap(file);
  const k=Math.min(1,max/Math.max(bmp.width,bmp.height));
  const c=document.createElement('canvas');c.width=Math.round(bmp.width*k);c.height=Math.round(bmp.height*k);
  c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
  const enc=(t,q)=>new Promise(r=>c.toBlob(r,t,q));
  let b=await enc('image/webp',.85);
  if(!b||b.type!=='image/webp')b=await enc('image/jpeg',.88);
  if(!b)throw new Error('Image illisible');
  return b;
}
async function upload(file,name){
  const b=await toBlob(file),ext=b.type==='image/webp'?'webp':'jpg';
  const path='site/'+name+'-'+Date.now()+'.'+ext;
  const {error}=await sb.storage.from(BUCKET).upload(path,b,{contentType:b.type,cacheControl:'31536000'});
  if(error)throw error;
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

/* ---------- styles ---------- */
const CSS=`
.bse-bar{position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:200;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;max-width:calc(100vw - 100px);padding:8px 10px;border-radius:18px;background:#0c1d3b;color:#f5f8fd;box-shadow:0 12px 34px -10px rgba(0,0,0,.55);font:600 .85rem/1.3 system-ui,-apple-system,"Segoe UI",sans-serif}
.bse-bar button{font:inherit;cursor:pointer;border-radius:999px;border:1px solid rgba(173,196,235,.35);background:rgba(255,255,255,.08);color:#f5f8fd;padding:8px 14px;min-height:38px}
.bse-bar button:hover{background:rgba(255,255,255,.18)}
.bse-bar .bse-main{background:#d8b46a;border-color:#d8b46a;color:#1a1305}
.bse-bar .bse-hint{font-weight:500;color:#cbd6ea;padding:0 6px}
.bse-hl{position:fixed;z-index:190;pointer-events:none;border:2px dashed #d8b46a;border-radius:6px;background:rgba(216,180,106,.14);display:none}
.bse-back{position:fixed;inset:0;z-index:210;background:rgba(5,13,31,.55);display:grid;place-items:center;padding:16px;overflow:auto}
.bse-panel{width:min(560px,100%);background:#fff;color:#0c1d3b;border-radius:16px;padding:20px;box-shadow:0 30px 70px -20px rgba(0,0,0,.6);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.bse-panel h3{margin:0 0 4px;font-size:1.15rem}
.bse-panel p{margin:0 0 10px;color:#4a5e7f;font-size:.9rem}
.bse-panel label{display:block;font-weight:700;font-size:.85rem;margin:12px 0 4px}
.bse-panel textarea{width:100%;min-height:84px;padding:10px;border:1px solid #d9e3f1;border-radius:10px;font:inherit;color:#0c1d3b;background:#fff;resize:vertical}
.bse-panel input[type=file]{width:100%;font:inherit}
.bse-panel img.bse-prev{width:100%;max-height:260px;object-fit:cover;border-radius:10px;border:1px solid #d9e3f1;margin-top:6px}
.bse-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.bse-panel button{font:inherit;font-weight:700;cursor:pointer;border-radius:999px;border:1px solid #d9e3f1;background:#fff;color:#0c1d3b;padding:10px 18px}
.bse-panel button:disabled{opacity:.5;cursor:default}
.bse-panel .bse-ok{background:#d8b46a;border-color:#d8b46a;color:#1a1305}
.bse-panel .bse-del{color:#c0392b;border-color:#efc4be}
.bse-msg{margin-top:10px;padding:8px 12px;border-radius:10px;background:#fdecea;color:#c0392b;font-size:.9rem}
.bse-msg:empty{display:none}
`;

/* ---------- fenêtre de dialogue ---------- */
function openPanel(title,hintText,fields,buttons){
  closePanel();
  const msg=h('div',{class:'bse-msg',role:'alert'});
  const panel=h('div',{class:'bse-panel',role:'dialog','aria-modal':'true','aria-label':title},
    h('h3',{text:title}),hintText?h('p',{text:hintText}):null,
    ...fields,
    h('div',{class:'bse-row'},...buttons(msg)),
    msg);
  const back=h('div',{class:'bse-back','data-bse':'1',id:'bsePanel'},panel);
  document.body.appendChild(back);
  const first=panel.querySelector('textarea,input');if(first)first.focus();
  return {back,panel,msg};
}
function closePanel(){const p=document.getElementById('bsePanel');if(p)p.remove()}
document.addEventListener('keydown',e=>{if(e.key==='Escape')closePanel()});
function fail(msg,e){msg.textContent='Erreur : '+((e&&e.message)||e)}

/* ---------- textes ---------- */
function openText(o){
  const k=o.k;
  const fr=h('textarea',{maxlength:'700'});fr.value=B.FRT[k]||k;
  const ar=h('textarea',{maxlength:'700',dir:'rtl',lang:'ar'});ar.value=B.AR[k]||'';
  const changed=!!B.FRT[k]||(B.AR[k]||'')!==(B.AR0[k]||'');
  openPanel('Modifier ce texte','Le changement s\'applique partout où ce texte apparaît sur le site.',
    [h('label',{text:'Français'}),fr,h('label',{text:'العربية'}),ar],
    msg=>{
      const save=h('button',{class:'bse-ok',type:'button',text:'Enregistrer'});
      const cancel=h('button',{type:'button',text:'Annuler',onclick:closePanel});
      const btns=[save,cancel];
      const run=async(reset)=>{
        save.disabled=true;msg.textContent='';
        try{
          const f=B.norm(fr.value),a=B.norm(ar.value);
          const row={orig:k,fr:(!reset&&f&&f!==k)?f:null,ar:(!reset&&a&&a!==(B.AR0[k]||''))?a:null};
          if(!row.fr&&!row.ar){
            const {error}=await sb.from('site_texts').delete().eq('orig',k);if(error)throw error;
            delete B.FRT[k];B.AR[k]=B.AR0[k];
          }else{
            const {error}=await sb.from('site_texts').upsert(row,{onConflict:'orig'});if(error)throw error;
            if(row.fr)B.FRT[k]=row.fr;else delete B.FRT[k];
            B.AR[k]=row.ar||B.AR0[k];
          }
          B.applyLang();closePanel();say(reset?'Texte original rétabli ✔':'Texte enregistré ✔');
        }catch(e){fail(msg,e);save.disabled=false}
      };
      save.addEventListener('click',()=>run(false));
      if(changed)btns.push(h('button',{class:'bse-del',type:'button',text:'Rétablir l\'original',onclick:()=>run(true)}));
      return btns;
    });
}

/* ---------- images ---------- */
function openImage(img){
  const orig=img.dataset.orig||img.getAttribute('src');
  const replaced=!!img.dataset.orig;
  const file=h('input',{type:'file',accept:'image/*'});
  const prev=h('img',{class:'bse-prev',alt:''});prev.src=img.currentSrc||img.src;
  file.addEventListener('change',()=>{const f=file.files[0];if(f)prev.src=URL.createObjectURL(f)});
  openPanel('Remplacer cette image','Choisissez une nouvelle photo : elle remplace l\'ancienne sur le site.',
    [prev,h('label',{text:'Nouvelle photo'}),file],
    msg=>{
      const save=h('button',{class:'bse-ok',type:'button',text:'Remplacer'});
      const btns=[save,h('button',{type:'button',text:'Annuler',onclick:closePanel})];
      const apply=url=>document.querySelectorAll('img').forEach(i=>{
        if(i.closest('#gallery,[data-cases],#lightbox'))return;
        if((i.dataset.orig||i.getAttribute('src'))!==orig)return;
        if(url){i.dataset.orig=orig;i.src=url}else{delete i.dataset.orig;i.src=orig}
      });
      save.addEventListener('click',async()=>{
        const f=file.files[0];if(!f){msg.textContent='Choisissez une photo.';return}
        save.disabled=true;msg.textContent='';save.textContent='Envoi en cours…';
        try{
          const url=await upload(f,orig.split('/').pop().replace(/\.\w+$/,'')||'image');
          const {error}=await sb.from('site_images').upsert({orig,url},{onConflict:'orig'});if(error)throw error;
          apply(url);closePanel();say('Image remplacée ✔');
        }catch(e){fail(msg,e);save.disabled=false;save.textContent='Remplacer'}
      });
      if(replaced)btns.push(h('button',{class:'bse-del',type:'button',text:'Rétablir l\'originale',onclick:async()=>{
        try{
          const {error}=await sb.from('site_images').delete().eq('orig',orig);if(error)throw error;
          apply(null);closePanel();say('Image originale rétablie ✔');
        }catch(e){fail(msg,e)}
      }}));
      return btns;
    });
}

/* ---------- annonce ---------- */
function openAnnounce(){
  const fr=h('textarea',{maxlength:'300'});fr.value=B.ANN.fr||'';
  const ar=h('textarea',{maxlength:'300',dir:'rtl',lang:'ar'});ar.value=B.ANN.ar||'';
  openPanel('Annonce en haut du site','Un bandeau visible sur toutes les pages. Laissez vide pour ne rien afficher.',
    [h('label',{text:'Annonce (français)'}),fr,h('label',{text:'الإعلان (بالعربية، اختياري)'}),ar],
    msg=>{
      const go=async(clear)=>{
        msg.textContent='';
        const f=clear?'':fr.value.trim(),a=clear?'':ar.value.trim();
        try{
          const {error}=await sb.from('site_settings').upsert([{key:'announcement',value:f},{key:'announcement_ar',value:a}],{onConflict:'key'});
          if(error)throw error;
          B.ANN.fr=f;B.ANN.ar=a;B.renderAnnounce();closePanel();say(clear?'Annonce retirée ✔':'Annonce enregistrée ✔');
        }catch(e){fail(msg,e)}
      };
      return [
        h('button',{class:'bse-ok',type:'button',text:'Enregistrer',onclick:()=>go(false)}),
        h('button',{type:'button',text:'Annuler',onclick:closePanel}),
        h('button',{class:'bse-del',type:'button',text:'Retirer l\'annonce',onclick:()=>go(true)})
      ];
    });
}

/* ---------- repérage du texte / de l'image sous le pointeur ---------- */
function caretNode(x,y){
  if(document.caretPositionFromPoint){const p=document.caretPositionFromPoint(x,y);return p?p.offsetNode:null}
  if(document.caretRangeFromPoint){const r=document.caretRangeFromPoint(x,y);return r?r.startContainer:null}
  return null;
}
function textAt(x,y){
  const n=caretNode(x,y);
  if(!n||n.nodeType!==3)return null;
  const o=nodeMap.get(n);if(!o)return null;
  const r=document.createRange();r.selectNodeContents(n);
  const rects=[...r.getClientRects()].filter(q=>q.width>0&&q.height>0);
  const pad=4;
  return rects.some(q=>x>=q.left-pad&&x<=q.right+pad&&y>=q.top-pad&&y<=q.bottom+pad)?{o,rects}:null;
}
function imgOf(el){
  const i=el&&el.closest&&el.closest('img');
  if(!i||i.closest('#gallery,[data-cases],#lightbox,.brand,[data-bse]'))return null;
  return i;
}
function box(rects){
  let l=1e9,t=1e9,r=-1e9,b=-1e9;
  rects.forEach(q=>{l=Math.min(l,q.left);t=Math.min(t,q.top);r=Math.max(r,q.right);b=Math.max(b,q.bottom)});
  return {left:l,top:t,width:r-l,height:b-t};
}
function show(b){hl.style.display='block';hl.style.left=(b.left-4)+'px';hl.style.top=(b.top-3)+'px';hl.style.width=(b.width+8)+'px';hl.style.height=(b.height+6)+'px'}
function hide(){hl.style.display='none'}

let raf=0,px=0,py=0;
function onMove(e){
  if(!editing||document.getElementById('bsePanel'))return;
  px=e.clientX;py=e.clientY;
  if(raf)return;
  raf=requestAnimationFrame(()=>{
    raf=0;
    const el=document.elementFromPoint(px,py);
    if(!el||el.closest('[data-bse]')){hide();return}
    const t=textAt(px,py);
    if(t){show(box(t.rects));return}
    const i=imgOf(el);
    if(i){const r=i.getBoundingClientRect();show(r);return}
    hide();
  });
}
function onClick(e){
  if(!editing)return;
  const t=e.target;
  if(!t||!t.closest)return;
  if(t.closest('[data-bse],#langBtn,#lightbox'))return;
  if(e.clientX||e.clientY){
    const hit=textAt(e.clientX,e.clientY);
    if(hit){e.preventDefault();e.stopPropagation();hide();openText(hit.o);return}
    const i=imgOf(t);
    if(i){e.preventDefault();e.stopPropagation();hide();openImage(i);return}
  }
  const a=t.closest('a[href]');
  if(a&&(a.getAttribute('href')||'').charAt(0)!=='#'){e.preventDefault();e.stopPropagation()}
}

/* ---------- barre d'outils ---------- */
function setEditing(on){
  editing=on;
  document.documentElement.classList.toggle('bse-on',on);
  bar.querySelectorAll('[data-extra]').forEach(b=>b.hidden=!on);
  main.textContent=on?'Terminer':'✎ Modifier le site';
  hint.textContent=on?'Cliquez sur un texte ou une image à modifier':'';
  if(!on){hide();closePanel()}
}
let main=null;
function mountUI(){
  const st=document.createElement('style');st.textContent=CSS;document.head.appendChild(st);
  nodeMap=new Map(B.textNodes.map(o=>[o.n,o]));
  hl=h('div',{class:'bse-hl','data-bse':'1','aria-hidden':'true'});
  main=h('button',{class:'bse-main',type:'button',text:'✎ Modifier le site',onclick:()=>setEditing(!editing)});
  hint=h('span',{class:'bse-hint','aria-live':'polite'});
  const ann=h('button',{type:'button',text:'Annonce','data-extra':'1',hidden:'',onclick:openAnnounce});
  const adm=h('button',{type:'button',text:'Galerie & cas ↗','data-extra':'1',hidden:'',onclick:()=>window.open('admin.html','_blank','noopener')});
  bar=h('div',{class:'bse-bar','data-bse':'1',role:'toolbar','aria-label':'Édition du site'},main,ann,adm,hint);
  document.body.append(hl,bar);
  document.addEventListener('mousemove',onMove,{passive:true});
  document.addEventListener('click',onClick,true);
  window.addEventListener('scroll',hide,{passive:true});
  if(/[#&?]edit\b/.test(location.hash+location.search))setEditing(true);
}

/* ---------- démarrage : session + droit admin, sinon rien ---------- */
(async function init(){
  try{
    if(!window.supabase)await loadScript(SB_LIB);
    sb=window.supabase.createClient(B.SB_URL,B.SB_KEY);
    const {data:{session}}=await sb.auth.getSession();
    if(!session)return;
    const {data:ok,error}=await sb.rpc('is_site_admin');
    if(error||!ok)return;
    mountUI();
  }catch(e){}
})();
})();
