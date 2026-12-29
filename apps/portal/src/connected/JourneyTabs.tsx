import {useId,type ReactNode} from 'react';
import {PortalIcon} from '../components/icons';

const views=[['builder','Journey Builder','journey'],['library','Step Library','services'],
  ['settings','Settings','settings'],['history','Version History','calendar']] as const;
export type JourneyView=typeof views[number][0];

export function JourneyTabs({view,select,children}:{view:JourneyView;select:(value:JourneyView)=>void;children:(view:JourneyView)=>ReactNode}){
  const id=useId();
  return <>
    <div className="jc-tabs" role="tablist" aria-label="Composer views">
      {views.map(([key,label,icon],i)=><button key={key} type="button" id={id+key} role="tab" aria-selected={view===key}
        aria-controls={id+key+'-panel'} tabIndex={view===key?0:-1} onClick={()=>select(key)} onKeyDown={e=>{
          const index=e.key==='ArrowRight'?(i+1)%views.length:e.key==='ArrowLeft'?(i+views.length-1)%views.length:
            e.key==='Home'?0:e.key==='End'?views.length-1:null;
          if(index===null)return;
          e.preventDefault();
          const next=views[index]![0];
          select(next);e.currentTarget.ownerDocument.getElementById(id+next)?.focus();
        }}><PortalIcon name={icon}/>{label}</button>)}
    </div>
    {views.map(([key])=><div key={key} className="jc-tab-panel" id={id+key+'-panel'} role="tabpanel" aria-labelledby={id+key} hidden={view!==key}>
      {view===key&&children(key)}
    </div>)}
  </>;
}
