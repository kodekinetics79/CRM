// Display labels for the enumerations the fundraising routes accept (see server/production/fundraisingRules.js).
const list=pairs=>Object.freeze(pairs.map(([value,label])=>Object.freeze({value,label})));

export const GIFT_TYPES=list([['cash','Cash'],['in_kind','In-kind'],['grant','Grant'],['fee_payment','Fee payment'],['employee_giving','Employee giving'],['sponsorship','Sponsorship']]);
export const PAYMENT_METHODS=list([['check','Check'],['cash','Cash'],['credit_card','Credit card'],['ach','ACH transfer'],['payroll','Payroll deduction'],['in_kind','In-kind']]);
export const GIFT_KINDS=list([['one_time','One-time'],['recurring','Recurring'],['pledge_payment','Pledge payment'],['matching','Matching'],['planned','Planned giving']]);
export const GIFT_STATUSES=list([['posted','Posted'],['voided','Voided'],['refunded','Refunded']]);
export const ACK_CHANNELS=list([['email','Email'],['phone','Phone'],['meeting','Meeting'],['post','Post']]);
export const CAMPAIGN_TYPES=list([['annual','Annual'],['capital','Capital'],['major_gifts','Major gifts'],['planned_giving','Planned giving'],['matching_gifts','Matching gifts'],['peer_to_peer','Peer to peer']]);
export const CAMPAIGN_STATUSES=list([['planned','Planned'],['active','Active'],['completed','Completed']]);
export const DESIGNATION_STATUSES=list([['active','Active'],['inactive','Inactive']]);
export const PLEDGE_FREQUENCIES=list([['monthly','Monthly'],['quarterly','Quarterly'],['annual','Annual']]);
export const PLEDGE_STATUSES=list([['active','Active'],['paused','Paused'],['cancelled','Cancelled']]);
export const RECEIPT_STATUSES=list([['prepared','Prepared'],['issued','Issued'],['voided','Voided']]);
export const SUMMARY_GROUPS=list([['campaign','Campaign'],['designation','Designation'],['fiscal_year','Fiscal year'],['month','Month']]);
export const MONTHS=list([[1,'January'],[2,'February'],[3,'March'],[4,'April'],[5,'May'],[6,'June'],[7,'July'],[8,'August'],[9,'September'],[10,'October'],[11,'November'],[12,'December']]);

export const labelOf=(options,value,fallback='—')=>options.find(item=>item.value===value)?.label??(value??fallback);

// Status is always shown as text with a glyph so it never depends on colour alone.
export const STATUS_GLYPH=Object.freeze({posted:'●',voided:'✕',refunded:'↩',active:'●',inactive:'○',paused:'❚❚',cancelled:'✕',planned:'○',completed:'✓',prepared:'○',issued:'●'
    ,Received:'✓',Overdue:'!',Scheduled:'○'
    ,Cancelled:'✕',Paused:'❚❚','Partially received':'◐'});

// "Scholarships › Named scholarship": designations form a tree through parentDesignationId, so a flat select shows the path.
export function designationPath(designation,all){
  const byId=new Map(all.map(item=>[item.designationId,item])),names=[];
  const seen=new Set();
  for(let current=designation;current&&!seen.has(current.designationId);current=byId.get(current.parentDesignationId)){seen.add(current.designationId);names.unshift(current.name);}
  return names.join(' › ');
}
// Only active designations can receive new gifts; `keep` lists ids already on a gift being corrected.
export function designationOptions(designations,keep=[]){
  return designations.filter(item=>item.status==='active'||keep.includes(item.designationId))
    .map(item=>({value:item.designationId,label:item.status==='active'?designationPath(item,designations):`${designationPath(item,designations)} (inactive)`}))
    .sort((a,b)=>a.label.localeCompare(b.label));
}
