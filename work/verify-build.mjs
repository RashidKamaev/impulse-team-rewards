import fs from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve('dist');
async function walk(dir){const entries=await fs.readdir(dir,{withFileTypes:true});return (await Promise.all(entries.map(e=>e.isDirectory()?walk(path.join(dir,e.name)):path.join(dir,e.name)))).flat();}
const files=await walk(root);const html=files.filter(f=>f.endsWith('.html'));const missing=[];
for(const file of html){const text=await fs.readFile(file,'utf8');for(const match of text.matchAll(/(?:href|src)="(\/[^"?#]*)(?:[?#][^"]*)?"/g)){const url=decodeURIComponent(match[1]);const target=path.join(root,url);let found=false;for(const candidate of [target,path.join(target,'index.html')]){try{found=(await fs.stat(candidate)).isFile();if(found)break;}catch{}}if(!found)missing.push({page:path.relative(root,file),url});}}
if(missing.length){console.error(JSON.stringify(missing,null,2));process.exitCode=1;}else console.log(JSON.stringify({pages:html.length,localLinksAndAssets:'all present',javascript:files.filter(f=>f.endsWith('.js')).length,fonts:files.filter(f=>/\.woff2?$/.test(f)).length},null,2));
