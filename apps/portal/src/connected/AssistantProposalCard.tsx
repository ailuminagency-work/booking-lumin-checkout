import { lazy, Suspense, useContext, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ASSISTANT_RISK, type AssistantMessagePreview, type AssistantObjectType,
  type AssistantProposal, type AssistantProposalStatus, type AssistantReceipt,
} from "@lumin/contracts";
import { KitPill } from "../pages/platform/kit";
import { AssistantDestinations, AssistantPictures, type AssistantScreens } from "./AssistantDestinations";
import { instantLabel } from "./calendar-time";
import { bookingFormPath } from "./offering-selection";
import "./assistant-proposal-card.css";

type Props = {
  card: AssistantProposal;
  busy: boolean;
  decide: (decision: "approve" | "reject") => void;
  again?: () => void;
  onPanel: (name: "messages" | "notes") => void;
  timezone?: string;
  now?: string;
};
const statusLabels: Record<AssistantProposalStatus, string> = {
  waiting: "Waiting for your decision", applied: "Applied", rejected: "Rejected", withdrawn: "Withdrawn",
  expired: "Expired", stale: "Out of date", failed: "Failed",
};
const destinations: Record<AssistantObjectType, string> = {
  booking: "Booking", lead: "Lead", service: "Service", unit: "Resource", booking_form: "Booking form",
  form_look: "Booking Form", website: "Website & installation", schedule: "Schedule", block: "Closure", category: "Category",
  location: "Location", business: "Business", automatic_messages: "Automatic messages", message: "Sent messages", note: "Notes",
};

// A receipt supplies a type and object id, never a URL. Only known Portal routes can be opened.
function destination(type: Exclude<AssistantObjectType, "note" | "message">, id: string | null, screens: AssistantScreens) {
  const suffix = id ? "/" + encodeURIComponent(id) : "";
  switch (type) {
    case "booking": return "/bookings" + suffix;
    case "lead": return screens.operationsEnabled && "/leads" + suffix;
    case "service": return (!id || screens.inventoryEnabled) && "/services" + suffix;
    case "unit": return screens.inventoryEnabled && "/services/resources" + suffix;
    case "category": return screens.inventoryEnabled && "/services/categories";
    case "booking_form": return screens.journeyEnabled && "/booking-journey" + (id ? "?service=" + encodeURIComponent(id) : "");
    // The code for the website is there, and not in the editor of the form.
    case "website": return screens.journeyEnabled && "/booking-journey" + (id ? "?service=" + encodeURIComponent(id) + "&view=website" : "");
    case "form_look": return "/embed";
    // The fallback availability checker cannot display configured schedules or closures.
    case "schedule":
    case "block": return screens.calendarEnabled && "/settings/availability";
    case "location": return screens.operatingSettings && "/settings/locations";
    case "business": return "/settings/business";
    case "automatic_messages": return "/settings/notifications";
  }
}

function Lines({ items }: { items: string[] }) {
  return items.length ? <ul>{items.map((text, i) => <li dir="auto" key={i}>{text}</li>)}</ul> : null;
}

export function Receipt({ receipt, onPanel, timezone }: Pick<Props, "onPanel"> & { receipt: AssistantReceipt; timezone: string }) {
  const screens = useContext(AssistantDestinations);
  // Form receipts identify an individual offering that supports a journey.
  // Service-only receipts can also describe non-bookable group outlines.
  const forms = screens.journeyEnabled ? receipt.objects.filter(item => item.type === "booking_form") : [];
  function open(type: AssistantObjectType, id: string | null, name?: string, next = false) {
    const target = <>{destinations[type]}{name && <> · <bdi dir="auto">{name}</bdi></>}</>;
    const label = <>{next && "Open "}{target}</>;
    if (type === "note" || type === "message") {
      return <button type="button" className="kit-btn" onClick={() => onPanel(type === "note" ? "notes" : "messages")}>{label}</button>;
    }
    const path = destination(type, id, screens);
    return path ? <Link className={next ? "kit-btn" : undefined} to={path}>{label}</Link>
      : <span>{target} <small>(Unavailable in this Portal)</small></span>;
  }
  return <section className="proposal-receipt" aria-label="Result">
    <header><h4>Result</h4><time dateTime={receipt.at}>{instantLabel(receipt.at, timezone)}</time></header>
    <Lines items={receipt.lines} />
    {!!receipt.objects.length && <ul className="proposal-links">{receipt.objects.map(({ type, id, name }, i) =>
      <li key={i}>{open(type, id, name)}</li>)}</ul>}
    {forms.map(({id, name}) => <div key={id} className="proposal-links">
      <Link className="kit-btn" to={"/booking-journey?service=" + encodeURIComponent(id) + "&view=arrange"}>
        Arrange booking journey for <bdi dir="auto">{name}</bdi>
      </Link>
      <Link className="kit-btn" to={bookingFormPath(id)}>See <bdi dir="auto">{name}</bdi> in Booking Form</Link>
    </div>)}
    {!!receipt.nextSteps.length && <>
      <h4>Your next steps</h4>
      <ol className="proposal-next">{receipt.nextSteps.map(({ text, open: type, id }, i) => {
        const object = receipt.objects.find(item => item.id === id && item.type === type);
        return <li key={i}><p dir="auto">{text}</p>{open(type, id, object?.name, true)}</li>;
      })}</ol>
    </>}
  </section>;
}

function MessagePreview({ message }: { message: AssistantMessagePreview }) {
  return <div className="proposal-preview">
    <h4>{message.channel === "email" ? "Email" : "Text message"} · {message.messages.length}</h4>
    <p>From <bdi dir="auto">{message.from}</bdi></p>
    {message.replyTo && <p>Reply to <bdi dir="auto">{message.replyTo}</bdi></p>}
    <ol>{message.messages.map(({ name, address, detail, subject, body }, i) =>
      <li key={i}>
        <strong dir="auto">{name}</strong> · <bdi dir="auto">{address}</bdi>
        {detail && <p dir="auto">{detail}</p>}
        {subject && <h5 dir="auto">{subject}</h5>}
        <p dir="auto">{body}</p>
      </li>
    )}</ol>
  </div>;
}

/** A private picture of the business, read with the owner's own access. The name says which one it is when it cannot be shown. */
function Picture({ id, name }: { id: string; name: string }) {
  const library = useContext(AssistantPictures);
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let current = true;
    setSrc(undefined);
    library?.open(id).then(value => { if (current) setSrc(value); }, () => { if (current) setSrc(null); });
    return () => { current = false; };
  }, [library, id]);
  if (!library || src === null) return <p>This picture cannot be shown here. <Link to="/media">Open Media library</Link></p>;
  return src ? <img src={src} alt={name} /> : <p role="status">Loading picture…</p>;
}

// Only a proposal about the look needs the form with all its styles.
const LookPreview = lazy(() => import("./AssistantLookPreview").then(module => ({ default: module.LookPreview }),
  () => ({ default: () => <p>The preview could not be loaded. The list above has every change.</p> })));

export function Review({ card, timezone, now }: Pick<Props, "card" | "now"> & { timezone: string }) {
  // Expiry is informational. Only the server decides whether the proposal is still waiting.
  const close = now && card.status === "waiting" && Date.parse(card.expiresAt) - Date.parse(now) <= 86_400_000;
  return <div className="proposal-review">
    {card.steps.map(({ target, changes, picture, look }, i) => <div key={i} className="proposal-step">
      <h4><bdi dir="auto">{target.name}</bdi></h4>
      {!!changes.length && <dl>{changes.map(({ field, before, after }, j) =>
        <div key={j}>
          <dt dir="auto">{field}</dt>
          <dd><small>Before</small><span dir="auto">{before ?? "New"}</span></dd>
          <dd><small>After</small><span dir="auto">{after ?? "Removed"}</span></dd>
        </div>
      )}</dl>}
      {picture && <div className="proposal-pictures">{(["before", "after"] as const).map(side => picture[side] && <figure key={side}>
        {picture.before && picture.after && <figcaption>{side === "before" ? "Before" : "After"}</figcaption>}
        <Picture id={picture[side]} name={changes.map(change => change[side]).find(Boolean) ?? target.name} />
      </figure>)}</div>}
      {look && <Suspense fallback={<p role="status">Loading preview…</p>}><LookPreview look={look} /></Suspense>}
    </div>)}
    {card.message && <MessagePreview message={card.message} />}
    <div><h4>Consequences</h4><Lines items={card.consequences} /></div>
    {!!card.warnings.length && <div className="proposal-caution"><h4>Warnings</h4><Lines items={card.warnings} /></div>}
    <div className="proposal-evidence">
      Business records read <time dateTime={card.evidence.readAt}>{instantLabel(card.evidence.readAt, timezone)}</time>
      <Lines items={card.evidence.items} />
      {close && <p>Expires <time dateTime={card.expiresAt}>{instantLabel(card.expiresAt, timezone)}</time></p>}
    </div>
  </div>;
}

function Decision({ card, busy, decide }: Pick<Props, "card" | "busy" | "decide">) {
  const [confirming, setConfirming] = useState(false);
  const approve = useRef<HTMLButtonElement>(null);
  const risk = ASSISTANT_RISK[card.risk], blocked = card.waitingFor.length > 0;
  function choose(decision: "approve" | "reject") {
    setConfirming(false);
    decide(decision);
  }
  return <footer>
    {blocked && <ul className="proposal-links">{card.waitingFor.map(({ id, number }) =>
      <li key={id}><a href={`#proposal-${number}`}>Decide on #{number} first</a></li>)}</ul>}
    <div className="proposal-actions">
      <button type="button" className="kit-btn" disabled={busy} onClick={() => choose("reject")}>Reject</button>
      <button type="button" className="kit-btn kit-btn-primary btn-primary" ref={approve}
        disabled={busy || blocked || confirming} onClick={() => risk.confirm ? setConfirming(true) : choose("approve")}>Approve</button>
    </div>
    {confirming && !blocked && !busy && <div className="proposal-caution" role="group" aria-label="Confirm approval">
      <strong>{risk.label}. Approve #{card.number}?</strong>
      <p dir="auto">{card.title}</p>
      <div className="proposal-actions">
        <button type="button" className="kit-btn" autoFocus onClick={() => {
          setConfirming(false);
          requestAnimationFrame(() => approve.current?.focus());
        }}>Go back</button>
        <button type="button" className="kit-btn kit-btn-primary btn-primary" onClick={() => choose("approve")}>Confirm approval</button>
      </div>
    </div>}
  </footer>;
}

export function ProposalCard({ card, busy, decide, again, onPanel, timezone = "UTC", now }: Props) {
  const waiting = card.status === "waiting", retryable = card.status === "failed" || card.status === "stale";
  const id = `proposal-${card.number}`;
  const review = <Review card={card} timezone={timezone} now={now} />;
  return <article className="kit-card assistant-proposal" id={id} tabIndex={-1} aria-labelledby={id + "-title"} data-state={card.status}>
    <header>
      <h3 id={id + "-title"}>#{card.number} <bdi dir="auto">{card.title}</bdi></h3>
      <KitPill tone={waiting ? "violet" : card.receipt ? "green" : retryable ? "amber" : "grey"}>{statusLabels[card.status]}</KitPill>
      {waiting && <KitPill tone={card.risk === "high" ? "red" : card.risk === "medium" ? "amber" : "blue"}>{ASSISTANT_RISK[card.risk].label}</KitPill>}
    </header>
    {card.problem && <p dir="auto" className="proposal-caution">{card.problem.message}</p>}
    {card.message === null && card.steps.some(step => step.kind === "messages.send") && <p>The text was erased after 90 days.</p>}
    {card.receipt && <Receipt receipt={card.receipt} timezone={timezone} onPanel={onPanel} />}
    {waiting ? <>
      {review}
      {/* Never reuse an open confirmation after the proposal or its eligibility changes. */}
      <Decision key={`${card.id}:${card.digest}:${busy}:${card.waitingFor.length}`} card={card} busy={busy} decide={decide} />
    </> : <details><summary>Review proposal</summary>{review}</details>}
    {retryable && again && <button type="button" className="kit-btn" disabled={busy} onClick={again}>Ask the assistant to look again</button>}
  </article>;
}
