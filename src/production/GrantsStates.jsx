import {errorState,loadingState} from './FundraisingStates.jsx';

// Same contract as resourceGate in FundraisingStates.jsx, but a refusal reads as Grants wording: a 404 may be an owner/admin-only row hidden from this role,
// and "unavailable" must not say Fundraising. Returns the element to show while there is nothing usable to render, otherwise null.
export function grantsGate(resource,{loading,onRetry}={}){
  if(resource.status==='loading'&&resource.data===null)return loadingState(loading);
  if(resource.status==='error'&&resource.data===null){
    const error=resource.error;
    if(error?.kind==='not-found')return errorState({...error,message:'Not found or not available to your role.'},{title:'Not found'});
    if(error?.kind==='unavailable')return errorState({...error,message:'Grants is not available for this organization.'},{title:'Grants unavailable'});
    return errorState(error,{onRetry:onRetry||resource.reload});
  }
  return null;
}
