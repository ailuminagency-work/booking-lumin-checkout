import type {OperationBooking} from "@lumin/contracts";

// Both Home and its drill-down use the current server snapshot clock, never
// a browser-supplied date. The seven-day window is half-open and measured in UTC.
export function inDashboardPeriod(booking:OperationBooking,now:number,period:"week"|"upcoming"){
  if(booking.state!=="confirmed")return false;
  const start=Date.parse(booking.start);
  if(!Number.isFinite(start)||!Number.isFinite(now))throw new Error("The operations snapshot holds an unreadable time.");
  return start>=now&&(period==="upcoming"||start<now+7*24*60*60*1000);
}
