import React,{useRef,useState} from 'react';
import FundraisingDialog from './FundraisingDialog.jsx';
import {specField} from './FundraisingFields.jsx';
import {inlineError,useFocusFirstError} from './FundraisingStates.jsx';
import {initialValuesOf,validateFields} from './fundraisingForms.js';
import {describeGrantsError} from './grantsApi.js';
import GrantsFunderPicker from './GrantsFunderPicker.jsx';

// The one dialog every grants action uses. `fields` is a list of field specs (see fundraisingForms.js) or a function of the current values, so a
// dialog can reveal follow-up fields once a choice is made. A spec of type 'funder' renders the organization-only funder picker.
// `blocked` states why nothing can be submitted yet. `onSubmit(values)` gets cleaned values (money as integer cents) and may throw: the error is
// shown inline, a 409 offers a reload, and focus moves to the first invalid control or the alert.
const resolve=(source,values)=>typeof source==='function'?source(values):source||[];
const starting=spec=>spec.type==='funder'?spec.value??null:initialValuesOf([spec])[spec.name];

export default function GrantsFormDialog({title,description,fields,submitLabel,onSubmit,onClose,onReload,client,idPrefix='gr-form',intro=null,blocked=null}){
  const [values,setValues]=useState({}),[errors,setErrors]=useState({}),[failure,setFailure]=useState(null),[busy,setBusy]=useState(false),[tick,setTick]=useState(0),formRef=useRef(null),busyRef=useRef(false);
  useFocusFirstError(formRef,tick);
  const first=resolve(fields,values),seeded={...Object.fromEntries(first.map(spec=>[spec.name,starting(spec)])),...values},specs=resolve(fields,seeded);
  const valueOf=spec=>Object.hasOwn(seeded,spec.name)?seeded[spec.name]:starting(spec);
  const onValue=(name,value)=>setValues(current=>({...current,[name]:value}));
  async function submit(event){
    event?.preventDefault?.();
    if(busyRef.current||blocked)return;
    const merged=Object.fromEntries(specs.map(spec=>[spec.name,valueOf(spec)])),result=validateFields(specs.filter(spec=>spec.type!=='funder'),merged),problems={...result.errors},clean={...result.values};
    for(const spec of specs)if(spec.type==='funder'){
      clean[spec.name]=merged[spec.name]??null;
      if(spec.required&&!merged[spec.name]?.partyId)problems[spec.name]='Choose the funder.';
    }
    setErrors(problems);setFailure(null);
    if(Object.keys(problems).length){setTick(count=>count+1);return;}
    busyRef.current=true;setBusy(true);
    try{await onSubmit(clean);}
    catch(error){const described=describeGrantsError(error);if(described.kind!=='aborted'){setFailure(described);setTick(count=>count+1);}}
    finally{busyRef.current=false;setBusy(false);}
  }
  const control=spec=>spec.type==='funder'
    ?<GrantsFunderPicker key={spec.name} client={client} value={valueOf(spec)} onChange={next=>onValue(spec.name,next)} error={errors[spec.name]} required={Boolean(spec.required)}
      errorId={`${idPrefix}-${spec.name}-error`} inputId={`${idPrefix}-${spec.name}`}/>
    :specField(spec,{prefix:idPrefix,value:valueOf(spec),error:errors[spec.name],onValue,client});
  return <FundraisingDialog title={title} description={description} onClose={onClose} idPrefix={idPrefix}>
    <form ref={formRef} className="fr-form" aria-label={title} noValidate onSubmit={submit}>
      {inlineError(failure,{onReload})}
      {typeof intro==='function'?intro(seeded):intro}
      {blocked?<p className="fr-note" role="status">{blocked}</p>:null}
      {specs.map(control)}
      <div className="fr-actions"><button type="submit" disabled={busy||Boolean(blocked)}>{busy?'Saving…':submitLabel}</button>
        <button type="button" className="prod-secondary" onClick={()=>onClose?.()}>Cancel</button></div>
    </form>
  </FundraisingDialog>;
}
