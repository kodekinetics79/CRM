import React,{useMemo} from 'react';
import GrantsFormDialog from './GrantsFormDialog.jsx';
import {changedOnly} from './fundraisingForms.js';
import {labelOf} from './fundraisingLabels.js';
import {createGrantsApi} from './grantsApi.js';
import {DOCUMENT_STATUSES,KIND_CATEGORY,MILESTONE_KINDS,eligibleEvidence,eligibleOwners} from './grantsLabels.js';

const REASON={name:'reason',label:'Reason',type:'textarea',required:true,maxLength:2000,help:'Recorded in the grant history.'};

// Create (no `milestone`) or edit (open milestone) one milestone. Both carry the grant version (`expectedGrantVersion`); an edit also carries the
// milestone version and sends only what changed. Owners are limited to active owner/admin/staff members; a reminder is optional and clears with null.
export function MilestoneFormDialog({client,grant,milestone=null,members,onClose,onDone,onReload}){
  const api=useMemo(()=>createGrantsApi(client),[client]),owners=eligibleOwners(members).map(item=>({value:item.identityId,label:`${item.displayName} (${item.role})`}));
  const reminder=milestone?.reminderDaysBefore;
  const fields=()=>[
    {name:'name',label:'Name',type:'text',required:true,maxLength:250,value:milestone?.name||''},
    {name:'kind',label:'Kind',type:'select',required:true,options:MILESTONE_KINDS,placeholder:'Choose a kind',value:milestone?.kind||''},
    {name:'dueDate',label:'Due date',type:'date',required:true,value:milestone?.dueDate||''},
    {name:'ownerIdentityId',label:'Owner',type:'select',required:true,options:owners,placeholder:'Choose an owner',value:milestone?.ownerIdentityId||''},
    {name:'reminderDaysBefore',label:'Remind the owner this many days before (optional)',type:'number',min:1,max:90,value:reminder===null||reminder===undefined?'':String(reminder),
      help:'Creates a CRM task for the owner on that day. Leave empty for no reminder.'}
  ];
  async function submit(values){
    const reminderValue=values.reminderDaysBefore===''?null:values.reminderDaysBefore;
    if(!milestone){
      const body={expectedGrantVersion:grant.version,name:values.name,kind:values.kind,dueDate:values.dueDate,ownerIdentityId:values.ownerIdentityId};
      if(reminderValue!==null)body.reminderDaysBefore=reminderValue;
      onDone('Milestone added.',await api.createMilestone(grant.grantId,body));
      return;
    }
    const changes=changedOnly(milestone,{...values,reminderDaysBefore:reminderValue},['name','kind','dueDate','ownerIdentityId','reminderDaysBefore']);
    if(!Object.keys(changes).length){onDone('No changes to save.',milestone);return;}
    onDone('Milestone changed.',await api.updateMilestone(milestone.milestoneId,{expectedVersion:milestone.version,expectedGrantVersion:grant.version,...changes}));
  }
  return <GrantsFormDialog title={milestone?'Edit milestone':'Add milestone'} idPrefix={milestone?'gr-milestone-edit':'gr-milestone-add'} client={client} fields={fields} onClose={onClose} onReload={onReload}
    submitLabel={milestone?'Save milestone':'Add milestone'} onSubmit={submit}
    description={milestone?'Only an open milestone can be edited.':'Application, report and agreement deadlines each have an owner. Completing one needs evidence.'}/>;
}

// Completing a milestone is evidence-backed: the document must be on this grant, final or submitted, and match the milestone kind; a reference and an
// explicit confirmation are required. The server re-checks the document, its checksum and the dates.
export function MilestoneCompleteDialog({client,grant,milestone,documents,access,today,onClose,onDone,onReload}){
  const api=useMemo(()=>createGrantsApi(client),[client]),eligible=eligibleEvidence(documents,milestone,{admin:Boolean(access?.admin)}),category=KIND_CATEGORY[milestone.kind];
  const options=eligible.map(item=>({value:item.documentId,
    label:`${item.title} (${item.evidenceDate}, ${labelOf(DOCUMENT_STATUSES,item.docStatus)}${item.visibility==='admin'?', owner and admin only':''})`}));
  const fields=values=>[
    {name:'documentId',label:'Evidence document',type:'select',required:true,options,placeholder:'Choose a document',help:`Only final or submitted ${category} documents registered on this grant are offered.`},
    {name:'completedOn',label:'Completed on',type:'date',required:true,value:today,min:eligible.find(item=>item.documentId===values.documentId)?.evidenceDate,max:today,help:'On or after the evidence date; not in the future.'},
    {name:'reference',label:'Reference',type:'textarea',required:true,maxLength:2000,help:'Say where the evidence was filed or sent.'},
    {name:'confirmed',label:'I confirm this evidence shows the milestone is complete',type:'checkbox',mustBeTrue:'Confirm the evidence before completing.'}
  ];
  return <GrantsFormDialog title="Complete milestone" idPrefix="gr-milestone-complete" client={client} fields={fields} onClose={onClose} onReload={onReload} submitLabel="Complete milestone"
    description={`Completing "${milestone.name}" needs evidence that is already registered on this grant.`}
    blocked={eligible.length?null:`Register a final or submitted ${category} document first, then complete this milestone.`}
    onSubmit={async values=>onDone('Milestone completed.',await api.completeMilestone(milestone.milestoneId,{expectedVersion:milestone.version,expectedGrantVersion:grant.version,
      completedOn:values.completedOn,documentId:values.documentId,reference:values.reference,confirmed:true}))}/>;
}

export function MilestoneReopenDialog({client,milestone,onClose,onDone,onReload}){
  const api=useMemo(()=>createGrantsApi(client),[client]);
  return <GrantsFormDialog title="Reopen milestone" idPrefix="gr-milestone-reopen" client={client} fields={[REASON]} onClose={onClose} onReload={onReload} submitLabel="Reopen milestone"
    description="Reopening clears the completion details from the milestone. They stay in the grant history."
    onSubmit={async values=>onDone('Milestone reopened.',await api.reopenMilestone(milestone.milestoneId,{expectedVersion:milestone.version,reason:values.reason}))}/>;
}
