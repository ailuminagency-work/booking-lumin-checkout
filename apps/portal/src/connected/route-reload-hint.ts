// A one-tab, one-use navigation hint, never authentication or authorization.
// The resumed account must have fresh membership before any tenant is selected.
const key='booking-lumin:route-reload-tenant:v1';
export function rememberRouteReloadTenant(tenant:string){
 try{
  sessionStorage.setItem(key,tenant);
  return sessionStorage.getItem(key)===tenant;
 }catch{return false;}
}
export function takeRouteReloadTenant(){
 try{
  const tenant=sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return tenant||undefined;
 }catch{return undefined;}
}
