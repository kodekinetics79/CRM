import {randomBytes,scrypt,scryptSync,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

// Legacy evaluator hash format "salt:hex". Shared by the workspace and platform servers so the two cannot drift.
const derive=promisify(scrypt);
const same=(derived,hex)=>timingSafeEqual(derived,Buffer.from(hex,'hex'));
export const passwordHash=password=>{const salt=randomBytes(16).toString('hex');return `${salt}:${scryptSync(password,salt,64).toString('hex')}`;};
export const verifyPassword=(password,stored)=>{try{const [salt,hex]=stored.split(':');return same(scryptSync(password,salt,64),hex);}catch{return false;}};
// Login uses this one: scryptSync would freeze the whole server for the length of every attempt, including attempts on unknown emails.
export const verifyPasswordAsync=async(password,stored)=>{try{const [salt,hex]=stored.split(':');return same(await derive(password,salt,64),hex);}catch{return false;}};
