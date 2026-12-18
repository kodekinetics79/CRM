import React,{useMemo,useState} from 'react';
import FundraisingActionDialog from './FundraisingActionDialog.jsx';
import {selectField} from './FundraisingFields.jsx';
import {emptyState,inlineError,resourceGate,statusBadge,useResource} from './FundraisingStates.jsx';
import {createFundraisingApi,describeFundraisingError} from './fundraisingApi.js';
import {changedOnly} from './fundraisingForms.js';
import {useDonorNames} from './fundraisingDonors.js';
import {PLEDGE_FREQUENCIES,PLEDGE_STATUSES,labelOf} from './fundraisingLabels.js';
import {centsToDecimal,formatMoney} from './fundraisingMoney.js';

const PAGE=100;

export const pledgeFields=(reference,pledge=null)=>[
  ...(pledge?[]:[{name:'donor',label:'Donor',type:'donor',required:true}]),
  {name:'name',label:'Pledge name',type:'text',required:true,maxLength:250,value:pledge?.name},
  {name:'amount',label:'Total pledged',type:'money',required:true,value:pledge?centsToDecimal(pledge.amountCents):'',help:pledge?'Cannot be lowered below what has been received.':undefined},
  {name:'startDate',label:'First installment due',type:'date',required:true,value:pledge?.startDate},
  {name:'installments',label:'Number of installments',type:'number',required:true,min:1,max:120,value:pledge?String(pledge.installments):'12'},
  {name:'frequency',label:'Frequency',type:'select',required:true,options:PLEDGE_FREQUENCIES,value:pledge?.frequency||'monthly'},
  {name:'designationId',label:'Designation',type:'select',
    options:(reference?.designations||[]).filter(item=>item.status==='active'||item.designationId===pledge?.designationId).map(item=>({value:item.designationId,label:item.name})),
    placeholder:'None',value:pledge?.designationId||''},
  {name:'campaignId',label:'Campaign',type:'select',options:(reference?.campaigns||[]).map(item=>({value:item.campaignId,label:item.name})),placeholder:'None',value:pledge?.campaignId||''},
  ...(pledge?[{name:'status',label:'Status',type:'select',required:true,options:PLEDGE_STATUSES,value:pledge.status}]:[]),
  {name:'notes',label:'Notes',type:'textarea',maxLength:4000,value:pledge?.notes||''}
];

// Pledge register: the schedule is derived by the server (never stored), so overdue and balance are shown as returned.
export default function FundraisingPledges({client,access,currency,reference,donors,locale,seed=null,onReload}){
  const api=useMemo(()=>createFundraisingApi(client),[client]);
  const [status,setStatus]=useState(''),[dialog,setDialog]=useState(null),[more,setMore]=useState({busy:false,error:null});
  const resource=useResource(signal=>api.listPledges({status,limit:PAGE},{signal}),[client,status],seed?.pledges);
  const names=useDonorNames(donors,(resource.data||[]).map(item=>item.partyId)),money=cents=>formatMoney(cents,currency,locale);
  const gate=resourceGate(resource,{loading:'Opening pledges…'}),pledges=resource.data||[];
  const close=()=>setDialog(null),saved=()=>{setDialog(null);resource.reload();};
  async function loadMore(){
    setMore({busy:true,error:null});
    try{const page=await api.listPledges({status,limit:PAGE,offset:pledges.length});resource.setData([...pledges,...page]);setMore({busy:false,error:null});}
    catch(error){setMore({busy:false,error:describeFundraisingError(error)});}
  }
  const create=<FundraisingActionDialog title="Record pledge" idPrefix="fr-pledge" client={client} submitLabel="Record pledge" fields={pledgeFields(reference)} onClose={close} onReload={onReload}
    onSubmit={async values=>{
      await api.createPledge({partyId:values.donor.partyId,name:values.name,amountCents:values.amount,startDate:values.startDate,installments:values.installments,frequency:values.frequency,
        ...(values.designationId?{designationId:values.designationId}:{}),...(values.campaignId?{campaignId:values.campaignId}:{}),...(values.notes?{notes:values.notes}:{})});
      saved();
    }}/>;
  const editing=dialog?.pledge,edit=editing?<FundraisingActionDialog title="Edit pledge" idPrefix="fr-pledge-edit" client={client} submitLabel="Save pledge"
     fields={pledgeFields(reference,editing)}
     onClose={close} onReload={()=>{close();resource.reload();}}
    onSubmit={async values=>{
      const next={name:values.name,amountCents:values.amount,startDate:values.startDate,installments:values.installments,frequency:values.frequency,
        designationId:values.designationId||null,campaignId:values.campaignId||null,
        status:values.status,notes:values.notes||null};
      const body=changedOnly(editing,next,Object.keys(next));
      if(!Object.keys(body).length)throw Object.assign(new Error('Change at least one field before saving.'),{status:400});
      await api.updatePledge(editing.pledgeId,{expectedVersion:editing.version,...body});
      saved();
    }}/>:null;
  return <section className="fr-pledges" aria-labelledby="fr-pledges-title">
    <header className="fr-panel-head"><h2 id="fr-pledges-title">Pledges</h2>{access.canWrite?<button type="button" onClick={()=>setDialog({name:'create'})}>Record pledge</button>:null}</header>
    <form className="fr-filters" aria-label="Pledge filters" onSubmit={event=>event.preventDefault()}>
      {selectField({prefix:'fr-pledges',name:'status',label:'Status',value:status,onChange:event=>setStatus(event.target.value),placeholder:'Any status',options:PLEDGE_STATUSES})}
    </form>
    {gate||(!pledges.length?emptyState('No pledges','Record a pledge to track its balance and installments.')
      :<div className="fr-table-wrap"><table className="fr-table"><caption>Pledges with applied receipts and remaining commitment</caption>
        <thead><tr>
        <th scope="col">Pledge</th>
        <th scope="col">Donor</th>
        <th scope="col">Pledged</th>
        <th scope="col">Applied receipts</th>
        <th scope="col">Remaining commitment</th>
        <th scope="col">Overdue</th>
        <th scope="col">Status</th>
        <th scope="col">Schedule</th>{access.canWrite?
        <th scope="col"><span className="sr-only">Actions</span></th>:null}</tr></thead>
        <tbody>{pledges.map(item=><tr key={item.pledgeId}><th scope="row">{item.name}<br/><small>{labelOf(PLEDGE_FREQUENCIES,item.frequency)}, {item.installments} installments from {item.startDate}</small></th>
          <td>{names(item.partyId)}</td><td className="fr-num">{money(item.amountCents)}</td><td className="fr-num">{money(item.receivedCents)}</td><td className="fr-num">{money(item.balanceCents)}</td>
          <td className="fr-num">{item.overdueCents>0?<><strong>{money(item.overdueCents)}</strong> <span className="fr-flag"><span aria-hidden="true">!</span> Overdue</span></>:money(0)}</td>
          <td>{statusBadge(item.status,PLEDGE_STATUSES)}</td>
          <td><details><summary>Installments ({item.schedule?.length||0})</summary>
            <table className="fr-table fr-nested"><caption className="sr-only">Installment schedule for {item.name}</caption>
              <thead><tr><th scope="col">Due</th><th scope="col">Amount</th><th scope="col">Received</th><th scope="col">Balance</th><th scope="col">Status</th></tr></thead>
              <tbody>{(item.schedule||[]).map(row=><tr key={row.dueDate}><th scope="row">{row.dueDate}</th><td className="fr-num">{money(row.amountCents)}</td><td className="fr-num">{money(row.receivedCents)}</td>
                <td className="fr-num">{money(row.balanceCents)}</td><td>{statusBadge(row.status,[])}</td></tr>)}</tbody></table></details></td>
          {access.canWrite?<td><button type="button" className="prod-secondary" aria-label={`Edit pledge ${item.name}`} onClick={()=>setDialog({name:'edit',pledge:item})}>Edit</button></td>:null}</tr>)}</tbody>
      </table></div>)}
    {inlineError(more.error)}
    {pledges.length&&pledges.length%PAGE===0?<button type="button" className="prod-secondary" disabled={more.busy} onClick={loadMore}>{more.busy?'Loading…':'Load more pledges'}</button>:null}
    {dialog?.name==='create'?create:null}{dialog?.name==='edit'?edit:null}
  </section>;
}
