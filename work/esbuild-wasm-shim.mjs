import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const browserSelf=Object.create(null);
for(const key of Object.getOwnPropertyNames(globalThis)){
  if(!['process','fs','require','module','global','self'].includes(key)){
    try{browserSelf[key]=globalThis[key];}catch{}
  }
}
globalThis.self=browserSelf;
const api=require('esbuild-wasm/lib/browser.js');
await api.initialize({wasmModule:await WebAssembly.compile(fs.readFileSync(require.resolve('esbuild-wasm/esbuild.wasm'))),worker:false});
export const version=api.version;
export const transform=api.transform;
export const build=api.build;
export const context=api.context;
export const formatMessages=api.formatMessages;
export const analyzeMetafile=api.analyzeMetafile;
export const initialize=async()=>{};
export const stop=api.stop;
export default {...api,initialize};
