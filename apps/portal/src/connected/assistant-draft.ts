const ownerPrefix=(actor:string)=>'lumin.assistant.draft:'+actor+':';
export function assistantDraftKey(actor:string|undefined,tenant:string){
  return actor?ownerPrefix(actor)+tenant:undefined;
}

// A signed-in owner can switch businesses without ending the session.
// On sign-out or expiry discard both unsent questions and uncertain sends
// for that owner across those businesses, leaving other storage untouched.
export function clearAssistantDrafts(actor:string|undefined){
  if(!actor)return;
  const prefix=ownerPrefix(actor);
  try{
    for(let index=sessionStorage.length-1;index>=0;index--){
      const key=sessionStorage.key(index);
      if(key?.startsWith(prefix))sessionStorage.removeItem(key);
    }
  }catch{/* Storage access must not prevent sign-out. */}
}
