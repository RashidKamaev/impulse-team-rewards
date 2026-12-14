import {readFile,stat,realpath} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fail,safeEqual,digest,checkPassword,publicUser} from './security.mjs';
import * as store from './store.mjs';
import {telegramClient} from './telegram-client.mjs';
import {accountPage,escapeHtml} from '../pages.mjs';
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.ico':'image/x-icon'};
async function body(req){
 if(!req.headers['content-type']?.startsWith('application/json'))throw fail(415,'Нужен JSON.');
 let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>32768)throw fail(413,'Запрос слишком большой.');chunks.push(chunk);}
 try{const value=JSON.parse(Buffer.concat(chunks).toString());if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;}catch{throw fail(400,'Некорректный JSON.');}
}
function send(res,status,value,type='application/json; charset=utf-8'){res.writeHead(status,{'Content-Type':type,'Cache-Control':'private, no-store','Vercel-CDN-Cache-Control':'no-store'});res.end(type.startsWith('application/json')?JSON.stringify(value):value);}
function redirect(res,url){res.writeHead(303,{Location:url,'Cache-Control':'private, no-store'});res.end();}
export function createHandler({db,origin,dist='dist',assets='server/public',botToken='',botUsername='',webhookSecret='',cronSecret='',telegramFetch=fetch,trustVercel=false}){
 const appOrigin=new URL(origin).origin,secure=appOrigin.startsWith('https://'),distRoot=resolve(dist),assetsRoot=resolve(assets),call=telegramClient(botToken,telegramFetch);
 const cookie=(value,maxAge=604800)=>`impulse_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure?'; Secure':''}`;
 let authActive=0;
 return async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  try{
   const url=new URL(req.url||'/',appOrigin);let path;
   try{path=decodeURIComponent(url.pathname);}catch{throw fail(400,'Некорректный адрес.');}
   if(path.includes('\\')||path.includes('\0')||path.split('/').some(p=>p==='..'||p==='.'||p.startsWith('.')))throw fail(404,'Страница не найдена.');
   path=path.replace(/\/+$/,'')||'/';
   if(path==='/api/health'&&req.method==='GET'){await db.query('SELECT 1');send(res,200,{ok:true,database:'postgresql'});return;}
   if(path==='/api/telegram/webhook'){
    if(req.method!=='POST')throw fail(405,'Только POST.');
    if(!botToken||!webhookSecret||!safeEqual(req.headers['x-telegram-bot-api-secret-token'],webhookSecret))throw fail(403,'Доступ запрещён.');
    await store.handleUpdate(db,await body(req),appOrigin);
    // Finish deliveries inside the invocation; do not leave an unawaited promise.
    await store.drainOutbox(db,call);send(res,200,{ok:true});return;
   }
   if(path==='/api/telegram/flush'){
    if(!['GET','POST'].includes(req.method)||!cronSecret||!safeEqual(req.headers.authorization,`Bearer ${cronSecret}`))throw fail(403,'Доступ запрещён.');
    const sent=botToken?await store.drainOutbox(db,call):0;await store.cleanup(db);send(res,200,{ok:true,sent});return;
   }
   const raw=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('impulse_session='))?.slice(16);
   const user=await store.findSession(db,raw);
   if(path==='/api/login'){
    if(req.method!=='POST')throw fail(405,'Только POST.');if(req.headers.origin!==appOrigin)throw fail(403,'Недопустимый источник запроса.');
    const data=await body(req),username=String(data.username||'').toLowerCase().trim();
    if(username.length>40)throw fail(401,'Неверный логин или пароль.');
    const ip=trustVercel?String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0]:req.socket?.remoteAddress||'local';
    if(authActive>=3||!await store.limit(db,`login-ip:${digest(ip)}`,40,900000)||!await store.limit(db,`login-user:${digest(username)}`,8,900000))throw fail(429,'Слишком много попыток. Повторите позже.');
    const account=await store.getUser(db,username);const hash=account?.password_hash||await store.getFallbackHash(db);authActive++;let valid;
    try{valid=await checkPassword(data.password,hash);}finally{authActive--;}
    if(!account||!valid)throw fail(401,'Неверный логин или пароль.');
    const session=await store.createSession(db,account.id);res.setHeader('Set-Cookie',cookie(session.value));send(res,200,{user:publicUser(account),csrf:session.csrf});return;
   }
   if(path==='/login'&&req.method==='GET'){send(res,200,accountPage({kind:'login'}),'text/html; charset=utf-8');return;}
   if(path.startsWith('/api/')){
    if(!user)throw fail(401,'Нужно войти в аккаунт.');
    if(req.method==='GET'&&path==='/api/session'){send(res,200,{user:publicUser(user),csrf:user.csrf});return;}
    if(req.method==='GET'&&path==='/api/admin/users'){if(user.role!=='admin')throw fail(403,'Нужны права администратора.');send(res,200,{users:await store.listUsers(db)});return;}
    if(req.method!=='POST')throw fail(405,'Метод не поддерживается.');
    if(req.headers.origin!==appOrigin||!safeEqual(req.headers['x-csrf-token'],user.csrf))throw fail(403,'Обновите страницу и повторите действие.');
    const data=await body(req);
    if(path==='/api/logout'){await store.logout(db,user.session_hash);res.setHeader('Set-Cookie',cookie('',0));send(res,200,{ok:true});return;}
    if(path==='/api/profile'){send(res,200,{user:await store.saveProfile(db,user.id,data)});return;}
    if(path==='/api/password'){
     if(authActive>=3||!await store.limit(db,`password:${user.id}`,8,900000))throw fail(429,'Повторите позже.');authActive++;
     try{if(!await checkPassword(data.currentPassword,user.password_hash))throw fail(400,'Текущий пароль неверен.');await store.changePassword(db,user.id,data.password);}finally{authActive--;}
     res.setHeader('Set-Cookie',cookie('',0));send(res,200,{ok:true});return;
    }
    if(path==='/api/admin/users'){
     if(user.role!=='admin')throw fail(403,'Нужны права администратора.');if(authActive>=3)throw fail(429,'Повторите позже.');authActive++;
     try{send(res,201,{user:await store.createUser(db,{...data,role:'member'})});}finally{authActive--;}return;
    }
    if(path==='/api/telegram/link'){if(!botToken||!botUsername)throw fail(503,'Бот ещё не настроен.');const link=await store.createLink(db,user.id);send(res,200,{url:`https://t.me/${botUsername}?start=link_${link}`});return;}
    if(path==='/api/telegram/unlink'){await store.unlink(db,user.id);send(res,200,{ok:true});return;}
    if(path==='/api/telegram/test'){
     if(!botToken)throw fail(503,'Бот ещё не настроен.');if(!user.telegram_chat_id)throw fail(400,'Сначала подключите Telegram.');
     if(!await store.limit(db,`telegram-test:${user.id}`,1,60000))throw fail(429,'Повторить проверку можно через минуту.');
     await store.queue(db,user.telegram_chat_id,'Проверка связи: Импульс подключён.');await store.drainOutbox(db,call);send(res,202,{ok:true});return;
    }
    throw fail(404,'Такого API нет.');
   }
   if(!['GET','HEAD'].includes(req.method))throw fail(405,'Метод не поддерживается.');
   const publicAsset=path.startsWith('/server-assets/')||path.startsWith('/_astro/')||path.startsWith('/assets/')||path==='/logo.svg';
   // Only actual assets can bypass login, never HTML placed under an asset prefix.
   if(publicAsset&&!['.css','.js','.svg','.woff2','.png','.ico'].includes(extname(path)))throw fail(404,'Файл не найден.');
   if(!publicAsset&&!user){redirect(res,'/login');return;}
   if((path==='/admin'||path.startsWith('/admin/'))&&user?.role!=='admin')throw fail(403,'Нужны права администратора.');
   if(path==='/account'||path==='/admin/users'){send(res,200,accountPage({kind:path==='/account'?'account':'users',user:publicUser(user),csrf:user.csrf,users:path==='/admin/users'?await store.listUsers(db):[]}),'text/html; charset=utf-8');return;}
   const root=path.startsWith('/server-assets/')?assetsRoot:distRoot;
   const relative=(path.startsWith('/server-assets/')?path.slice(15):path).replace(/^\/+/,'');let file=resolve(root,relative||'index.html');
   if(!file.startsWith(root+sep))throw fail(404,'Страница не найдена.');
   try{if((await stat(file)).isDirectory())file=resolve(file,'index.html');file=await realpath(file);if(!file.startsWith(root+sep))throw Error();}catch{throw fail(404,'Страница не найдена.');}
   if(!mime[extname(file)])throw fail(404,'Файл не найден.');
   let content=await readFile(file);if(extname(file)==='.html'&&user){const meta=escapeHtml(JSON.stringify(publicUser(user)));content=Buffer.from(content.toString().replace('</head>',`<meta name="impulse-user" content="${meta}"></head>`).replace('</body>','<script type="module" src="/server-assets/bridge.js"></script></body>'));}
   res.writeHead(200,{'Content-Type':mime[extname(file)],'Cache-Control':publicAsset?'public,max-age=3600':'private,no-store','Vercel-CDN-Cache-Control':publicAsset?'public,max-age=3600':'no-store'});res.end(req.method==='HEAD'?undefined:content);
  }catch(error){const status=error.status||500;send(res,status,{error:status>=500?'Ошибка сервера. Повторите позже.':error.message});}
 };
}
