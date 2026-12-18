import React,{useEffect,useRef} from 'react';

// Accessible modal built on the native <dialog>: showModal() makes the rest of the page inert (focus is trapped),
// Escape raises `cancel` which we route to onClose, and focus returns to whatever opened it. No blocking browser prompts.
export default function FundraisingDialog({title,description,onClose,children,idPrefix='fr-dialog'}){
  const ref=useRef(null),titleId=`${idPrefix}-title`,descriptionId=`${idPrefix}-description`;
  useEffect(()=>{
    const node=ref.current;
    if(!node)return undefined;
    const opener=typeof document!=='undefined'?document.activeElement:null;
    if(typeof node.showModal==='function'){if(!node.open)node.showModal();}else node.setAttribute('open','');
    (node.querySelector('[data-autofocus]')||node.querySelector('textarea,input,select,button'))?.focus?.();
    return()=>{
      if(node.open&&typeof node.close==='function')node.close();
      if(opener?.isConnected)opener.focus?.();
    };
  },[]);
  return <dialog ref={ref} className="fr-dialog" aria-labelledby={titleId} aria-describedby={description?descriptionId:undefined}
    onCancel={event=>{event.preventDefault();onClose?.();}}>
    <header className="fr-dialog-head"><h2 id={titleId}>{title}</h2><button type="button" className="fr-close" aria-label="Close dialog" onClick={()=>onClose?.()}>Close</button></header>
    {description?<p id={descriptionId}>{description}</p>:null}
    {children}
  </dialog>;
}
