import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomBytes,randomUUID,createHash,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(scryptCallback);
export const token=()=>randomBytes(32).toString('base64url');
export const digest=value=>createHash('sha256').update(value).digest('hex');
export function openDatabase(file){
 if(file!==':memory:')mkdirSync(dirname(resolve(file)),{recursive:true});
 const db=new DatabaseSync(file);db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE COLLATE NOCASE,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','member')),name TEXT NOT NULL,email TEXT,phone TEXT NOT NULL DEFAULT '',birthday TEXT NOT NULL DEFAULT '',bio TEXT NOT NULL DEFAULT '',telegram_chat_id TEXT UNIQUE,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,csrf TEXT NOT NULL,expires_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
 CREATE TABLE IF NOT EXISTS login_limits(key TEXT PRIMARY KEY,attempts INTEGER NOT NULL,expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS telegram_links(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS telegram_updates(id INTEGER PRIMARY KEY,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS telegram_outbox(id TEXT PRIMARY KEY,chat_id TEXT NOT NULL,text TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,available_at INTEGER NOT NULL,created_at INTEGER NOT NULL,locked_until INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);return db;
}
export async function hashPassword(password){
 if(typeof password!=='string'||password.length<12||password.length>128)throw Error('Пароль должен содержать от 12 до 128 символов.');
 const salt=randomBytes(16).toString('hex');const hash=await scrypt(password,salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024});return `scrypt:${salt}:${hash.toString('hex')}`;
}
export async function checkPassword(password,stored){
 if(typeof password!=='string'||password.length>128)return false;
 const [,salt,key]=stored.split(':');const actual=await scrypt(password,salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024});const expected=Buffer.from(key,'hex');return expected.length===actual.length&&timingSafeEqual(actual,expected);
}
export function publicUser(u){return {id:u.id,username:u.username,role:u.role,name:u.name,email:u.email||'',phone:u.phone,birthday:u.birthday,bio:u.bio,telegramLinked:Boolean(u.telegram_chat_id),createdAt:u.created_at};}
export async function createUser(db,{username,password,name,role='member',email=null}){
 username=String(username||'').trim().toLowerCase();name=String(name||'').trim();
 if(!/^[a-z0-9_.-]{3,40}$/.test(username))throw Error('Логин: 3–40 латинских букв, цифр, точек, дефисов или подчёркиваний.');
 if(!name||name.length>100)throw Error('Укажите имя длиной до 100 символов.');
 if(!['admin','member'].includes(role))throw Error('Неизвестная роль.');
 if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Некорректная почта.');
 const passwordHash=await hashPassword(password),id=randomUUID();
 try{db.prepare('INSERT INTO users(id,username,password_hash,role,name,email,created_at) VALUES(?,?,?,?,?,?,?)').run(id,username,passwordHash,role,name,email,Date.now());}catch(e){if(e.code?.startsWith('ERR_SQLITE'))throw Error('Такой логин уже занят.');throw e;}
 return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id));
}
export async function seedAdmin(db,env){if(db.prepare("SELECT 1 FROM users WHERE role='admin'").get())return;if(!env.ADMIN_PASSWORD)throw Error('Для первого запуска задайте ADMIN_PASSWORD в .env (12–128 символов).');await createUser(db,{username:env.ADMIN_USERNAME||'admin',password:env.ADMIN_PASSWORD,name:'Администратор',role:'admin'});}
export function createSession(db,userId,now=Date.now()){
 const value=token(),csrf=token();db.prepare('DELETE FROM sessions WHERE expires_at<?').run(now);db.prepare('INSERT INTO sessions(hash,user_id,csrf,expires_at) VALUES(?,?,?,?)').run(digest(value),userId,csrf,now+7*86400000);return {value,csrf};
}
export function findSession(db,value,now=Date.now()){if(!value||value.length>100)return null;return db.prepare('SELECT users.*,sessions.csrf,sessions.hash AS session_hash FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.hash=? AND sessions.expires_at>?').get(digest(value),now)||null;}
export function createLink(db,userId,now=Date.now()){
 const value=token();db.prepare('DELETE FROM telegram_links WHERE user_id=? OR expires_at<?').run(userId,now);db.prepare('INSERT INTO telegram_links(hash,user_id,expires_at) VALUES(?,?,?)').run(digest(value),userId,now+10*60000);return value;
}
export function consumeLink(db,value,chatId,now=Date.now()){
 const link=db.prepare('SELECT * FROM telegram_links WHERE hash=? AND expires_at>?').get(digest(value),now);if(!link)return false;
 const owner=db.prepare('SELECT id FROM users WHERE telegram_chat_id=?').get(String(chatId));if(owner&&owner.id!==link.user_id)return false;
 db.prepare('UPDATE users SET telegram_chat_id=? WHERE id=?').run(String(chatId),link.user_id);db.prepare('DELETE FROM telegram_links WHERE hash=?').run(digest(value));return true;
}
export function queueMessage(db,chatId,text,id=randomUUID()) {db.prepare('INSERT OR IGNORE INTO telegram_outbox(id,chat_id,text,available_at,created_at) VALUES(?,?,?,?,?)').run(id,String(chatId),text,Date.now(),Date.now());}
