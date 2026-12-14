import {openDatabase,seedAdmin} from './database.mjs';
import {createApp} from './app.mjs';
import {telegramClient,drainOutbox} from './telegram.mjs';
const db=openDatabase(process.env.DB_PATH||'data/impulse.sqlite');await seedAdmin(db,process.env);
const origin=process.env.APP_ORIGIN||'http://127.0.0.1:4330';
const server=createApp({db,origin,botToken:process.env.TELEGRAM_BOT_TOKEN,botUsername:process.env.TELEGRAM_BOT_USERNAME,webhookSecret:process.env.TELEGRAM_WEBHOOK_SECRET});
const port=Number(process.env.PORT||4330),host=process.env.IP||process.env.HOST||'127.0.0.1';server.listen(port,host,()=>console.log(`Импульс: ${origin} · база пользователей подключена · вход администратора по логину`));
const timer=process.env.TELEGRAM_BOT_TOKEN?setInterval(()=>void drainOutbox(db,telegramClient(process.env.TELEGRAM_BOT_TOKEN)),30000):null;timer?.unref();
function close(){if(timer)clearInterval(timer);server.close(()=>{db.close();process.exit(0);});}process.on('SIGTERM',close);process.on('SIGINT',close);
