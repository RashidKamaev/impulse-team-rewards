import {randomBytes,createHash,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(scryptCallback);
export const token=()=>randomBytes(32).toString('base64url');
export const digest=value=>createHash('sha256').update(value).digest('hex');
export const fail=(status,message)=>Object.assign(new Error(message),{status});
export const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export async function hashPassword(password){
 if(typeof password!=='string'||password.length<12||password.length>128)throw fail(400,'Пароль должен содержать от 12 до 128 символов.');
 const salt=randomBytes(16).toString('hex');const key=await scrypt(password,salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024});return `scrypt:${salt}:${key.toString('hex')}`;
}
export async function checkPassword(password,stored){
 if(typeof password!=='string'||password.length>128||!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored||''))return false;
 const [,salt,key]=stored.split(':');const actual=await scrypt(password,salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024});return timingSafeEqual(actual,Buffer.from(key,'hex'));
}
export function publicUser(u){return {id:u.id,username:u.username,role:u.role,name:u.name,email:u.email||'',phone:u.phone,birthday:u.birthday,bio:u.bio,telegramLinked:Boolean(u.telegram_chat_id),createdAt:Number(u.created_at)};}
