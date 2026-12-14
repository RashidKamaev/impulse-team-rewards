import {createServer} from 'node:http';
import {readFile,stat,realpath} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {timingSafeEqual} from 'node:crypto';
import {createUser,publicUser,checkPassword,hashPassword,createSession,findSession,createLink,digest,queueMessage} from './database.mjs';
import {telegramClient,handleUpdate,drainOutbox} from './telegram.mjs';
import {accountPage,escapeHtml} from './pages.mjs';
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.ico':'image/x-icon'};
const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const fail=(status,message)=>Object.assign(new Error(message),{status});
async function body(req){if(!req.headers['content-type']?.startsWith('application/json'))throw fail(415,'Нужен JSON.');let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>32768)throw fail(413,'Запрос слишком большой.');chunks.push(chunk);}try{const value=JSON.parse(Buffer.concat(chunks).toString());if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;}catch{throw fail(400,'Некорректный JSON.');}}
function send(res,status,value,type='application/json; charset=utf-8'){res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(type.startsWith('application/json')?JSON.stringify(value):value);}
function redirect(res,url){res.writeHead(303,{Location:url,'Cache-Control':'no-store'});res.end();}
export function createApp({db,origin,dist='dist',botToken='',botUsername='',webhookSecret='',telegramFetch=fetch}){
 const appOrigin=new URL(origin).origin,secure=appOrigin.startsWith('https://'),call=telegramClient(botToken,telegramFetch),distRoot=resolve(dist),assetsRoot=resolve('server/public');
 const cookie=(value,maxAge=604800)=>`impulse_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure?'; Secure':''}`;
 let authActive=0;
 const server=createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  try{
   const url=new URL(req.url||'/',appOrigin),path=url.pathname.replace(/\/$/,'')||'/';
   if(path==='/api/health'&&req.method==='GET'){send(res,200,{ok:true});return;}
   if(path==='/api/telegram/webhook'){
    if(req.method!=='POST')throw fail(405,'Только POST.');if(!botToken||!webhookSecret||!safeEqual(req.headers['x-telegram-bot-api-secret-token'],webhookSecret))throw fail(403,'Доступ запрещён.');
    handleUpdate(db,await body(req),appOrigin);send(res,200,{ok:true});void drainOutbox(db,call);return;
   }
   const value=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('impulse_session='))?.slice(16);const user=findSession(db,value);
   if(path==='/api/login'){
    if(req.method!=='POST')throw fail(405,'Только POST.');if(req.headers.origin!==appOrigin)throw fail(403,'Недопустимый источник запроса.');
    const data=await body(req),username=String(data.username||'').toLowerCase().trim(),now=Date.now();const limitKey=digest(username+'|'+(req.socket.remoteAddress||''));
    db.prepare('DELETE FROM login_limits WHERE expires_at<?').run(now);const limit=db.prepare('SELECT attempts FROM login_limits WHERE key=?').get(limitKey);if((limit?.attempts||0)>=8||authActive>=3)throw fail(429,'Слишком много попыток. Повторите позже.');
    db.prepare('INSERT INTO login_limits(key,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1').run(limitKey,now+15*60000);
    const account=db.prepare('SELECT * FROM users WHERE username=?').get(username);const fallback=db.prepare("SELECT password_hash FROM users WHERE role='admin' LIMIT 1").get()?.password_hash;authActive++;let valid;try{valid=await checkPassword(data.password,account?.password_hash||fallback);}finally{authActive--;}
    if(!account||!valid)throw fail(401,'Неверный логин или пароль.');db.prepare('DELETE FROM login_limits WHERE key=?').run(limitKey);const session=createSession(db,account.id);res.setHeader('Set-Cookie',cookie(session.value));send(res,200,{user:publicUser(account),csrf:session.csrf});return;
   }
   if(path==='/login'&&req.method==='GET'){send(res,200,accountPage({kind:'login'}),'text/html; charset=utf-8');return;}
   if(path.startsWith('/api/')){
    if(!user)throw fail(401,'Нужно войти в аккаунт.');
    if(req.method==='GET'&&path==='/api/session'){send(res,200,{user:publicUser(user),csrf:user.csrf});return;}
    if(req.method==='GET'&&path==='/api/admin/users'){if(user.role!=='admin')throw fail(403,'Нужны права администратора.');send(res,200,{users:db.prepare('SELECT * FROM users ORDER BY created_at').all().map(publicUser)});return;}
    if(req.method!=='POST')throw fail(405,'Метод не поддерживается.');if(req.headers.origin!==appOrigin||!safeEqual(req.headers['x-csrf-token'],user.csrf))throw fail(403,'Обновите страницу и повторите действие.');
    const data=await body(req);
    if(path==='/api/logout'){db.prepare('DELETE FROM sessions WHERE hash=?').run(user.session_hash);res.setHeader('Set-Cookie',cookie('',0));send(res,200,{ok:true});return;}
    if(path==='/api/profile'){
     const name=String(data.name||'').trim(),email=String(data.email||'').trim(),phone=String(data.phone||'').trim(),birthday=String(data.birthday||'').trim(),bio=String(data.bio||'').trim();
     if(!name||name.length>100||email.length>254||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))||phone.length>40||bio.length>1000||(birthday&&!/^\d{4}-\d{2}-\d{2}$/.test(birthday)))throw fail(400,'Проверьте поля профиля.');
     db.prepare('UPDATE users SET name=?,email=?,phone=?,birthday=?,bio=? WHERE id=?').run(name,email||null,phone,birthday,bio,user.id);send(res,200,{user:publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id))});return;
    }
    if(path==='/api/password'){if(authActive>=3)throw fail(429,'Повторите позже.');authActive++;try{if(!await checkPassword(data.currentPassword,user.password_hash))throw fail(400,'Текущий пароль неверен.');const hash=await hashPassword(data.password);db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash,user.id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);}finally{authActive--;}res.setHeader('Set-Cookie',cookie('',0));send(res,200,{ok:true});return;}
    if(path==='/api/admin/users'){if(user.role!=='admin')throw fail(403,'Нужны права администратора.');if(authActive>=3)throw fail(429,'Повторите позже.');authActive++;try{const created=await createUser(db,{username:data.username,password:data.password,name:data.name,email:data.email||null,role:'member'});send(res,201,{user:created});}finally{authActive--;}return;}
    if(path==='/api/telegram/link'){if(!botToken||!botUsername)throw fail(503,'Бот ещё не настроен.');const link=createLink(db,user.id);send(res,200,{url:`https://t.me/${botUsername}?start=link_${link}`});return;}
    if(path==='/api/telegram/unlink'){db.prepare('UPDATE users SET telegram_chat_id=NULL WHERE id=?').run(user.id);db.prepare('DELETE FROM telegram_links WHERE user_id=?').run(user.id);if(user.telegram_chat_id)db.prepare('DELETE FROM telegram_outbox WHERE chat_id=?').run(user.telegram_chat_id);send(res,200,{ok:true});return;}
    if(path==='/api/telegram/test'){if(!user.telegram_chat_id)throw fail(400,'Сначала подключите Telegram.');const key=`telegram_test:${user.id}`,last=Number(db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value||0);if(Date.now()-last<60000)throw fail(429,'Повторить проверку можно через минуту.');queueMessage(db,user.telegram_chat_id,'Проверка связи: Импульс подключён. Ваши уведомления будут приходить сюда.');db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,String(Date.now()));send(res,202,{ok:true});void drainOutbox(db,call);return;}
    throw fail(404,'Такого API нет.');
   }
   if(!['GET','HEAD'].includes(req.method))throw fail(405,'Метод не поддерживается.');
   const publicAsset=path.startsWith('/server-assets/')||path.startsWith('/_astro/')||path.startsWith('/assets/')||path==='/logo.svg';
   if(!publicAsset&&!user){redirect(res,'/login');return;}
   if(path.startsWith('/admin')&&user?.role!=='admin')throw fail(403,'Нужны права администратора.');
   if(path==='/account'||path==='/admin/users'){send(res,200,accountPage({kind:path==='/account'?'account':'users',user:publicUser(user),csrf:user.csrf,users:path==='/admin/users'?db.prepare('SELECT * FROM users ORDER BY created_at').all().map(publicUser):[]}),'text/html; charset=utf-8');return;}
   const root=path.startsWith('/server-assets/')?assetsRoot:distRoot;let relative=decodeURIComponent(path.startsWith('/server-assets/')?path.slice(15):path).replace(/^[/\\]+/,'');let file=resolve(root,relative||'index.html');if(!file.startsWith(root+sep))throw fail(404,'Страница не найдена.');
   try{if((await stat(file)).isDirectory())file=resolve(file,'index.html');file=await realpath(file);if(!file.startsWith(root+sep))throw Error();}catch{throw fail(404,'Страница не найдена.');}
   let content=await readFile(file);if(extname(file)==='.html'&&user){const meta=escapeHtml(JSON.stringify(publicUser(user)));content=Buffer.from(content.toString().replace('</head>',`<meta name="impulse-user" content="${meta}"></head>`).replace('</body>','<script type="module" src="/server-assets/bridge.js"></script></body>'));}
   res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':extname(file)==='.html'?'no-store':'public,max-age=3600'});res.end(req.method==='HEAD'?undefined:content);
  }catch(error){const status=error.status||400;send(res,status,{error:status>=500?'Ошибка сервера. Повторите позже.':error.code?'Не удалось выполнить действие.':error.message});}
 });
 server.requestTimeout=30000;server.headersTimeout=10000;
 return server;
}
