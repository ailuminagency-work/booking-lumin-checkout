import type {InventoryService,OwnerInventory} from '@lumin/contracts';

// Inactive offerings remain editable. Group packages require a distinct booking contract.
export function inventoryOfferings(inventory:OwnerInventory):InventoryService[]{
  return inventory.services.filter(service=>service.mode!=='RESERVATION_GROUP');
}

// An explicit ID that is missing from the current business must never select a substitute.
export function selectOffering(inventory:OwnerInventory,id:string|null|undefined):InventoryService|undefined{
  const offerings=inventoryOfferings(inventory);
  return id==null?offerings.find(s=>s.active)??offerings[0]:offerings.find(s=>s.id===id);
}

export function bookingFormPath(id:string):string{
  return '/embed?service='+encodeURIComponent(id);
}
