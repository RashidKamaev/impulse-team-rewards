import pg from 'pg';
export function connectPostgres(connectionString){
 if(!connectionString)throw Error('DATABASE_URL is required');
 const pool=new pg.Pool({connectionString,max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:10000,query_timeout:15000,allowExitOnIdle:true});
 // Never log connection strings or database error details.
 pool.on('error',()=>console.error('PostgreSQL connection interrupted'));
 return {
  query:(sql,params)=>pool.query(sql,params),
  transaction:async fn=>{const client=await pool.connect();try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}},
  close:()=>pool.end()
 };
}
