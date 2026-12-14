import {openDatabase} from './database.mjs';
import {telegramClient,handleUpdate,drainOutbox} from './telegram.mjs';
const db=openDatabase(process.env.DB_PATH||'data/impulse.sqlite');
const call=telegramClient(process.env.TELEGRAM_BOT_TOKEN);
const info=await call('getWebhookInfo');if(info.url){console.error('Webhook уже настроен. Polling не запущен, чтобы не нарушить подключение.');process.exit(1);}
let offset=Number(db.prepare("SELECT value FROM settings WHERE key='telegram_offset'").get()?.value||0),running=true;
process.on('SIGINT',()=>running=false);process.on('SIGTERM',()=>running=false);
console.log('Локальный обработчик Telegram запущен. Для постоянного размещения используйте webhook.');
while(running){try{const updates=await call('getUpdates',{offset,timeout:25,allowed_updates:['message']});for(const update of updates){handleUpdate(db,update,process.env.APP_ORIGIN||'http://127.0.0.1:4330');offset=update.update_id+1;db.prepare("INSERT INTO settings(key,value) VALUES('telegram_offset',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(offset));}await drainOutbox(db,call);}catch(e){console.error(e.message);await new Promise(r=>setTimeout(r,5000));}}
db.close();
