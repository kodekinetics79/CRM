import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const derive=promisify(scrypt);
// OWASP-listed scrypt setting: N=2^15, r=8, p=3 is 32 MiB per hash. N=2^17 would need 128 MiB and four parallel logins would not fit the 512 MB plan.
const COST={N:2**15,r:8,p:3},KEY_BYTES=64,MAX_N=2**17,MAX_P=16;
const options=({N,r,p})=>({N,r,p,maxmem:128*r*(N+p+1)+1024*1024});

// The cost is stored in the string, so raising it later needs no format change: old hashes keep verifying with their own cost.
export async function hashPassword(password,cost=COST){
 const salt=randomBytes(16).toString('hex'),digest=await derive(password,salt,KEY_BYTES,options(cost));
 return `scrypt-v2:${cost.N}:${cost.r}:${cost.p}:${salt}:${digest.toString('hex')}`;
}

export async function verifyPassword(password,stored){
 try{
  const [version,n,r,p,salt,encoded]=String(stored).split(':'),cost={N:Number(n),r:Number(r),p:Number(p)};
  if(version!=='scrypt-v2'||!salt||!/^[a-f0-9]{128}$/.test(encoded))return false;
  // Bounds guard the memory a stored string can make us allocate.
  if(!Number.isSafeInteger(cost.N)||cost.N<2**14||cost.N>MAX_N||(cost.N&(cost.N-1))!==0||!Number.isSafeInteger(cost.r)||cost.r<1||cost.r>16||!Number.isSafeInteger(cost.p)||cost.p<1||cost.p>MAX_P)return false;
  const actual=await derive(password,salt,KEY_BYTES,options(cost)),expected=Buffer.from(encoded,'hex');
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
 }catch{return false;}
}
