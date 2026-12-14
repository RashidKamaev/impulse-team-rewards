import {fileURLToPath} from 'node:url';
import {connectPostgres} from './postgres.mjs';
import {initialize} from './store.mjs';
import {createHandler} from './handler.mjs';
let ready;
async function prepare(){
 const env=process.env;
 const origin=env.APP_ORIGIN||(env.VERCEL_PROJECT_PRODUCTION_URL?`https://${env.VERCEL_PROJECT_PRODUCTION_URL}`:'');
 if(!origin.startsWith('https://'))throw Error('APP_ORIGIN must use HTTPS');
 const db=connectPostgres(env.DATABASE_URL);
 try{await initialize(db,env);}catch(error){await db.close();throw error;}
 return createHandler({db,origin,dist:fileURLToPath(new URL('../../dist/',import.meta.url)),assets:fileURLToPath(new URL('../public/',import.meta.url)),botToken:env.TELEGRAM_BOT_TOKEN,botUsername:env.TELEGRAM_BOT_USERNAME,webhookSecret:env.TELEGRAM_WEBHOOK_SECRET,cronSecret:env.CRON_SECRET,trustVercel:true});
}
export default async function handler(req,res){
 try{ready??=prepare().catch(error=>{ready=undefined;throw error;});await (await ready)(req,res);}
 catch{res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:'Сервис ещё не настроен. Проверьте подключение базы данных.'}));}
}
