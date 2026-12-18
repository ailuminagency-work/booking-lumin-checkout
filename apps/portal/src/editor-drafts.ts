import {inventoryMatches, inventoryScopeError, OwnerInventory, SaveOwnerInventory} from '@lumin/contracts';
import {SettingsError} from '@lumin/runtime-client';

// This namespace is only for disconnected designs. Never hydrate it from a business account.
export const draftId = 'c7c20a44-7ddd-4575-ad2f-54ac9b50d98d';
const storageKey = 'booking-lumin:editor:auto-detailing:v1';

export function readDrafts(id: string): OwnerInventory {
  if (!import.meta.env.DEV || id !== draftId) throw new SettingsError('forbidden');
  const stored = localStorage.getItem(storageKey);
  const catalog = OwnerInventory.parse(stored === null ? {
    tenantId: draftId, businessType: 'AUTO_DETAILING', currency: 'USD',
    revision: 0, lastObjectId: null, lastMutationId: null,
    locations: [], services: [], resources: [], categories: [],
  } : JSON.parse(stored));
  if (catalog.tenantId !== id || catalog.businessType !== 'AUTO_DETAILING' || catalog.currency !== 'USD')
    throw new SettingsError('invalid');
  return catalog;
}

function upsert<T extends {id:string}>(items:T[], item:T) {
  return items.some(row=>row.id===item.id) ? items.map(row=>row.id===item.id?item:row) : [...items,item];
}

export const draftCatalog = {
  async inventory(id:string) { return readDrafts(id); },
  async saveInventory(id:string, input:SaveOwnerInventory) {
    const request = SaveOwnerInventory.parse(input);
    const write = () => {
      const current = readDrafts(id);
      if (request.revision !== current.revision) throw new SettingsError('stale');
      if (inventoryScopeError(current, request)) throw new SettingsError('invalid');
      const objectId = (request.action === 'service' ? request.service :
        request.action === 'category' ? request.category : request.resource).id ?? crypto.randomUUID();
      const next = {...current, revision:current.revision+1, lastObjectId:objectId, lastMutationId:request.idempotencyKey};
      switch (request.action) {
        case 'service': next.services = upsert(current.services,{...request.service,id:objectId}); break;
        case 'category': next.categories = upsert(current.categories,{...request.category,id:objectId}); break;
        case 'resource': next.resources = upsert(current.resources,{...request.resource,id:objectId}); break;
      }
      localStorage.setItem(storageKey,JSON.stringify(OwnerInventory.parse(next)));
      const saved = readDrafts(id);
      if (!inventoryMatches(saved,request)) throw new SettingsError('unknown');
      return saved;
    };
    if (!navigator.locks) throw new SettingsError('unsupported');
    return navigator.locks.request(storageKey,write);
  },
};
