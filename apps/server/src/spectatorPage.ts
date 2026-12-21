// A transparent browser source. This is static markup independent of all game content.
// Use textContent, validated theme colors, fixed poses and pixel cells only.
export const spectatorHtml = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Glitchless Build</title><link rel="stylesheet" href="./style.css"><script src="./view.js" defer></script></head>
<body hidden>
<svg class="symbols" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<symbol id="glitchy" viewBox="0 0 100 106">
<g stroke="#081329" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
<path fill="#2ee6a6" d="M27 85q-14 1-14 10h26l2-10m18 0 2 10h26q0-9-14-10"/>
<path fill="#fff" d="M23 61Q7 55 4 76l9 2 11-7m52-29q12 6 12-11l8 1q2 26-19 25"/>
<path fill="#2ee6a6" d="M14 74q-7-6-11 1T9 86t5-12m70-46c-1-16 17-13 13 0q-4 9-13 0"/>
<path fill="none" d="M37 24 29 12"/><circle cx="27" cy="10" r="7" fill="#ff855d"/>
<rect x="17" y="20" width="65" height="67" rx="17" fill="white"/>
<rect x="24" y="27" width="51" height="37" rx="11" fill="#10274a"/>
<path stroke="#2ee6a6" stroke-width="4" fill="none" d="M33 45q5-12 10 0m13 0q5-12 10 0M44 52q5 7 11 0"/>
<path d="M33 75h10m-5-5v10"/><circle cx="63" cy="74" r="5" fill="#2ee6a6" stroke="none"/></g>
</symbol></svg>
<main aria-live="polite" hidden><div id="hud" hidden>
<div class="badge"><canvas hidden></canvas><svg aria-hidden="true"><use href="#glitchy"/></svg></div>
<div class="copy"><div class="phase"><i></i><span id="phase"></span></div>
<strong id="goal"></strong></div></div>
<div id="studio" aria-hidden="true" hidden>
<div></div><div></div><div></div><div></div><div></div><span id="quip" hidden></span></div>
<div class="meta"><b>Glitchless <em>Build</em></b><span id="crew" hidden></span><span id="stats" hidden></span></div>
</main>
<aside hidden role="status"><div class="flare"></div><div class="burst">
<canvas hidden></canvas><svg aria-hidden="true"><use href="#glitchy"/></svg><strong id="headline"></strong></div></aside>
</body></html>`;

export const spectatorCss = `
*{box-sizing:border-box}
:root{--accent:#3af5be;--gold:#ffce62;color:#f6faff;font:600 clamp(14px,1.12vw,40px)/1.18 system-ui,-apple-system,sans-serif}
body{margin:0;overflow:hidden}
[hidden]{display:none!important} .symbols{position:absolute;width:0;height:0}
main{position:fixed;left:2.25vw;top:3.5vh;width:min(25em,95vw);filter:drop-shadow(0 .28em .4em #02071860)}
body[data-corner$=r] main{left:auto;right:2.25vw}
body[data-corner^=b] main{top:auto;bottom:3.5vh}
#hud{display:flex;align-items:center;gap:.82em;padding:.76em .96em .86em .85em;position:relative;
background:linear-gradient(115deg,#214265 0%,#0b172efd 47%,#111d39fc);border:.08em solid #587096;border-radius:1em 1em 1em .12em}
#hud:after{content:'';position:absolute;top:-.07em;left:1.4em;width:4em;height:.18em;background:var(--accent);box-shadow:0 0 .55em var(--accent);transform:skewX(-35deg)}
.badge{position:relative;display:grid;place-items:center;width:3.45em;aspect-ratio:1;flex:none;background:#10213a;border:.12em solid var(--accent);border-radius:50%}
.badge svg{position:absolute;width:126%;height:135%;transform:rotate(-9deg) translateY(-.16em)}
.copy{min-width:0;overflow-wrap:anywhere}
.phase{display:flex;align-items:center;gap:.54em;color:var(--accent);font-size:.77em;text-transform:uppercase;letter-spacing:.09em;font-weight:850}
i{flex:none;width:.64em;height:.64em;border:2px solid currentColor;transform:rotate(45deg)}
#goal{display:block;margin-top:.25em;font-size:1.24em;line-height:1.14;font-weight:760;letter-spacing:-.022em;text-wrap:balance}
.meta{display:flex;align-items:start;flex-wrap:wrap;gap:.28em;font-size:.73em}
.meta b,#crew,#stats{box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;padding:.38em .66em .52em;background:#0a152ef5;border-radius:0 0 .7em .7em;border:1px solid #587096;border-top:none}
.meta:has(#stats:not([hidden])){font-size:.66em}
.meta:has(#stats:not([hidden])) b{order:2}
.meta:has(#stats:not([hidden]))>*{padding-inline:.47em}
em{color:var(--accent);font-style:normal}
#crew{color:var(--gold)}
#stats{color:#e4f2ff;font-variant-numeric:tabular-nums;text-wrap:balance}
#studio{display:flex;align-items:end;position:relative;padding:2.55em 0 1.12em;margin-top:.19em;overflow:hidden;isolation:isolate;
background:#11223c url(./room.png) center 48%/cover;border:1px solid #587096;border-radius:.48em .48em .75em .12em;image-rendering:pixelated}
#studio div{position:relative;flex:1;aspect-ratio:120/84;--col:0%;--delay:0s}
#studio div:nth-child(1){--col:25%;--delay:-.7s}
#studio div:nth-child(2){--col:50%;--delay:-.32s}
#studio div:nth-child(4){--col:75%;--delay:-.9s}
#studio div:nth-child(5){--col:100%;--delay:-.2s}
#studio div,#studio div:after{background:url(./crew.png) var(--col) 0/500% 600% no-repeat}
#studio div[data-state]{background-position-y:20%}
#studio div[data-state]:after{content:'';position:absolute;inset:0;background-position-y:40%}
#studio div[data-state=working]:after{background-position-y:60%}
#studio div[data-state=waiting]:after{background-position-y:80%}
#studio div[data-state=done]:after{background-position-y:100%}
#studio div[data-state]:before{content:attr(data-role);position:absolute;top:100%;inset-inline:0;text-align:center;
font:900 .6em/1.75 ui-monospace,monospace;letter-spacing:.045em;background:#071327da;color:#e2f0ff}
#studio div:nth-child(3):before,#studio div[data-state=done]:before{color:var(--accent)}
#studio div[data-state=waiting]:before{color:var(--gold)}
#quip{position:absolute;z-index:1;top:.72em;left:50%;transform:translateX(-50%);max-width:94%;box-sizing:border-box;
white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font:850 .71em/1.22 ui-monospace,monospace;color:#06162f;background:#f6fbff;padding:.32em .8em;
box-shadow:0 2px #f6fbff,0 -2px #f6fbff,2px 0 #f6fbff,-2px 0 #f6fbff,0 5px #06162f}
#quip:after{content:'';position:absolute;top:100%;left:50%;margin-left:-.28em;width:.56em;height:.4em;background:inherit;
box-shadow:0 .3em #f6fbff,0 .48em #06162f}
#quip[data-seat="0"]{left:.88em;transform:none}
#quip[data-seat="4"]{left:auto;right:.88em;transform:none}
#quip[data-seat="0"]:after{left:2.6em}
#quip[data-seat="4"]:after{left:auto;right:2.3em}
#quip[data-seat="1"]{left:30%}
#quip[data-seat="3"]{left:70%}
canvas{image-rendering:pixelated}
canvas:not([hidden])+svg{display:none}
.badge canvas{position:absolute;width:91%;transform:rotate(-9deg)}
.burst canvas{position:absolute;width:2.25em;left:-.45em;transform:skewX(9deg) rotate(-8deg);filter:drop-shadow(.03em .06em 0 #081329)}
#studio div canvas{position:absolute;top:7%;left:39%;width:43%}
#studio div:has(canvas):after{display:none}
#studio div[data-state=done] canvas{top:1%}
#studio div[data-state=done]:has(canvas):after,
#studio div[data-state=waiting]:has(canvas):after{content:'✓';display:block;width:1.3em;height:1.3em;inset:0 0 auto auto;text-align:center;font-size:.68em;line-height:1.3;background:#73ffcf;color:#071327;border-radius:50%}
#studio div[data-state=waiting]:has(canvas):after{content:'!';background:var(--gold)}
body[data-effect] main{--accent:color-mix(in srgb,var(--tint) 80%,white)}
body[data-effect] aside{--accent:color-mix(in srgb,var(--tint) 80%,white)}
body[data-effect=quiet] *{animation:none!important}
body[data-done=true],aside[data-kind=done],aside[data-kind=cook]{--accent:var(--gold)}
body[data-done=true] i{height:1em;width:.55em;border-width:0 .2em .2em 0}
aside[data-kind=chat]{--accent:#deb4ff}
aside[data-kind=play]{--accent:#69deff}
aside{position:fixed;top:50%;left:50%;width:max-content;max-width:93vw;translate:-50% -50%;transform:rotate(-3deg);isolation:isolate;pointer-events:none}
.burst{position:relative;display:flex;align-items:center;justify-content:center;padding:.56em 1.12em .62em 2.1em;color:#081329;background:var(--accent);
font-size:clamp(16px,4.4vw,164px);box-shadow:.09em .11em 0 #07152c,.18em .21em 0 #fff,.24em .28em 0 #07152c;transform:skewX(-9deg);
border:.068em solid #07152c;border-radius:.24em}
.burst:after{content:'';background:repeating-linear-gradient(90deg, #091730 0 .13em,transparent .13em .22em);position:absolute;right:.14em;top:.2em;bottom:.2em;width:.6em;opacity:.33}
.burst strong{font-weight:950;letter-spacing:-.045em;line-height:.96;text-transform:uppercase;overflow-wrap:break-word;min-width:0;text-wrap:balance;text-align:center}
.burst svg{width:2.5em;height:2.74em;position:absolute;left:-.47em;filter:drop-shadow(.028em .045em 0 white);transform:skewX(9deg) rotate(-12deg)}
.flare{position:absolute;inset:-11vw -9vw;z-index:-1;background:repeating-conic-gradient(from 10deg,var(--accent) 0 3deg,transparent 3deg 14deg);mask-image:radial-gradient(ellipse closest-side,#000 32%,transparent 100%);opacity:.76}
@media(prefers-reduced-motion:no-preference){
#studio div[data-state=working]:after{animation:typing 1.15s steps(1,end) var(--delay) infinite}
#quip:not([hidden]){animation:appear 120ms steps(2,end)}
@keyframes appear{from{translate:0 .3em;opacity:0}}
@keyframes typing{0%,36%,67%{background-position-y:60%}18%,55%{background-position-y:40%}}
aside{animation:land 2450ms cubic-bezier(.19,.8,.25,1) both}
.flare{animation:shine 2.4s ease-out both}
.burst svg,.burst canvas{animation:pop .58s ease-out both}
body[data-effect=bounce] aside{animation-name:hop}
body[data-effect=warp] aside{animation-name:warp;animation-timing-function:steps(12,end)}
body[data-effect=rush] aside{animation-name:rush}
#studio div[data-state=working] canvas{animation:nod 1.4s steps(1,end) var(--delay) infinite}
@keyframes nod{25%,73%{translate:0 5%}40%,91%{translate:0 0}}
@keyframes hop{0%{opacity:0;translate:-50% -150%}12%,32%,86%{translate:-50% -50%;opacity:1}20%{translate:-50% -76%}100%{opacity:0;translate:-50% -30%}}
@keyframes warp{0%{opacity:0;scale:.1 1.6}13%,85%{opacity:1;scale:1}100%{opacity:0;scale:1 .1}}
@keyframes rush{0%{opacity:0;translate:-110% -50%}14%,86%{opacity:1;translate:-50% -50%}100%{opacity:0;translate:10% -50%}}
@keyframes land{0%{opacity:0;scale:.64}10%{opacity:1;scale:1.04}18%,86%{opacity:1;scale:1}100%{opacity:0;scale:.92}}
@keyframes shine{from{transform:scale(.5) rotate(-13deg)}to{transform:scale(1.12) rotate(5deg)}}
@keyframes pop{0%{translate:0 18%}48%{translate:0 -15%}100%{translate:0 0}}
}
@media(max-width:550px){aside{max-width:85vw}}
@media(max-height:340px){:root{font-size:clamp(9px,5.2vh,14px)}}
`;

export const spectatorScript = `
const el = id => document.getElementById(id);
const banner = document.querySelector('aside');
let previous, hide;
let tick=0;
const compact=new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1});
function showStats(s){
  const stats=el('stats');
  stats.hidden=!s;
  if(!s){stats.textContent='';return}
  if(s.elapsedSeconds!==previous?.stats?.elapsedSeconds) tick=performance.now();
  const seconds=s.elapsedSeconds+Math.floor((performance.now()-tick)/1000);
  const time=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  const parts=[time,s.builds+' '+s.buildLabel];
  if(s.tokens) parts.push(compact.format(s.tokens).toLowerCase()+' '+s.tokenLabel+
    (Number.isFinite(s.costUsd)?' (~$'+s.costUsd.toFixed(2)+')':''));
  stats.textContent=parts.join(' · ');
}
// Captions come from bundled lines or a reviewed pack. Desks never see task text.
const lines={
  lead:['GLITCHY','crew in sync','let’s cook!','next move ready!'],
  builder:['BUILD','cooking a new take…','tuning game feel','build’s up!'],
  artist:['ART','painting sprites!','mixing colors','fresh art ready!'],
  gameplay:['TEST','checking game feel','one more run…','test complete!'],
  writer:['WRITER','updating the quest','plotting twists…','quest updated!'],
  references:['INSPO','studying references','hunting for inspo','inspo found!']
};
const seats=[...document.querySelectorAll('#studio div')];
const quip=el('quip'), studio=el('studio');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const order=[3,1,0,2,4];
let roster=[], speaker=-1, phrase=0, swap, skin, lastSkin;
function paint(canvas,pose){
  const sprite=skin?.mascot;
  canvas.hidden=!sprite;
  if(!sprite){canvas.width=0;return}
  const rows=sprite[pose] ?? sprite.rows;
  canvas.width=canvas.height=rows.length;
  const ctx=canvas.getContext('2d');
  rows.forEach((row,y)=>[...row].forEach((digit,x)=>{
    const color=sprite.colors[Number(digit)-1];
    if(color){ctx.fillStyle=color;ctx.fillRect(x,y,1,1)}
  }));
}
function setSkin(theme){
  const key=JSON.stringify(theme);
  if(key===lastSkin) return false;
  lastSkin=key;skin=theme;
  if(skin){
    document.body.dataset.effect=skin.effect;
    document.body.style.setProperty('--tint',skin.accent);
  }else{
    delete document.body.dataset.effect;
    document.body.style.removeProperty('--tint');
  }
  paint(document.querySelector('.badge canvas'),'rows');
  paint(document.querySelector('.burst canvas'),'done');
  banner.hidden=true;
  return true;
}
function speak(rotate=false){
  clearTimeout(swap);
  const active=roster.flatMap((bot,i)=>bot?.state==='working'||bot?.state==='done'?[i]:[]);
  if(!active.length){
    speaker=-1;quip.hidden=true;quip.textContent='';return;
  }
  const next=roster.findIndex((bot,i)=>bot?.state==='done' && bot.fresh);
  if(next>=0) speaker=next;
  else if(rotate || !active.includes(speaker)) {
    speaker=active.find(i=>i>speaker) ?? active[0];
    if(speaker===active[0]) phrase=1-phrase;
  }
  const bot=roster[speaker];
  bot.fresh=false;
  quip.dataset.seat=String(speaker);
  const pair=skin?.lines?.[bot.role] ?? skin?.lines?.lead;
  quip.textContent=pair ? pair[bot.state==='done'?1:0] : lines[bot.role][bot.state==='done'?3:2-phrase];
  quip.hidden=false;
  if(!reduced.matches && skin?.effect!=='quiet') swap=setTimeout(()=>speak(true),4200);
}
reduced.addEventListener('change',()=>speak());
function showCrew(d,reskin=false){
  studio.hidden=d.desks!==true;
  if(studio.hidden){
    if(roster.length){roster=[];speak();seats.forEach(s=>{s.replaceChildren();delete s.dataset.state;delete s.dataset.role})}
    return;
  }
  const now=performance.now();
  let changed=false;
  roster=order.map((index,seat)=>{
    const raw=d.crew ? d.crew[index] : index===0 ? {role:'lead',state:'idle'} :
      index<=d.active ? {role:'builder',state:'working'} : null;
    const old=roster[seat];
    let bot;
    if(raw && Object.hasOwn(lines,raw.role)){
      const done=raw.state==='done';
      // Compare with the last wire state. An expired celebration no longer has
      // a rendered seat, but the same heartbeat must not trigger another one.
      const before=previous?.desks && previous.crew?.[index];
      const fresh=done && before && (before.state!=='done'||before.role!==raw.role);
      const until=fresh ? now+4200 : old?.until ?? 0;
      if(!done || until>now || index===0) {
        bot={role:raw.role,state:done && until<=now?'idle':raw.state,until,fresh};
      }
    }
    const el=seats[seat];
    if(reskin || bot?.role!==old?.role || bot?.state!==old?.state || (!old && !bot && el.hasAttribute('data-state'))){
      changed=true;
      el.replaceChildren();
      if(bot){
        el.dataset.state=bot.state;
        el.dataset.role=(bot.role==='lead' && skin?.tag) || lines[bot.role][0];
        if(skin?.mascot){
          const canvas=document.createElement('canvas');
          paint(canvas,bot.state==='working'?'working':bot.state==='done'?'done':'rows');
          el.append(canvas);
        }
      }else{
        delete el.dataset.state;delete el.dataset.role;
      }
    }
    return bot;
  });
  if(changed) speak();
}
function show(d){
  const q=d.quest;
  document.body.dataset.corner=d.corner ?? 'tl';
  showStats(d.stats);
  // The reaction layer is independent of every persistent corner element.
  document.querySelector('main').hidden=!(q || d.desks || d.stats);
  el('hud').hidden=!q;
  el('phase').textContent=q?.done ? d.labels.done : (q?.phase ?? '');
  el('goal').textContent=q?.objective ?? '';
  el('crew').hidden=!d.desks || !d.active;
  el('crew').textContent=d.desks && d.active ? d.labels.crew+' × '+d.active : '';
  showCrew(d,setSkin(d.theme));
  document.body.dataset.done=String(!!q?.done);
  document.body.hidden=false;
  const old=previous?.quest;
  const changed=q && (!old || old.phase!==q.phase || old.objective!==q.objective || old.done!==q.done);
  const kind=previous && previous.cheer!==d.cheer ? (d.cheerKind ?? 'cook') :
    changed && q.done ? 'done' :
    previous && d.active>=2 && previous.active<2 ? 'swarm' :
    changed ? 'start' : null;
  previous=d;
  if(kind){
    clearTimeout(hide);
    banner.hidden=true;
    banner.dataset.kind=kind;
    el('headline').textContent=d.labels[kind] ?? (kind==='play'?'Playtest time!':'Chat’s idea!');
    void banner.offsetWidth;
    banner.hidden=false;
    hide=setTimeout(()=>banner.hidden=true,2450);
  }
}
async function poll(){
  try{
    const res=await fetch('./state',{cache:'no-store',signal:AbortSignal.timeout(2100)});
    const display=res.ok && await res.json();
    if(!display) throw Error();
    show(display);
  }catch{
    showStats(null);
    showCrew({});
    setSkin(undefined);
    previous=undefined;
    document.body.hidden=true;
    banner.hidden=true;
  }finally{setTimeout(poll,650)}
}
poll();
`;
