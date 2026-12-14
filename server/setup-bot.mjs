import {telegramClient} from './telegram.mjs';
const call=telegramClient(process.env.TELEGRAM_BOT_TOKEN);
try{
 const bot=await call('getMe');
 await call('setMyCommands',{commands:[{command:'start',description:'Начать работу'},{command:'profile',description:'Статус подключения аккаунта'},{command:'site',description:'Открыть Импульс'},{command:'stop',description:'Отключить Telegram'},{command:'help',description:'Помощь'}]});
 await call('setMyDescription',{description:'Импульс — учебная платформа командных достижений. Подключите аккаунт на сайте и получайте уведомления. Бот никогда не запрашивает пароль.'});
 await call('setMyShortDescription',{short_description:'Импульс: ваш вклад имеет значение. Учебный проект.'});
 if(process.argv.includes('--webhook')){
  const origin=process.env.APP_ORIGIN||'';if(!origin.startsWith('https://'))throw Error('Для webhook нужен публичный APP_ORIGIN с HTTPS.');
  if(!/^[A-Za-z0-9_-]{32,256}$/.test(process.env.TELEGRAM_WEBHOOK_SECRET||''))throw Error('Задайте TELEGRAM_WEBHOOK_SECRET.');
  await call('setWebhook',{url:`${origin}/api/telegram/webhook`,secret_token:process.env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:['message']});
 }
 console.log(`Подключён бот @${bot.username}. Команды и описание обновлены. Токен не выводится.`);
}catch(e){console.error(e.message);process.exitCode=1;}
