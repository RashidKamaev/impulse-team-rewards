import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {PGlite} from '@electric-sql/pglite';
import * as s from '../server/cloud/store.mjs';
import {digest,checkPassword} from '../server/cloud/security.mjs';
import {createHandler} from '../server/cloud/handler.mjs';
const password='A-long-test-password-42';
test('PostgreSQL accounts, atomic Telegram links, leases, retries and HTTP authorization',async t=>{
 const db=new PGlite();await db.waitReady;
 try{
 await s.initialize(db,{ADMIN_PASSWORD:password});await s.initialize(db,{ADMIN_PASSWORD:'different-password-42'});
 const admin=await s.getUser(db,'admin');
 await t.test('initialization is idempotent, email optional, hashes and sessions protected',async()=>{
  assert.equal((await s.listUsers(db)).length,1);assert.equal(admin.email,null);assert.equal(await checkPassword(password,admin.password_hash),true);
  const session=await s.createSession(db,admin.id,1000);assert.equal((await s.findSession(db,session.value,2000)).id,admin.id);assert.equal(await s.findSession(db,session.value,8*86400000),null);
  assert.equal((await db.query('SELECT hash FROM impulse_sessions')).rows[0].hash,digest(session.value));
 });
 const member=await s.createUser(db,{username:'student',name:'Студент',password});
 await t.test('single-use Telegram link ignores groups and deduplicates retries',async()=>{
  const link=await s.createLink(db,member.id);const update={update_id:101,message:{chat:{id:42,type:'private'},from:{id:42},text:`/start link_${link}`}};
  await s.handleUpdate(db,{...update,update_id:100,message:{...update.message,chat:{id:-100,type:'group'}}},'https://demo.example');
  assert.equal((await s.getUser(db,'student')).telegram_chat_id,null);
  await s.handleUpdate(db,update,'https://demo.example');await s.handleUpdate(db,update,'https://demo.example');
  assert.equal((await s.getUser(db,'student')).telegram_chat_id,'42');assert.equal((await db.query('SELECT * FROM impulse_outbox')).rows.length,1);
  assert.equal(await db.transaction(tx=>s.consumeLink(tx,link,43)),false);
  const other=await s.createLink(db,admin.id);assert.equal(await db.transaction(tx=>s.consumeLink(tx,other,42)),false);
  const expired=await s.createLink(db,admin.id,1000);assert.equal(await db.transaction(tx=>s.consumeLink(tx,expired,43,700000)),false);
 });
 await t.test('outbox leases prevent two workers claiming one message and retry failures',async()=>{
  const claimed=await s.claimJob(db);assert.ok(claimed);assert.equal(await s.claimJob(db),null);
  await db.query('UPDATE impulse_outbox SET locked_until=0');
  await s.drainOutbox(db,async()=>{throw Error('temporary failure');});const failed=(await db.query('SELECT * FROM impulse_outbox')).rows[0];assert.equal(failed.attempts,1);assert.ok(Number(failed.available_at)>Date.now());
  await db.query('UPDATE impulse_outbox SET available_at=0');let delivered=0;await s.drainOutbox(db,async()=>{delivered++;});assert.equal(delivered,1);assert.equal((await db.query('SELECT * FROM impulse_outbox')).rows.length,0);
 });
 await t.test('database rate limits apply across calls and expire',async()=>{assert.equal(await s.limit(db,'test-key',1,60000,1000),true);assert.equal(await s.limit(db,'test-key',1,60000,1001),false);assert.equal(await s.limit(db,'test-key',1,60000,62000),true);});
 await t.test('HTTP flow enforces login, roles, CSRF, webhook secret and private HTML',async()=>{
  const origin='https://demo.example';let deliveries=0;
  const handler=createHandler({db,origin,botToken:'fake-token',botUsername:'test_bot',webhookSecret:'webhook-test',cronSecret:'cron-test',telegramFetch:async()=>{deliveries++;return new Response(JSON.stringify({ok:true,result:{}}));}});
  const server=createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
  const request=(path,data,cookie='',csrf='',custom={})=>fetch(base+path,{method:data===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':csrf,...custom},body:data===undefined?undefined:JSON.stringify(data),redirect:'manual'});
  try{
   for(const path of ['/','/index.html','/admin','/admin/index.html','/admin/users/index.html'])assert.equal((await request(path)).status,303,path);
   assert.equal((await request('/api/session')).status,401);assert.equal((await request('/api/telegram/flush')).status,403);
   assert.equal((await request('/api/login',{username:'admin',password},'','',{Origin:'https://other.example'})).status,403);
   const login=await request('/api/login',{username:'admin',password});assert.equal(login.status,200);assert.match(login.headers.get('set-cookie'),/Secure/);const cookie=login.headers.get('set-cookie').split(';')[0],session=await login.json();
   assert.equal((await request('/api/profile',{name:'Changed'},cookie,'bad')).status,403);
   assert.equal((await request('/api/profile',{name:'Changed',birthday:'2026-02-31'},cookie,session.csrf)).status,400);
   const profile=await request('/api/profile',{name:'Имя из базы',bio:'Профиль'},cookie,session.csrf);assert.equal(profile.status,200);assert.equal((await profile.json()).user.name,'Имя из базы');
   const page=await request('/',undefined,cookie);assert.equal(page.status,200);assert.match(page.headers.get('cache-control'),/no-store/);assert.match(await page.text(),/impulse-user/);
   const created=await request('/api/admin/users',{username:'third',name:'Третий',password,role:'admin'},cookie,session.csrf);assert.equal(created.status,201);assert.equal((await created.json()).user.role,'member');
   const ml=await request('/api/login',{username:'student',password});const mc=ml.headers.get('set-cookie').split(';')[0],ms=await ml.json();
   for(const path of ['/admin','/admin/index.html','/admin/users','/api/admin/users'])assert.equal((await request(path,undefined,mc)).status,403,path);
   assert.equal((await request('/api/admin/users',{username:'fourth',name:'4',password},mc,ms.csrf)).status,403);
   assert.equal((await request('/api/telegram/webhook',{update_id:102})).status,403);
   const update={update_id:102,message:{chat:{id:42,type:'private'},from:{id:42},text:'/profile'}};
   assert.equal((await request('/api/telegram/webhook',update,'','',{'x-telegram-bot-api-secret-token':'webhook-test'})).status,200);assert.equal(deliveries,1);
   await request('/api/telegram/webhook',update,'','',{'x-telegram-bot-api-secret-token':'webhook-test'});assert.equal(deliveries,1);
   assert.equal((await request('/api/telegram/test',{},mc,ms.csrf)).status,202);assert.equal(deliveries,2);
   assert.equal((await request('/api/telegram/test',{},mc,ms.csrf)).status,429);
   await request('/api/logout',{},cookie,session.csrf);assert.equal((await request('/api/session',undefined,cookie)).status,401);
   await request('/api/password',{currentPassword:password,password:'New-strong-password-42'},mc,ms.csrf);assert.equal((await request('/api/session',undefined,mc)).status,401);
  }finally{await new Promise(r=>server.close(r));}
 });
 }finally{await db.close();}
});
