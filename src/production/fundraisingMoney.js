// Money helpers for the fundraising pack. Amounts are integer cents everywhere; decimal text is parsed digit by digit
// (never through floating-point arithmetic) so values such as 4.35 or 0.1+0.2 stay exact.

export const MAX_MONEY_CENTS=1_000_000_000_000;

const DECIMAL=/^(\d+)(?:\.(\d+))?$/;

export function parseMoneyToCents(input,{allowZero=false}={}){
  const text=typeof input==='string'?input.trim():'';
  const fail=message=>({ok:false,message});
  if(!text)return fail('Enter an amount.');
  if(text.startsWith('-'))return fail('Amounts cannot be negative.');
  const match=DECIMAL.exec(text);
  if(!match)return fail('Enter digits with an optional decimal point, without commas, symbols or exponents.');
  const [,whole,fraction='']=match;
  if(fraction.length>2)return fail('Use at most two decimal places.');
  const cents=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
  if(cents>BigInt(MAX_MONEY_CENTS))return fail('Amount is too large.');
  if(cents===0n&&!allowZero)return fail('Enter an amount greater than zero.');
  return {ok:true,cents:Number(cents)};
}

export function centsToDecimal(cents){
  if(!Number.isSafeInteger(cents))throw new RangeError('Money must be a safe integer number of cents.');
  const digits=String(Math.abs(cents)).padStart(3,'0');
  return `${cents<0?'-':''}${digits.slice(0,-2)}.${digits.slice(-2)}`;
}

export function formatMoney(cents,currency,locale){
  if(typeof cents!=='number'||!Number.isSafeInteger(cents))return '—';
  const decimal=centsToDecimal(cents),digits={minimumFractionDigits:2,maximumFractionDigits:2};
  try{
    // Intl accepts an exact decimal string, so large values are never rounded through a float.
    return new Intl.NumberFormat(locale,currency?{style:'currency',currency,...digits}:digits).format(decimal);
  }catch{
    return currency?`${decimal} ${currency}`:decimal;
  }
}

export function sumCents(values){
  let total=0;
  for(const value of values){
    if(!Number.isSafeInteger(value))throw new RangeError('Money must be a safe integer number of cents.');
    total+=value;
    if(!Number.isSafeInteger(total))throw new RangeError('The total is too large to add exactly.');
  }
  return total;
}

export function allocationRemainder(totalCents,amountsCents){
  const allocatedCents=sumCents(amountsCents),known=Number.isSafeInteger(totalCents);
  const remainingCents=known?totalCents-allocatedCents:null;
  return {allocatedCents,remainingCents,balanced:known&&remainingCents===0};
}
