import React,{useMemo} from 'react';
import FundraisingActionDialog from './FundraisingActionDialog.jsx';
import FundraisingDialog from './FundraisingDialog.jsx';
import {errorState,loadingState,useResource} from './FundraisingStates.jsx';
import {createFundraisingApi} from './fundraisingApi.js';
import {todayIso} from './fundraisingForms.js';

const ASSESSMENT=[{value:'None provided',label:'No goods or services were provided'},{value:'Provided',label:'Goods or services were provided'}];
const CLASSIFICATION=[{value:'Contribution',label:'Contribution'},{value:'Exchange payment',label:'Exchange payment'}];

// Which extra facts a receipt needs depends on the gift type (mirrors the server's classification rules).
export function receiptExtraFields(giftType){
  if(giftType==='in_kind')return [{name:'noncashDescription',label:'Description of the donated property',type:'textarea',required:true,maxLength:2000,help:'No value is assigned to in-kind gifts on the receipt.'}];
  if(giftType==='sponsorship')return [
    {name:'benefitsDescription',label:'Goods or services provided to the sponsor',type:'textarea',required:true,maxLength:2000},
    {name:'benefitValue',label:'Value of those benefits',type:'money',required:true,allowZero:true,help:'Enter 0.00 if the sponsor received nothing of value.'}
  ];
  if(giftType==='cash')return [
    {name:'benefitsAssessment',label:'Goods or services assessment',type:'select',required:true,options:ASSESSMENT,placeholder:'Choose an assessment'},
    {name:'revenueClassification',label:'Classification',type:'select',required:true,options:CLASSIFICATION,placeholder:'Choose a classification'},
    {name:'benefitsDescription',label:'Description of goods or services provided',type:'textarea',maxLength:2000,help:'Only used when goods or services were provided.'},
    {name:'benefitValue',label:'Value of goods or services provided',type:'money',allowZero:true,help:'Only used when goods or services were provided.',
      validate:(value,values)=>values.benefitsAssessment==='Provided'&&(value===null||!values.benefitsDescription)?'Describe the goods or services and give their value.':null}
  ];
  return [];
}

// Optional extras are sent only when they apply; the server rejects unrelated keys.
export function receiptExtras(giftType,values){
  if(giftType==='in_kind')return {noncashDescription:values.noncashDescription};
  if(giftType==='sponsorship')return {benefitsDescription:values.benefitsDescription,benefitValueCents:values.benefitValue};
  if(giftType==='cash'){
    const provided=values.benefitsAssessment==='Provided';
    return {benefitsAssessment:values.benefitsAssessment,revenueClassification:values.revenueClassification,...(provided?{benefitsDescription:values.benefitsDescription,benefitValueCents:values.benefitValue}:{})};
  }
  return {};
}

// Prepares a receipt for a gift, or a replacement for a voided receipt (`reissueOf`). Needs an approved receipt profile.
export function ReceiptPrepareDialog({client,gift,reissueOf=null,onClose,onReload,onDone}){
  const api=useMemo(()=>createFundraisingApi(client),[client]),profile=useResource(signal=>api.getReceiptProfile({signal}),[client]);
  const title=reissueOf?'Prepare replacement receipt':'Prepare receipt';
  if(profile.status==='loading'&&profile.data===null)return <FundraisingDialog title={title} onClose={onClose} idPrefix="fr-prepare">{loadingState('Opening the receipt profile…')}</FundraisingDialog>;
  if(profile.status==='error'&&profile.data===null)return <FundraisingDialog title={title} onClose={onClose} idPrefix="fr-prepare">{errorState(profile.error,{onRetry:profile.reload})}</FundraisingDialog>;
  if(!profile.data)return <FundraisingDialog title={title} onClose={onClose} idPrefix="fr-prepare"><p role="status">An owner or admin must approve a receipt profile in Settings before receipts can be prepared.</p></FundraisingDialog>;
  const fields=[...(reissueOf?[{name:'reason',label:'Reason for the replacement',type:'textarea',required:true,maxLength:2000}]:[]),...receiptExtraFields(gift.giftType)];
  return <FundraisingActionDialog title={title} idPrefix="fr-prepare" fields={fields} submitLabel={title} onClose={onClose} onReload={onReload}
    description={`Uses receipt profile version ${profile.data.profileVersion}. The prepared receipt is frozen; review it before issuing.`}
    onSubmit={async values=>{
      const extras=receiptExtras(gift.giftType,values),version=profile.data.profileVersion;
      onDone(reissueOf?await api.reissueReceipt(reissueOf.receiptId,{reason:values.reason,profileVersion:version,...extras}):await api.prepareReceipt({giftId:gift.giftId,profileVersion:version,...extras}));
    }}/>;
}

// Issuing records that a printed, hand-signed receipt was handed over. The digest pins the exact snapshot that was reviewed.
export function ReceiptIssueDialog({client,receipt,today=todayIso(),onClose,onReload,onDone}){
  const api=useMemo(()=>createFundraisingApi(client),[client]);
  return <FundraisingActionDialog title="Issue receipt" idPrefix="fr-issue" submitLabel="Issue receipt" onClose={onClose} onReload={onReload}
    description="Issuing assigns the next receipt number. It cannot be edited afterwards; a mistake is corrected by voiding and replacing it."
    intro={<p className="fr-help">Channel: printed, hand-signed receipt.</p>}
    fields={[
      {name:'issueDate',label:'Issue date',type:'date',required:true,defaultToday:true,min:receipt.snapshot?.gift?.giftDate,max:today,help:'On or after the gift date and not in the future.'},
      {name:'printed',label:'This receipt was printed',type:'checkbox',mustBeTrue:'Confirm the receipt was printed.'},
      {name:'handSigned',label:'This receipt was signed by hand',type:'checkbox',mustBeTrue:'Confirm the receipt was signed by hand.'}
    ]}
    onSubmit={async values=>onDone(await api.issueReceipt(receipt.receiptId,{expectedVersion:receipt.version,snapshotSha256:receipt.snapshotSha256,issueDate:values.issueDate,channel:'print',printed:true,handSigned:true}))}/>;
}

export function ReceiptVoidDialog({client,receipt,onClose,onReload,onDone}){
  const api=useMemo(()=>createFundraisingApi(client),[client]);
  return <FundraisingActionDialog title="Void receipt" idPrefix="fr-void-receipt" submitLabel="Void receipt" onClose={onClose} onReload={onReload}
    description="The receipt number is kept and shown as voided. A replacement can be prepared afterwards."
    fields={[{name:'reason',label:'Reason',type:'textarea',required:true,maxLength:2000}]}
    onSubmit={async values=>onDone(await api.voidReceipt(receipt.receiptId,{expectedVersion:receipt.version,reason:values.reason}))}/>;
}
