import React,{useMemo,useState} from 'react';
import {checkField,selectField} from './FundraisingFields.jsx';
import {emptyState,inlineError,useResource} from './FundraisingStates.jsx';
import {grantsGate} from './GrantsStates.jsx';
import {createGrantsApi,describeGrantsError} from './grantsApi.js';
import {MILESTONE_KINDS,MILESTONE_STATUSES,addDays,isOverdue,monthBounds,monthLabel,shiftMonth} from './grantsLabels.js';
import {labelOf} from './fundraisingLabels.js';

const PAGE=100,NONE={mine:false,overdueOnly:false,status:'',kind:''};

// An agenda, not a visual month grid: milestones are grouped under month headings in due-date order, so reading order is the calendar order.
// "Overdue only" looks back one year (the server window is at most 366 days); otherwise one month is shown at a time.
export default function GrantsCalendar({client,identityId,members=[],today,seed=null,onOpen}){
  const api=useMemo(()=>createGrantsApi(client),[client]);
  const [month,setMonth]=useState(today.slice(0,7)),[filters,setFilters]=useState(NONE),[more,setMore]=useState({busy:false,error:null});
  const range=filters.overdueOnly?{from:addDays(today,-365),to:addDays(today,-1),status:'open'}:{...monthBounds(month),status:filters.status};
  const values={...range,kind:filters.kind,ownerIdentityId:filters.mine?identityId:'',limit:PAGE};
  const resource=useResource(signal=>api.listMilestones(values,{signal}),[client,JSON.stringify(values)],seed?.calendar);
  const set=event=>{const {name,type,checked,value}=event.target;setMore({busy:false,error:null});setFilters(current=>({...current,[name]:type==='checkbox'?checked:value}));};
  async function loadMore(){
    if(more.busy||!resource.data?.nextCursor)return;
    setMore({busy:true,error:null});
    try{
      const page=await api.listMilestones({...values,cursor:resource.data.nextCursor});
      resource.setData({milestones:[...resource.data.milestones,...page.milestones.filter(item=>!resource.data.milestones.some(known=>known.milestoneId===item.milestoneId))],nextCursor:page.nextCursor});
      setMore({busy:false,error:null});
    }catch(error){setMore({busy:false,error:describeGrantsError(error)});}
  }
  const gate=grantsGate(resource,{loading:'Opening the calendar…'}),items=resource.data?.milestones||[],owners=new Map(members.map(item=>[item.identityId,item.displayName]));
  const groups=[];
  for(const item of items){
    const key=item.dueDate.slice(0,7);
    if(groups.at(-1)?.key!==key)groups.push({key,items:[]});
    groups.at(-1).items.push(item);
  }
  const heading=filters.overdueOnly?`Showing open milestones that were due before ${today}.`:`Showing milestones due in ${monthLabel(month)}.`;
  return <section className="fr-gifts gr-calendar" aria-labelledby="gr-calendar-title">
    <header className="fr-panel-head"><h2 id="gr-calendar-title">Milestone calendar</h2>
      {filters.overdueOnly?null:<div className="fr-actions">
        <button type="button" className="prod-secondary" onClick={()=>setMonth(shiftMonth(month,-1))}>Previous month</button>
        <button type="button" className="prod-secondary" onClick={()=>setMonth(today.slice(0,7))}>This month</button>
        <button type="button" className="prod-secondary" onClick={()=>setMonth(shiftMonth(month,1))}>Next month</button></div>}</header>
    <p role="status" aria-live="polite" className="gr-live">{heading}</p>
    <div className="fr-filters">
      {checkField({prefix:'gr-calendar',name:'mine',label:'My milestones',checked:filters.mine,onChange:set})}
      {checkField({prefix:'gr-calendar',name:'overdueOnly',label:'Overdue only',checked:filters.overdueOnly,onChange:set})}
      {filters.overdueOnly?null:selectField({prefix:'gr-calendar',name:'status',label:'Status',value:filters.status,onChange:set,placeholder:'Any status',options:MILESTONE_STATUSES})}
      {selectField({prefix:'gr-calendar',name:'kind',label:'Kind',value:filters.kind,onChange:set,placeholder:'Any kind',options:MILESTONE_KINDS})}
    </div>
    {gate||(resource.status==='error'?inlineError(resource.error,{onReload:resource.reload}):null)}
    {!gate&&!items.length?emptyState('No milestones in this window','Try another month or clear the filters.'):null}
    {!gate?groups.map(group=><section key={group.key} aria-labelledby={`gr-cal-${group.key}`}>
      <h3 id={`gr-cal-${group.key}`}>{monthLabel(group.key)}</h3>
      <ul className="gr-agenda">{group.items.map(item=>{
        const late=typeof item.overdue==='boolean'?item.overdue:isOverdue(item,today);
        return <li key={item.milestoneId} className="gr-agenda-item">
          <p><strong>{item.dueDate}</strong> {item.name}{item.adminOnly?<> <span className="fr-flag">Owner and admin only</span></>:null}</p>
          <p>{labelOf(MILESTONE_KINDS,item.kind)} for {item.grantName}. Owner: {owners.get(item.ownerIdentityId)||'Unknown member'}.</p>
          <p>{item.status==='completed'?`Completed ${item.completion?.completedOn||''}`.trim():late?<span className="fr-flag"><span aria-hidden="true">!</span> Overdue</span>:'Open'}</p>
          <button type="button" className="prod-secondary" aria-label={`Open grant ${item.grantName}`} onClick={()=>onOpen(item.grantId)}>Open grant</button></li>;})}</ul>
    </section>):null}
    {inlineError(more.error)}
    {resource.data?.nextCursor?<button type="button" className="prod-secondary" disabled={more.busy} onClick={loadMore}>{more.busy?'Loading…':'Load more milestones'}</button>:null}
  </section>;
}
