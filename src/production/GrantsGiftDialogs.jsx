import React,{useMemo} from 'react';
import GrantsFormDialog from './GrantsFormDialog.jsx';
import {useResource} from './FundraisingStates.jsx';
import {createFundraisingApi} from './fundraisingApi.js';
import {formatMoney,sumCents} from './fundraisingMoney.js';
import {createGrantsApi} from './grantsApi.js';

const REASON={name:'reason',label:'Reason',type:'textarea',required:true,maxLength:2000,help:'Recorded in the grant history.'};

// Linking a gift. Candidate gifts are read through the Fundraising routes (read only): posted, type Grant, from the funder, in the grant currency,
// dated today or earlier and not already linked. The grants service re-checks every rule and the award cap when the link is created.
export function GiftLinkDialog({client,grant,giftLinks=[],today,locale,seedGifts,onClose,onDone,onReload}){
  const api=useMemo(()=>createGrantsApi(client),[client]);
  const gifts=useResource(async signal=>(await createFundraisingApi(client).listGifts({partyId:grant.funderPartyId,status:'posted',limit:100},{signal})).gifts,[client,grant.grantId],seedGifts);
  const active=giftLinks.filter(item=>!item.unlinked),linked=new Set(active.map(item=>item.giftId)),money=cents=>formatMoney(cents,grant.currency,locale);
  const eligible=(gifts.data||[]).filter(item=>item.giftType==='grant'&&item.status==='posted'&&item.partyId===grant.funderPartyId&&item.currency===grant.currency&&item.giftDate<=today&&!linked.has(item.giftId));
  const linkedCents=sumCents(active.map(item=>item.amountCentsAtLink));
  const blocked=gifts.status==='loading'&&gifts.data===null?'Loading eligible gifts…'
    :gifts.status==='error'&&gifts.data===null?(gifts.error?.kind==='forbidden'?'Fundraising must be readable to link gifts. Ask an owner or admin for access.':'Gifts could not be loaded. Close this dialog and try again.')
    :eligible.length?null:'No eligible posted grant gifts from this funder. Record the gift in Fundraising first: type Grant, the same currency, dated today or earlier.';
  const intro=Number.isSafeInteger(grant.awardedCents)
    ?<p className="fr-note">{`${money(grant.awardedCents)} awarded, ${money(linkedCents)} already linked, ${money(Math.max(0,grant.awardedCents-linkedCents))} still available to link.`}</p>
    :<p className="fr-note">No award amount is recorded, so gifts cannot be linked yet.</p>;
  const options=eligible.map(item=>({value:item.giftId,label:[item.giftDate,money(item.amountCents),item.externalRef].filter(Boolean).join(' · ')}));
  return <GrantsFormDialog title="Link a gift" idPrefix="gr-link" client={client} onClose={onClose} onReload={onReload} submitLabel="Link gift" intro={intro} blocked={blocked}
    description="A gift counts toward this grant once linked. Fundraising records are never changed by linking."
    fields={[{name:'giftId',label:'Gift',type:'select',required:true,options,placeholder:'Choose a gift'}]}
    onSubmit={async values=>{await api.linkGift(grant.grantId,values.giftId);onDone('Gift linked.');}}/>;
}

export function GiftUnlinkDialog({client,link,onClose,onDone,onReload}){
  const api=useMemo(()=>createGrantsApi(client),[client]);
  return <GrantsFormDialog title="Unlink gift" idPrefix="gr-unlink" client={client} fields={[REASON]} onClose={onClose} onReload={onReload} submitLabel="Unlink gift"
    description="The gift stops counting toward this grant. It can be linked again later."
    onSubmit={async values=>{await api.unlinkGift(link.linkId,{expectedVersion:link.version,reason:values.reason});onDone('Gift unlinked.');}}/>;
}
