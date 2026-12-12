import React,{useMemo} from 'react';
import FundraisingActionDialog from './FundraisingActionDialog.jsx';
import FundraisingDialog from './FundraisingDialog.jsx';
import {errorState,loadingState,useResource} from './FundraisingStates.jsx';
import {createFundraisingApi} from './fundraisingApi.js';
import {todayIso} from './fundraisingForms.js';
import {formatMoney} from './fundraisingMoney.js';

// Dialogs for the annual employee receipt lifecycle. They mirror the individual receipt dialogs (FundraisingReceiptDialogs.jsx):
// the same print and hand-sign confirmations, the same approved-profile gate, the same one-dialog-per-action shape.

// Preparation and replacement both need an approved receipt profile; this renders the loading, error and "ask an owner" states.
function useProfileGate(client,title,idPrefix,onClose){
  const api=useMemo(()=>createFundraisingApi(client),[client]),profile=useResource(signal=>api.getReceiptProfile({signal}),[client]);
  const shell=content=><FundraisingDialog title={title} onClose={onClose} idPrefix={idPrefix}>{content}</FundraisingDialog>;
  if(profile.status==='loading'&&profile.data===null)return {api,gate:shell(loadingState('Opening the receipt profile…'))};
  if(profile.status==='error'&&profile.data===null)return {api,gate:shell(errorState(profile.error,{onRetry:profile.reload}))};
  if(!profile.data)return {api,gate:shell(<p role="status">An owner or admin must approve a receipt profile in Settings before receipts can be prepared.</p>)};
  return {api,profile:profile.data,gate:null};
}

// Prepares an annual receipt for exactly what was just checked: the employee, year, currency, gift count and total.
export function AnnualReceiptPrepareDialog({client,request,locale,onClose,onReload,onDone}){
  const {api,profile,gate}=useProfileGate(client,'Prepare annual receipt','fr-annual-prepare',onClose);
  if(gate)return gate;
  const total=formatMoney(request.totalCents,request.currency,locale);
  return <FundraisingActionDialog title="Prepare annual receipt" idPrefix="fr-annual-prepare" fields={[]} submitLabel="Prepare annual receipt" onClose={onClose} onReload={onReload}
    description={`${request.giftCount} gift${request.giftCount===1?'':'s'} from ${request.partyName||'this employee'} in ${request.calendarYear}, ${total} in total. `
      +`Uses receipt profile version ${profile.profileVersion}. The prepared receipt is frozen; review it before issuing.`}
    onSubmit={async()=>onDone(await api.prepareAnnualReceipt({partyId:request.partyId,calendarYear:request.calendarYear,currency:request.currency,profileVersion:profile.profileVersion}))}/>;
}

const latestGiftDate=receipt=>(receipt.gifts||receipt.snapshot?.gifts||[]).reduce((latest,item)=>(item.giftDate>latest?item.giftDate:latest),'')||undefined;

// Issuing records that a printed, hand-signed annual receipt was handed over. The preparation digest pins the exact snapshot that was reviewed.
export function AnnualReceiptIssueDialog({client,receipt,today=todayIso(),onClose,onReload,onDone}){
  const api=useMemo(()=>createFundraisingApi(client),[client]);
  return <FundraisingActionDialog title="Issue annual receipt" idPrefix="fr-annual-issue" submitLabel="Issue annual receipt" onClose={onClose} onReload={onReload}
    description="Issuing assigns the next receipt number. It cannot be edited afterwards; a mistake is corrected by voiding and replacing it."
    intro={<p className="fr-help">Channel: printed, hand-signed receipt.</p>}
    fields={[
      {name:'issueDate',label:'Issue date',type:'date',required:true,defaultToday:true,min:latestGiftDate(receipt),max:today,help:'On or after the last gift date and not in the future.'},
      {name:'printed',label:'This receipt was printed',type:'checkbox',mustBeTrue:'Confirm the receipt was printed.'},
      {name:'handSigned',label:'This receipt was signed by hand',type:'checkbox',mustBeTrue:'Confirm the receipt was signed by hand.'}
    ]}
    onSubmit={async values=>onDone(await api.issueAnnualReceipt(receipt.annualReceiptId,
      {expectedVersion:receipt.version,preparationDigest:receipt.snapshotSha256,channel:'print',printed:true,handSigned:true,issueDate:values.issueDate}))}/>;
}

export function AnnualReceiptVoidDialog({client,receipt,onClose,onReload,onDone}){
  const api=useMemo(()=>createFundraisingApi(client),[client]);
  return <FundraisingActionDialog title="Void annual receipt" idPrefix="fr-annual-void" submitLabel="Void annual receipt" onClose={onClose} onReload={onReload}
    description="The receipt number, if one was assigned, is kept and shown as voided. Its gifts are released and a replacement can be prepared afterwards."
    fields={[{name:'reason',label:'Reason',type:'textarea',required:true,maxLength:2000}]}
    onSubmit={async values=>onDone(await api.voidAnnualReceipt(receipt.annualReceiptId,{expectedVersion:receipt.version,reason:values.reason}))}/>;
}

// A replacement for a voided annual receipt: a fresh snapshot under the current approved profile.
export function AnnualReceiptReplaceDialog({client,receipt,onClose,onReload,onDone}){
  const {api,profile,gate}=useProfileGate(client,'Prepare replacement annual receipt','fr-annual-replace',onClose);
  if(gate)return gate;
  return <FundraisingActionDialog title="Prepare replacement annual receipt" idPrefix="fr-annual-replace" submitLabel="Prepare replacement annual receipt" onClose={onClose} onReload={onReload}
    description={`Uses receipt profile version ${profile.profileVersion}. The gifts are collected again, so the replacement may differ from the voided receipt.`}
    fields={[{name:'reason',label:'Reason for the replacement',type:'textarea',required:true,maxLength:2000}]}
    onSubmit={async values=>onDone(await api.reissueAnnualReceipt(receipt.annualReceiptId,{expectedVersion:receipt.version,reason:values.reason,profileVersion:profile.profileVersion}))}/>;
}
