import fs from 'node:fs/promises';
const names=['house','path','chat-circle-dots','terminal-window','sliders-horizontal','gear-six','arrow-right','arrow-left','check','lock-key','play','paper-plane-tilt','key','globe-hemisphere-east','code','bug','flask','sparkle','copy','trash','plus','x','info','warning-circle','lightbulb','caret-right','caret-down','caret-left','circle','check-circle','arrow-counter-clockwise','arrow-square-out','eye','eye-slash','book-open-text','brain','shield-check','rocket-launch','cursor-click','clipboard-text','arrow-up-right','dots-three','stop-circle','clock','target','seal-check','plugs-connected'];
let sprite='<svg xmlns="http://www.w3.org/2000/svg"><defs>';
for(const n of names){
 const r=await fetch(`https://unpkg.com/@phosphor-icons/core@2.1.1/assets/regular/${n}.svg`); if(!r.ok){console.log('MISS',n);continue;}
 const t=await r.text();
 const m=t.match(/<svg[^>]*viewBox="([^"]+)"[^>]*>([\s\S]*)<\/svg>/);
 if(!m){console.log('BAD',n);continue;}
 sprite+=`<symbol id="${n}" viewBox="${m[1]}">${m[2].replace(/fill="currentColor"/g,'fill="currentColor"')}</symbol>`;
}
sprite+='</defs></svg>';
await fs.writeFile('app/web/icons/sprite.svg',sprite);
console.log('sprite bytes',sprite.length);
