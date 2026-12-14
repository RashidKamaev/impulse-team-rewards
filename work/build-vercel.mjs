import {cp,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve,join,dirname,sep} from 'node:path';
const base=resolve('.vercel'),output=resolve(base,'output');
if(output!==join(process.cwd(),'.vercel','output')||!output.startsWith(base+sep))throw Error('Unexpected output path');
await rm(output,{recursive:true,force:true});
const fn=join(output,'functions','index.func'),staticRoot=join(output,'static');
await mkdir(fn,{recursive:true});await mkdir(staticRoot,{recursive:true});
await cp('server/cloud',join(fn,'server/cloud'),{recursive:true});
await cp('server/pages.mjs',join(fn,'server/pages.mjs'));
await cp('server/public',join(fn,'server/public'),{recursive:true});
await cp('dist',join(fn,'dist'),{recursive:true});
// Only fonts, scripts and artwork are public. HTML lives inside the function.
for(const name of ['_astro','assets','logo.svg'])await cp(join('dist',name),join(staticRoot,name),{recursive:true});
await cp('server/public',join(staticRoot,'server-assets'),{recursive:true});
const copied=new Set();
async function dependency(name,from=process.cwd()){
 if(copied.has(name))return;
 const require=createRequire(join(from,'package.json'));
 let source=dirname(require.resolve(name));
 while(true){try{const json=JSON.parse(await readFile(join(source,'package.json'),'utf8'));if(json.name===name)break;}catch{}
  const parent=dirname(source);if(parent===source)throw Error(`Cannot locate package ${name}`);source=parent;
 }
 copied.add(name);await cp(source,join(fn,'node_modules',name),{recursive:true});
 const json=JSON.parse(await readFile(join(source,'package.json'),'utf8'));
 for(const child of Object.keys(json.dependencies||{}))await dependency(child,source);
}
await dependency('pg');
await writeFile(join(fn,'package.json'),JSON.stringify({type:'module',private:true}));
await writeFile(join(fn,'.vc-config.json'),JSON.stringify({runtime:'nodejs24.x',handler:'server/cloud/entry.mjs',launcherType:'Nodejs',shouldAddHelpers:false,maxDuration:60},null,2));
await writeFile(join(output,'config.json'),JSON.stringify({version:3,routes:[{handle:'filesystem'},{src:'/(.*)',dest:'/index'}]},null,2));
async function verify(dir){for(const item of await readdir(dir,{withFileTypes:true})){const p=join(dir,item.name);if(item.isDirectory())await verify(p);else if(/\.html?$/.test(item.name))throw Error('Public HTML bypasses authentication');}}
await verify(staticRoot);
console.log(`Vercel output ready: one Node function, ${copied.size} runtime packages; all HTML requires server authentication.`);
