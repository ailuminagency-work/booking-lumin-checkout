import {Link} from 'react-router-dom';
import './settings-directory.css';
export const settingsSections=[['business','BUSINESS'],['business-type','BUSINESS TYPE & TEMPLATE'],['availability','AVAILABILITY'],['payments','PAYMENTS'],['documents','DOCUMENTS & INVOICES'],['domains','DOMAINS & WEBSITE'],['integrations','INTEGRATIONS'],['notifications','NOTIFICATIONS'],['team','TEAM & PERMISSIONS'],['subscription','SUBSCRIPTION & USAGE'],['developer','DEVELOPER'],['security','SECURITY'],['support','SUPPORT']] as const;
const descriptions:Partial<Record<(typeof settingsSections)[number][0],string>>={
 business:'Identity, currency and timezone',
 'business-type':'Business profile and setup',
 availability:'Service hours and scheduling',
 notifications:'Email and SMS planning', payments:'Recorded provider status'
};
export function SettingsDirectory({selected,owner,availability,notifications,payments}:{selected:string;owner:boolean;availability:boolean;notifications:boolean;payments:boolean}){
 const usable=(id:(typeof settingsSections)[number][0])=>owner&&(id==='business'||id==='business-type'||(id==='availability'&&availability)||(id==='notifications'&&notifications)||(id==='payments'&&payments));
 const available=settingsSections.filter(([id])=>usable(id));
 const unavailable=settingsSections.filter(([id])=>!usable(id));
 return <nav className="settings-directory" aria-label="Settings sections">
   <h2>Workspace settings</h2>
   {!available.length&&<p>There are no editable or verifiable settings for this selection.</p>}
   <ul>{available.map(([id,label])=><li key={id}><Link aria-label={label} aria-current={selected===id?'page':undefined} to={'/settings/'+id}>
    <span>{label.toLowerCase()}</span><small>{descriptions[id]}</small></Link></li>)}</ul>
   <details><summary>Other settings <small>({unavailable.length} unavailable)</small></summary>
    <p>These sections have no connected controls in this workspace.</p>
    <ul>{unavailable.map(([id,label])=><li key={id} className="settings-unavailable">{label.toLowerCase()}</li>)}</ul>
   </details>
 </nav>;
}
