import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {token,digest,fail,hashPassword,publicUser} from './security.mjs';
const one=async(db,sql,args=[]) => (await db.query(sql,args)).rows[0]||null;
export async function initialize(db,env){
 const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
 await db.transaction(async tx=>{
  await tx.query('SELECT pg_advisory_xact_lock(728134209)');
  for(const statement of schema.split(';').filter(v=>v.trim()))await tx.query(statement);
  if(!await one(tx,"SELECT id FROM impulse_users WHERE role='admin' LIMIT 1")){
   if(!env.ADMIN_PASSWORD)throw Error('ADMIN_PASSWORD is required for first initialization');
   await createUser(tx,{username:env.ADMIN_USERNAME||'admin',name:'Администратор',password:env.ADMIN_PASSWORD,role:'admin'});
  }
 });
}
export async function createUser(db,{username,password,name,role='member',email=null}){
 username=String(username||'').trim().toLowerCase();name=String(name||'').trim();email=String(email||'').trim();
 if(!/^[a-z0-9_.-]{3,40}$/.test(username))throw fail(400,'Логин: 3–40 латинских букв, цифр, точек, дефисов или подчёркиваний.');
 if(!name||name.length>100||email.length>254||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))throw fail(400,'Проверьте имя и почту.');
 if(!['admin','member'].includes(role))throw fail(400,'Неизвестная роль.');
 const hash=await hashPassword(password);
 try{return publicUser(await one(db,'INSERT INTO impulse_users(id,username,password_hash,role,name,email,created_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[randomUUID(),username,hash,role,name,email||null,Date.now()]));}
 catch(error){if(error.code==='23505')throw fail(409,'Такой логин уже занят.');throw error;}
}
export const getUser=(db,username)=>one(db,'SELECT * FROM impulse_users WHERE username=$1',[username]);
export const listUsers=async db=>(await db.query('SELECT * FROM impulse_users ORDER BY created_at')).rows.map(publicUser);
export const getFallbackHash=async db=>(await one(db,"SELECT password_hash FROM impulse_users WHERE role='admin' LIMIT 1"))?.password_hash;
export async function createSession(db,userId,now=Date.now()){
 const value=token(),csrf=token();await db.query('INSERT INTO impulse_sessions(hash,user_id,csrf,expires_at) VALUES($1,$2,$3,$4)',[digest(value),userId,csrf,now+7*86400000]);return {value,csrf};
}
export function findSession(db,value,now=Date.now()){
 if(typeof value!=='string'||value.length>100||!value)return null;
 return one(db,'SELECT u.*,s.csrf,s.hash AS session_hash FROM impulse_sessions s JOIN impulse_users u ON u.id=s.user_id WHERE s.hash=$1 AND s.expires_at>$2',[digest(value),now]);
}
export const logout=(db,hash)=>db.query('DELETE FROM impulse_sessions WHERE hash=$1',[hash]);
export async function limit(db,key,max,windowMs,now=Date.now()){
 const row=await one(db,`INSERT INTO impulse_limits(key,attempts,expires_at) VALUES($1,1,$2)
 ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN impulse_limits.expires_at<=$3 THEN 1 ELSE impulse_limits.attempts+1 END,
 expires_at=CASE WHEN impulse_limits.expires_at<=$3 THEN $2 ELSE impulse_limits.expires_at END RETURNING attempts`,[key,now+windowMs,now]);
 return row.attempts<=max;
}
export async function saveProfile(db,id,data){
 const name=String(data.name||'').trim(),email=String(data.email||'').trim(),phone=String(data.phone||'').trim(),birthday=String(data.birthday||'').trim(),bio=String(data.bio||'').trim();
 const validDate=!birthday||(/^\d{4}-\d{2}-\d{2}$/.test(birthday)&&!Number.isNaN(Date.parse(birthday))&&new Date(birthday).toISOString().slice(0,10)===birthday);
 if(!name||name.length>100||email.length>254||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))||phone.length>40||bio.length>1000||!validDate)throw fail(400,'Проверьте поля профиля.');
 return publicUser(await one(db,'UPDATE impulse_users SET name=$1,email=$2,phone=$3,birthday=$4,bio=$5 WHERE id=$6 RETURNING *',[name,email||null,phone,birthday,bio,id]));
}
export async function changePassword(db,id,password){const hash=await hashPassword(password);await db.transaction(async tx=>{await tx.query('UPDATE impulse_users SET password_hash=$1 WHERE id=$2',[hash,id]);await tx.query('DELETE FROM impulse_sessions WHERE user_id=$1',[id]);});}
export async function createLink(db,userId,now=Date.now()){
 const value=token();await db.query('INSERT INTO impulse_telegram_links(hash,user_id,expires_at) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET hash=EXCLUDED.hash,expires_at=EXCLUDED.expires_at',[digest(value),userId,now+600000]);return value;
}
export async function consumeLink(tx,value,chatId,now=Date.now()){
 // Serialize competing links for one Telegram chat across all function instances.
 await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[String(chatId)]);
 const link=await one(tx,'SELECT * FROM impulse_telegram_links WHERE hash=$1 AND expires_at>$2 FOR UPDATE',[digest(value),now]);if(!link)return false;
 const owner=await one(tx,'SELECT id FROM impulse_users WHERE telegram_chat_id=$1',[String(chatId)]);if(owner&&owner.id!==link.user_id)return false;
 const old=await one(tx,'SELECT telegram_chat_id FROM impulse_users WHERE id=$1 FOR UPDATE',[link.user_id]);
 if(old?.telegram_chat_id&&old.telegram_chat_id!==String(chatId))await tx.query('DELETE FROM impulse_outbox WHERE chat_id=$1',[old.telegram_chat_id]);
 await tx.query('UPDATE impulse_users SET telegram_chat_id=$1 WHERE id=$2',[String(chatId),link.user_id]);await tx.query('DELETE FROM impulse_telegram_links WHERE hash=$1',[digest(value)]);return true;
}
export async function unlink(db,userId){await db.transaction(async tx=>{const user=await one(tx,'SELECT telegram_chat_id FROM impulse_users WHERE id=$1 FOR UPDATE',[userId]);await tx.query('UPDATE impulse_users SET telegram_chat_id=NULL WHERE id=$1',[userId]);await tx.query('DELETE FROM impulse_telegram_links WHERE user_id=$1',[userId]);if(user?.telegram_chat_id)await tx.query('DELETE FROM impulse_outbox WHERE chat_id=$1',[user.telegram_chat_id]);});}
export const queue=(db,chat,text,id=randomUUID())=>db.query('INSERT INTO impulse_outbox(id,chat_id,text,available_at,created_at) VALUES($1,$2,$3,$4,$4) ON CONFLICT(id) DO NOTHING',[id,String(chat),text,Date.now()]);
export async function handleUpdate(db,update,origin){
 if(!Number.isSafeInteger(update?.update_id))throw fail(400,'Некорректное обновление.');
 await db.transaction(async tx=>{
  const inserted=await tx.query('INSERT INTO impulse_telegram_updates(id,created_at) VALUES($1,$2) ON CONFLICT(id) DO NOTHING RETURNING id',[update.update_id,Date.now()]);if(!inserted.rows.length)return;
  const m=update.message;if(m?.chat?.type!=='private'||String(m.chat.id)!==String(m.from?.id)||typeof m.text!=='string')return;
  const [command,payload]=m.text.trim().split(/\s+/,2),cmd=command.split('@')[0];let reply;
  if(cmd==='/start'&&payload?.startsWith('link_'))reply=await consumeLink(tx,payload.slice(5),m.chat.id)?'Готово! Telegram привязан к вашей учётной записи в Импульсе.':'Ссылка недействительна, истекла или Telegram уже связан с другим аккаунтом. Создайте новую ссылку на сайте.';
  else if(cmd==='/profile'){const u=await one(tx,'SELECT name,username FROM impulse_users WHERE telegram_chat_id=$1',[String(m.chat.id)]);reply=u?`Вы подключены к Импульсу.\nИмя: ${u.name}\nЛогин: ${u.username}`:'Аккаунт пока не привязан. Откройте настройки аккаунта на сайте и нажмите «Подключить Telegram».';}
  else if(cmd==='/site')reply=`Открыть Импульс: ${origin}`;
  else if(cmd==='/stop'){const u=await one(tx,'UPDATE impulse_users SET telegram_chat_id=NULL WHERE telegram_chat_id=$1 RETURNING id',[String(m.chat.id)]);if(u)await tx.query('DELETE FROM impulse_telegram_links WHERE user_id=$1',[u.id]);await tx.query('DELETE FROM impulse_outbox WHERE chat_id=$1',[String(m.chat.id)]);reply='Telegram отключён от учётной записи.';}
  else reply='Привет! Это Импульс — учебная платформа командных достижений.\n/profile — статус подключения\n/site — открыть сайт\n/stop — отключить Telegram\n/help — помощь\n\nДля привязки откройте настройки аккаунта на сайте. Пароль боту не нужен.';
  await queue(tx,m.chat.id,reply,`update:${update.update_id}`);
 });
}
export async function claimJob(db,now=Date.now()){
 const lease=token();return one(db,`UPDATE impulse_outbox SET locked_until=$1,lease=$2 WHERE id=(SELECT id FROM impulse_outbox WHERE available_at<=$3 AND locked_until<=$3 ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,[now+60000,lease,now]);
}
export async function drainOutbox(db,call,{max=3,budgetMs=35000}={}){
 const start=Date.now();let sent=0;
 while(sent<max&&Date.now()-start<budgetMs){const job=await claimJob(db);if(!job)break;
  try{await call('sendMessage',{chat_id:job.chat_id,text:job.text});await db.query('DELETE FROM impulse_outbox WHERE id=$1 AND lease=$2',[job.id,job.lease]);sent++;}
  catch(error){const wait=Math.max(Number(error.retryAfter)||0,Math.min(3600,15*2**Math.min(job.attempts,8)));await db.query('UPDATE impulse_outbox SET attempts=attempts+1,available_at=$1,locked_until=0,lease=NULL WHERE id=$2 AND lease=$3',[Date.now()+wait*1000,job.id,job.lease]);break;}
 }
 return sent;
}
export async function cleanup(db){const now=Date.now();for(const table of ['impulse_sessions','impulse_telegram_links','impulse_limits'])await db.query(`DELETE FROM ${table} WHERE expires_at<$1`,[now]);await db.query('DELETE FROM impulse_telegram_updates WHERE created_at<$1',[now-30*86400000]);}
