import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {backup} from 'node:sqlite';
import {openDatabase} from './database.mjs';
await mkdir('backups',{recursive:true});
const db=openDatabase(process.env.DB_PATH||'data/impulse.sqlite');
const target=resolve('backups',`impulse-${new Date().toISOString().replace(/[:.]/g,'-')}.sqlite`);
await backup(db,target);db.close();console.log(`Резервная копия: ${target}`);
