import {useMemo,useState} from 'react';
import type {InventoryService,OwnerInventory,Service} from '@lumin/contracts';
import {journeyDraftDisplay,type JourneyDocument} from '@lumin/workflow';
import {JourneySurface} from '@lumin/flow-ui';
import {JourneyPhotos,type JourneyAppearance} from '@lumin/flow-ui/src/JourneyPresentation';
import {DeviceButtons} from './V5Presentation';
import '@lumin/flow-ui/src/journey-surface.css';
import '@lumin/flow-ui/src/adapted-journey.css';
import '@lumin/flow-ui/src/journey-photos.css';
import '@lumin/flow-ui/src/journey-calendar.css';
import './journey-appearance.css';
import './journey-arrangement-preview.css';

export type JourneyArrangementPreviewProps={
  service:InventoryService;
  document:JourneyDocument;
  inventory?:OwnerInventory;
  demoService?:Service;
  timezone?:string;
  appearance?:JourneyAppearance;
  compact?:boolean;
};

// No API client or booking handlers. Render through the same surface as the
// hosted owner journey, with isolated answers for each document and service.
export function JourneyArrangementPreview({service,document,inventory,demoService,timezone,appearance,compact}:JourneyArrangementPreviewProps){
  const [device,setDevice]=useState('Desktop');
  const display=useMemo(()=>{
    try{return journeyDraftDisplay({service,document,inventory,demoService,timezone});}
    catch{return undefined;}
  },[service,document,inventory,demoService,timezone]);
  if(!display)return <p className="jc-preview-unavailable">{!inventory&&!demoService?
    'Select a saved service to preview its fields.':'Check the service and journey fields to restore this preview.'}</p>;
  const key=JSON.stringify([inventory?.tenantId??demoService?.tenantId,inventory?.revision,document]);
  const view=<div className="adapted-journey journey-design-preview" key={key}>
    <JourneyPhotos appearance={appearance} name={display.serviceName}/>
    <JourneySurface contract={display} calendar={appearance?.calendar}/>
  </div>;
  if(compact)return <div className="jc-preview-thumb" aria-hidden="true" {...{inert:''}}>{view}</div>;
  return <div className="jc-preview">
    <div className="jc-preview-tools">
      <span>Draft preview · No real booking</span>
      <DeviceButtons device={device} setDevice={setDevice}/>
    </div>
    <div key={key} className="jc-preview-frame" data-device={device} role="region" aria-label="Customer form preview" tabIndex={0}>
      {view}
    </div>
  </div>;
}
