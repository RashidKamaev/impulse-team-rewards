import {consumeLink,queueMessage} from './database.mjs';
export function telegramClient(botToken,fetchImpl=fetch){
 return async(method,data={})=>{
  if(!botToken)throw Error('Telegram ещё не настроен.');
  let response;try{response=await fetchImpl(`https://api.telegram.org/bot${botToken}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(method==='getUpdates'?35000:12000)});}catch{throw Error('Не удалось связаться с Telegram.');}
  let result;try{result=await response.json();}catch{throw Error('Telegram вернул некорректный ответ.');}
  if(!response.ok||!result.ok){const err=new Error(`Ошибка Telegram API (${result.error_code||response.status}).`);err.retryAfter=result.parameters?.retry_after;throw err;}
  return result.result;
 };
}
export function handleUpdate(db,update,origin){
 if(!Number.isSafeInteger(update?.update_id))return;
 if(db.prepare('SELECT 1 FROM telegram_updates WHERE id=?').get(update.update_id))return;
 db.exec('BEGIN IMMEDIATE');try{
  const message=update.message;
  if(message?.chat?.type==='private'&&String(message.chat.id)===String(message.from?.id)&&typeof message.text==='string'){
   const [command,payload]=message.text.trim().split(/\s+/,2);const cmd=command.split('@')[0];let reply;
   if(cmd==='/start'&&payload?.startsWith('link_')){reply=consumeLink(db,payload.slice(5),message.chat.id)?'Готово! Telegram привязан к вашей учётной записи в Импульсе. Команда /profile покажет статус подключения.':'Ссылка недействительна, истекла или этот Telegram уже связан с другой учётной записью. Создайте новую ссылку в настройках аккаунта.';}
   else if(cmd==='/profile'){const user=db.prepare('SELECT name,username FROM users WHERE telegram_chat_id=?').get(String(message.chat.id));reply=user?`Вы подключены к Импульсу.\nИмя: ${user.name}\nЛогин: ${user.username}`:'Аккаунт пока не привязан. Откройте настройки аккаунта на сайте и нажмите «Подключить Telegram».';}
   else if(cmd==='/site'){reply=origin.startsWith('https://')?`Открыть Импульс: ${origin}`:'Сайт пока работает локально на компьютере владельца. Публичная ссылка появится после размещения на хостинге.';}
   else if(cmd==='/stop'){db.prepare('UPDATE users SET telegram_chat_id=NULL WHERE telegram_chat_id=?').run(String(message.chat.id));db.prepare('DELETE FROM telegram_outbox WHERE chat_id=?').run(String(message.chat.id));reply='Telegram отключён от учётной записи. Подключить его снова можно в настройках сайта.';}
   else if(cmd==='/start'||cmd==='/help'){reply='Привет! Это Импульс — учебная платформа командных достижений.\n\n/profile — статус подключения\n/site — открыть сайт\n/stop — отключить Telegram\n/help — помощь\n\nДля привязки войдите на сайт и откройте настройки аккаунта. Бот не спрашивает ваш пароль.';}
   else reply='Используйте /help, чтобы посмотреть команды.';
   queueMessage(db,message.chat.id,reply,`update:${update.update_id}`);
  }
  db.prepare('INSERT INTO telegram_updates(id,created_at) VALUES(?,?)').run(update.update_id,Date.now());
  db.prepare('DELETE FROM telegram_updates WHERE created_at<?').run(Date.now()-30*86400000);
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
}
let delivering=false;
export async function drainOutbox(db,call){
 if(delivering)return;delivering=true;
 try{for(let count=0;count<10;count++){
  db.exec('BEGIN IMMEDIATE');let job;
  try{job=db.prepare('SELECT * FROM telegram_outbox WHERE available_at<=? AND locked_until<=? ORDER BY created_at LIMIT 1').get(Date.now(),Date.now());if(job)db.prepare('UPDATE telegram_outbox SET locked_until=? WHERE id=?').run(Date.now()+60000,job.id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
  if(!job)break;
  try{await call('sendMessage',{chat_id:job.chat_id,text:job.text});db.prepare('DELETE FROM telegram_outbox WHERE id=?').run(job.id);}catch(e){const wait=Math.max(Number(e.retryAfter)||0,Math.min(3600,15*2**Math.min(job.attempts,8)));db.prepare('UPDATE telegram_outbox SET attempts=attempts+1,available_at=?,locked_until=0 WHERE id=?').run(Date.now()+wait*1000,job.id);}
 }}finally{delivering=false;}
}
