// Local verification fallback for environments without child-process pipes.
// The normal project scripts use native esbuild; this hook does not edit dependencies.
import {registerHooks} from 'node:module';
const shim=new URL('./esbuild-wasm-shim.mjs',import.meta.url).href;
registerHooks({resolve(specifier,context,next){if(specifier==='esbuild')return {url:shim,shortCircuit:true};return next(specifier,context);}});
process.env.ASTRO_TELEMETRY_DISABLED='1';
process.env.IMPULSE_WASM_BUILD='1';
const {build}=await import('astro');
await build({});
