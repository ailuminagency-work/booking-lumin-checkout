const everyDraft='lumin.assistant.draft:',ownerPrefix=(actor:string)=>everyDraft+actor+':';
export function assistantDraftKey(actor:string|undefined,tenant:string){
  return actor?ownerPrefix(actor)+tenant:undefined;
}

// A signed-in owner can switch businesses without ending the session.
// On sign-out or expiry discard both unsent questions and uncertain sends
// for that owner across those businesses, leaving other storage untouched.
export function clearAssistantDrafts(actor:string|undefined){
  if(actor)clear(ownerPrefix(actor));
}
/** For a sign-out before anybody was verified on this page: nobody can say whose words these are, so none of them stay. */
export const clearAllAssistantDrafts=()=>clear(everyDraft);
function clear(prefix:string){
  try{
    for(let index=sessionStorage.length-1;index>=0;index--){
      const key=sessionStorage.key(index);
      if(key?.startsWith(prefix))sessionStorage.removeItem(key);
    }
  }catch{/* Storage access must not prevent sign-out. */}
}
