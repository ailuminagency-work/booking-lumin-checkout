import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { usePortal } from "../../components/PortalProvider";
import { getService, getTenant, listBookings } from "../../data/api";
import { fmtMoney, fmtSlot } from "../../data/i18n";
import { STATE_LABELS } from "../../components/ui";
import { useDemoRecord } from "./useDemoRecord";
import "./demo-actions.css";

const plainText=(text:string)=>"data:text/plain;charset=utf-8,"+encodeURIComponent(text);

export function BookingSummary(){
  const {ctx,store}=usePortal();
  const tenant=getTenant(ctx,store);
  const [params,setParams]=useSearchParams();
  const bookings=listBookings(ctx,{},store);
  const id=params.get("booking");
  const booking=id?bookings.find(b=>b.id===id):bookings[0];
  const summary=booking?[
    "Demo booking summary · Not an invoice or proof of payment",
    tenant.name,
    booking.reference+" · "+STATE_LABELS[booking.state],
    booking.customer.name,
    "Service · "+(getService(ctx,booking.selection.serviceId,store)?.name??"Service unavailable"),
    fmtSlot(tenant,booking.slotStart,booking.slotEnd)+" · "+tenant.timezone,
    "Booking total · "+fmtMoney(tenant,booking.pricing.total)
  ].join("\n"):"";
  return <section className="demo-actions lx-panel" aria-label="Booking summary">
    <h2>Booking summary</h2>
    {bookings.length?<label>Booking<select value={booking?.id??""} onChange={e=>setParams({booking:e.target.value})}>
      {!booking&&<option value="">Select booking</option>}
      {bookings.map(b=><option key={b.id} value={b.id}>{b.reference} · {b.customer.name}</option>)}
    </select></label>:<p>No saved bookings yet. A summary will be available after checkout.</p>}
    {booking?<><pre>{summary}</pre>
      <div className="owner-shortcuts">
        <Link to={"/bookings/"+encodeURIComponent(booking.id)}>Open booking</Link>
        <a href={plainText(summary)} download={"summary-"+booking.reference+".txt"}>Download summary</a>
      </div></>:<>{id&&<p role="alert">This booking is unavailable.</p>}<Link to="/bookings">View bookings</Link></>}
  </section>;
}

export function PolicyWorksheet(){
  const notes=useDemoRecord("policy-notes","",(input):input is string=>typeof input==="string"&&input.length<=4000);
  const [text,setText]=useState<string|null>(null);
  const [saved,setSaved]=useState(false);
  const value=text??notes.value;
  return <section className="demo-actions lx-panel" aria-label="Policy planning notes">
    <h2>Policy planning notes</h2>
    <p>Private to this demo browser. These notes are never published or sent for acceptance.</p>
    <form onSubmit={event=>{event.preventDefault();if(notes.save(value)){setSaved(true);setText(null);}}}>
      <label>Working notes<textarea rows={5} value={value} maxLength={4000} onChange={event=>{setSaved(false);setText(event.target.value);}}/></label>
      <button disabled={!!notes.error||value===notes.value}>Save notes</button>
      <button type="button" disabled={value===notes.value} onClick={()=>{setText(null);setSaved(false);}}>Discard changes</button>
      {notes.error&&<p role="alert">{notes.error} <button type="button" onClick={()=>{notes.refresh();setSaved(false);}}>Reload saved notes</button></p>}
      {saved&&!notes.error&&<p role="status">Notes saved in this browser.</p>}
    </form>
    {notes.value&&<a href={plainText(notes.value)} download="unpublished-policy-notes.txt">Download saved notes</a>}
  </section>;
}
