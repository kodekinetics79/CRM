import {useEffect,useRef,useState} from 'react';

// One accessible confirmation for the whole workspace. Replaces window.confirm, which cannot be
// styled, is suppressed by some browsers and blocks the page. Native <dialog>.showModal() supplies
// focus containment, Escape to cancel and an inert background.
//
//   if(!await confirmAction({message:'Discard unsaved changes?'}))return;
//
// Safe action (keep working) is the default focus; Escape or a backdrop click resolves false.
let open=null;

export function confirmAction({title='Discard unsaved changes?',message='',confirmLabel='Discard changes',cancelLabel='Keep editing',danger=false}={}){
 return new Promise(resolve=>{
  if(!open){resolve(typeof window!=='undefined'&&window.confirm?window.confirm(message||title):false);return;}
  open({title,message,confirmLabel,cancelLabel,danger,resolve});
 });
}

export default function ConfirmHost(){
 const [request,setRequest]=useState(null);
 const dialog=useRef(null);const restore=useRef(null);const queue=useRef([]);
 useEffect(()=>{
  open=next=>setRequest(current=>{if(current){queue.current.push(next);return current;}restore.current=document.activeElement;return next;});
  return()=>{open=null;};
 },[]);
 useEffect(()=>{
  const node=dialog.current;
  if(request&&node&&!node.open)node.showModal();
 },[request]);
 function settle(value){
  const current=request;if(!current)return;
  dialog.current?.close();
  current.resolve(value);
  const next=queue.current.shift();
  if(next){setRequest(next);return;}
  setRequest(null);
  const target=restore.current;restore.current=null;
  if(target&&document.contains(target))target.focus();
 }
 if(!request)return null;
 return <dialog ref={dialog} className="confirm-dialog" role="alertdialog" aria-labelledby="confirm-title" aria-describedby={request.message?'confirm-message':undefined} onCancel={e=>{e.preventDefault();settle(false);}} onClick={e=>{if(e.target===dialog.current)settle(false);}}>
  <div className="confirm-body">
   <h2 id="confirm-title">{request.title}</h2>
   {request.message&&<p id="confirm-message">{request.message}</p>}
   <div className="confirm-actions">
    <button type="button" className="btn btn-secondary" autoFocus onClick={()=>settle(false)}>{request.cancelLabel}</button>
    <button type="button" className={'btn '+(request.danger?'btn-danger':'btn-primary')} onClick={()=>settle(true)}>{request.confirmLabel}</button>
   </div>
  </div>
 </dialog>;
}
