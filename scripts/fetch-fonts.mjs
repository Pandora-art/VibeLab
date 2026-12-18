import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const cssUrl='https://fonts.googleapis.com/css2?family=Unbounded:wght@500;600;700&family=Onest:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap';
const res=await fetch(cssUrl,{headers:{'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'}});
if(!res.ok) throw new Error('Google Fonts CSS '+res.status);
let css=await res.text();
const urls=[...new Set([...css.matchAll(/url\((https:[^)]+)\)/g)].map(m=>m[1]))];
const dir='app/web/fonts'; let n=0;
for(const u of urls){
 const r=await fetch(u); if(!r.ok) throw new Error('font '+r.status+' '+u);
 const buf=Buffer.from(await r.arrayBuffer());
 const name=crypto.createHash('sha1').update(u).digest('hex').slice(0,10)+'.woff2';
 await fs.writeFile(path.join(dir,name),buf);
 css=css.split(u).join('./fonts/'+name); n++;
}
await fs.writeFile(path.join('app/web','fonts.css'),css);
console.log('Downloaded',n,'font files, css bytes',css.length);
