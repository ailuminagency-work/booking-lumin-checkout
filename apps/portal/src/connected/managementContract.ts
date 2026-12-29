export type Channel = "hosted" | "embedded";
export type Method = "card" | "applePay" | "googlePay";
export type WalletDomain = {host:string; channel:Channel; status:"pending"|"verified"|"failed"; checkedAt:string|null};
export type ManagementState = {
  revision:number;
  business:string;
  provider:string;
  account:string;
  environment:"test";
  connected:boolean;
  ownedHosts:string[];
  methods:Record<Method,boolean>;
  domains:WalletDomain[];
  payouts:Array<{id:string; amountMinor:number; currency:string; destination:string; date:string; status:"paid"|"pending"}>;
  routing:{country:string; currency:string; primary:string; fallback:boolean};
  routes:Array<{country:string; currency:string; providers:string[]}>;
  inFlight:number;
  blockers:string[];
};
export type ManagementAction =
 | {type:"methods"; methods:Record<Method,boolean>}
 | {type:"addDomain"|"checkDomain"|"removeDomain"; host:string; channel:Channel}
 | {type:"routing"; country:string; currency:string; primary:string; fallback:boolean}
 | {type:"disconnect"; confirmation:string}
 | {type:"restoreTestConnection"}
 | {type:"readiness"}
 | {type:"dashboard"};
export type ManagementSection = "account"|"methods"|"domains"|"payouts"|"routing"|"environment"|"disconnect";
export type ManagementProps = {
  state:ManagementState;
  busy:boolean;
  submit:(action:ManagementAction)=>Promise<boolean>;
  onSection:(section:ManagementSection)=>void;
};
