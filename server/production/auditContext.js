import {AsyncLocalStorage} from 'node:async_hooks';

const storage=new AsyncLocalStorage();
export const runWithAuditSession=(session,fn)=>storage.run(session,fn);
export const currentAuditSession=()=>storage.getStore()??null;
