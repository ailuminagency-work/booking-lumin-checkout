import { AssistantDestinations } from "./AssistantDestinations";
import { useContext, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ASSISTANT_CONTROLS, ASSISTANT_LIMITS, AssistantTone,
  type AssistantNote, type AssistantOverview, type AssistantSetup, type OutboundMessages,
} from "@lumin/contracts";
import { AssistantError, mergeById, type AssistantClient } from "@lumin/runtime-client";
import { instantLabel } from "./calendar-time";

type Scope = { assistant: AssistantClient; tenant: string; overview: AssistantOverview; changed: () => void };
type Panel = "notes" | "settings" | "setup" | "messages";
type NoteDraft = Pick<AssistantNote, "id" | "revision" | "title" | "body">;

// A pending mutation belongs to the selected panel and workspace. Never replay it on mount.
function useRequest(changed: Scope["changed"]) {
  const [busy, setBusy] = useState(false);
  // A failed recovery read must not unlock a write with an uncertain outcome.
  const [needsRead, setNeedsRead] = useState(false);
  const [error, setError] = useState<AssistantError>();
  const active = useRef<AbortController>();
  const stop = () => { active.current?.abort(); active.current = undefined; };
  useEffect(() => stop, []);
  async function run<T>(read: (signal: AbortSignal) => Promise<T>, accept: (value: T) => void) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError(undefined);
    try {
      const value = await read(request.signal);
      if (!request.signal.aborted) {
        setNeedsRead(false);
        accept(value);
      }
    } catch (caught) {
      const problem = caught instanceof AssistantError ? caught : new AssistantError("dependency");
      if (request.signal.aborted || problem.kind === "left") return;
      setError(problem);
      if (problem.kind === "unknown" || problem.reason === "STALE") setNeedsRead(true);
      if (problem.reason === "DISABLED" || problem.reason === "LIMIT_REACHED" || problem.reason === "NOT_CONNECTED") changed();
    } finally {
      if (active.current === request) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }
  return { run, busy, needsRead, error, stop, clear: () => setError(undefined) };
}

function Feedback({ busy, error, reload }: ReturnType<typeof useRequest> & { reload: () => void }) {
  if (busy) return <p role="status">Working…</p>;
  return error ? <div role="alert">{error.message} <button type="button" onClick={reload}>Load again</button></div> : null;
}

function Count({ text, limit }: { text: string; limit: number }) {
  return <small role={text.length > limit ? "alert" : undefined}>
    {text.length > limit ? `Shorten by ${text.length - limit} characters` : `${text.length} / ${limit}`}
  </small>;
}

function Settings({ assistant, tenant, overview, changed }: Scope) {
  const request = useRequest(changed);
  const [saved, setSaved] = useState(overview.settings);
  const [draft, setDraft] = useState(saved);
  const [notice, setNotice] = useState("");
  const locked = request.busy || request.needsRead;
  const valid = draft.name.trim() && draft.name.length <= ASSISTANT_LIMITS.name && draft.instructions.length <= ASSISTANT_LIMITS.instructions;
  function reload() {
    setNotice("");
    void request.run(signal => assistant.overview(tenant, signal), result => {
      setDraft(result.settings);
      setSaved(result.settings);
      changed();
    });
  }
  return <>
    <h2>Assistant settings</h2>
    <Feedback {...request} reload={reload} />
    <form onChange={() => setNotice("")} onSubmit={event => {
      event.preventDefault();
      if (!valid || locked) return;
      void request.run(() => assistant.saveSettings(tenant, draft), result => {
        setDraft(result);
        setSaved(result);
        setNotice("Assistant settings saved.");
        changed();
      });
    }}>
      <fieldset disabled={locked}>
        <legend>Preferences for this business</legend>
        <label><input type="checkbox" checked={draft.enabled}
          onChange={event => setDraft({ ...draft, enabled: event.target.checked })} /> Enable assistant</label>
        <label>Assistant name<input required dir="auto" value={draft.name} aria-invalid={draft.name.length > ASSISTANT_LIMITS.name}
          onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <Count text={draft.name} limit={ASSISTANT_LIMITS.name} />
        <label>Tone<select value={draft.tone} onChange={event => setDraft({ ...draft, tone: AssistantTone.parse(event.target.value) })}>
          {AssistantTone.options.map(tone => <option key={tone} value={tone}>{tone[0]!.toUpperCase() + tone.slice(1)}</option>)}
        </select></label>
        <label>Standing instructions<textarea rows={5} dir="auto" value={draft.instructions}
          aria-invalid={draft.instructions.length > ASSISTANT_LIMITS.instructions}
          onChange={event => setDraft({ ...draft, instructions: event.target.value })} /></label>
        <Count text={draft.instructions} limit={ASSISTANT_LIMITS.instructions} />
        <label><input type="checkbox" checked={draft.shareContactDetails}
          onChange={event => setDraft({ ...draft, shareContactDetails: event.target.checked })} /> {ASSISTANT_CONTROLS.shareContactDetails}</label>
        <p>When off, the assistant receives masked customer email addresses and phone numbers.</p>
        <div className="settings-actions">
          <button type="submit" disabled={!valid || draft === saved}>Save assistant settings</button>
          <button type="button" disabled={draft === saved} onClick={() => { setDraft(saved); request.clear(); setNotice(""); }}>Discard changes</button>
        </div>
      </fieldset>
    </form>
    {notice && <p role="status">{notice}</p>}
  </>;
}

function Notes({ assistant, tenant, overview, changed }: Scope) {
  const request = useRequest(changed);
  const [notes, setNotes] = useState<AssistantNote[]>();
  const [draft, setDraft] = useState<NoteDraft>();
  const [deleting, setDeleting] = useState<string>();
  const [notice, setNotice] = useState("");
  const uncertain = request.needsRead;
  function reload() {
    setNotice("");
    void request.run(() => assistant.notes(tenant), result => {
      setNotes(result.notes);
      setDraft(undefined);
      setDeleting(undefined);
    });
  }
  useEffect(reload, [assistant, tenant]);
  function open(note?: AssistantNote) {
    request.clear();
    setNotice("");
    setDraft(note ? { id: note.id, revision: note.revision, title: note.title, body: note.body } :
      { id: crypto.randomUUID(), revision: 0, title: "", body: "" });
  }
  function save(note: NoteDraft, remove = false) {
    setNotice("");
    void request.run(async () => {
      try {
        const updated = remove ? await assistant.deleteNote(tenant, note) : await assistant.saveNote(tenant, note);
        return { notes: updated.notes, stale: "" };
      } catch (error) {
        if (!(error instanceof AssistantError) || error.reason !== "STALE") throw error;
        return { notes: (await assistant.notes(tenant)).notes, stale: error.message };
      }
    }, result => {
      setNotes(result.notes);
      setDraft(undefined);
      setDeleting(undefined);
      setNotice(result.stale ? result.stale + " The latest notes are shown below." : remove ? "Note deleted." : "Note saved.");
    });
  }
  return <>
    <h2>Notes</h2>
    <p>What this business has asked the assistant to remember.</p>
    <Feedback {...request} reload={reload} />
    {notice && <p role="status">{notice}</p>}
    {notes && !draft && !deleting && <button type="button" disabled={request.busy || uncertain || notes.length >= ASSISTANT_LIMITS.notes}
      onClick={() => open()}>New note</button>}
    {notes?.length === ASSISTANT_LIMITS.notes && <p>Delete a note to make room for another.</p>}
    {draft && <form onSubmit={event => {
      event.preventDefault();
      if (!request.busy && !uncertain && draft.title.trim() && draft.body.trim() &&
          draft.title.length <= ASSISTANT_LIMITS.noteTitle && draft.body.length <= ASSISTANT_LIMITS.noteBody) save(draft);
    }}>
      <fieldset disabled={request.busy || uncertain}>
        <legend>{draft.revision ? "Edit note" : "New note"}</legend>
        <label>Note title<input autoFocus required dir="auto" value={draft.title} aria-invalid={draft.title.length > ASSISTANT_LIMITS.noteTitle}
          onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <Count text={draft.title} limit={ASSISTANT_LIMITS.noteTitle} />
        <label>Note text<textarea rows={5} required dir="auto" value={draft.body} aria-invalid={draft.body.length > ASSISTANT_LIMITS.noteBody}
          onChange={event => setDraft({ ...draft, body: event.target.value })} /></label>
        <Count text={draft.body} limit={ASSISTANT_LIMITS.noteBody} />
        <div className="settings-actions">
          <button type="submit" disabled={!draft.title.trim() || !draft.body.trim() || draft.title.length > ASSISTANT_LIMITS.noteTitle ||
            draft.body.length > ASSISTANT_LIMITS.noteBody}>Save note</button>
          <button type="button" onClick={() => { request.clear(); setDraft(undefined); }}>Cancel</button>
        </div>
      </fieldset>
      {uncertain && <button type="button" onClick={() => save(draft)}>Save again</button>}
    </form>}
    {!notes?.length && notes && !draft && <p>No notes saved.</p>}
    {notes?.map(note => <article key={note.id}>
      <h3 dir="auto">{note.title}</h3>
      <p dir="auto">{note.body}</p>
      <small>{note.source === "owner" ? "Owner" : "Assistant"} · {instantLabel(note.updatedAt, overview.business.timezone)}</small>
      {!draft && <div className="settings-actions">
        {deleting === note.id ? <>
          <p>Delete this note?</p>
          <button disabled={request.busy || uncertain} onClick={() => save(note, true)}>Confirm deletion</button>
          <button disabled={request.busy || uncertain} onClick={() => setDeleting(undefined)}>Keep note</button>
        </> : !deleting && <>
          <button disabled={request.busy} onClick={() => open(note)}>Edit note</button>
          <button disabled={request.busy} onClick={() => { setNotice(""); setDeleting(note.id); }}>Delete note</button>
        </>}
      </div>}
    </article>)}
  </>;
}

const states = { done: "Done", todo: "To do", attention: "Needs attention", unavailable: "Unavailable" };
function Setup({ assistant, tenant, overview, changed }: Scope) {
  const request = useRequest(changed);
  const [setup, setSetup] = useState<AssistantSetup>();
  const load = () => {
    setSetup(undefined);
    void request.run(signal => assistant.setup(tenant, signal), setSetup);
  };
  useEffect(() => {
    load();
    return request.stop;
  }, [assistant, tenant, overview]);
  return <>
    <h2>Setup checklist</h2>
    <Feedback {...request} reload={load} />
    {setup && <>
      <p>Checked {instantLabel(setup.checkedAt, overview.business.timezone)}</p>
      <button type="button" onClick={load}>Refresh checklist</button>
      {setup.steps.length === 0 && <p>No setup steps to show.</p>}
      {setup.steps.map(step => <article key={step.key} data-state={step.state}>
        <h3 dir="auto">{step.label}</h3>
        <strong>{states[step.state]}</strong>
        <p dir="auto">{step.detail}</p>
      </article>)}
    </>}
  </>;
}

const delivery = {
  queued: "Queued", sending: "Sending", sent: "Sent", failed: "Failed", unconfirmed: "Unconfirmed",
  expired: "Expired", cancelled: "Cancelled",
};
function Messages({ assistant, tenant, overview, changed }: Scope) {
  const { operationsEnabled } = useContext(AssistantDestinations);
  const request = useRequest(changed);
  const [page, setPage] = useState<OutboundMessages>();
  const [cancelling, setCancelling] = useState<string>();
  const stamp = (value: string) => instantLabel(value, overview.business.timezone);
  function load(cursor?: string) {
    void request.run(() => assistant.outboundMessages(tenant, { cursor }), result => {
      setPage(old => cursor && old ? { ...result, messages: mergeById(old.messages, result.messages) } : result);
      setCancelling(undefined);
    });
  }
  useEffect(() => load(), [assistant, tenant]);
  function cancel(id: string) {
    void request.run(() => assistant.cancelMessage(tenant, id), message => {
      setPage(old => old && { ...old, messages: mergeById(old.messages, [message]) });
      setCancelling(undefined);
    });
  }
  const locked = request.busy || request.needsRead;
  return <>
    <h2>Sent messages</h2>
    <p>Sent means the provider accepted the message. It does not confirm that it arrived or was read.
      Queued messages may wait for space under the daily limit.</p>
    <Feedback {...request} reload={() => load()} />
    {page && !request.error && <button type="button" disabled={request.busy} onClick={() => load()}>Refresh messages</button>}
    {page?.messages.length === 0 && <p>No messages recorded.</p>}
    {page?.messages.map(message => <article key={message.id} data-status={message.status}>
      <h3 dir="auto">{message.recipient.name && <>{message.recipient.name} · </>}{message.recipient.addressHint}</h3>
      <strong>{delivery[message.status]}</strong> · {message.channel === "email" ? "Email" : "SMS"}
      {message.automatic && <> · Automatic {message.automatic}</>}
      {overview.connections[message.channel] === "simulated" && <p>Current connection is simulated. No live delivery through this connection.</p>}
      <p>Created {stamp(message.createdAt)}</p>
      {message.sentAt && <p>Sent {stamp(message.sentAt)}</p>}
      {message.status === "queued" && <p>Send before {stamp(message.sendBefore)}</p>}
      {message.subject && <p dir="auto"><strong>{message.subject}</strong></p>}
      <p dir="auto">{message.body ?? "The text was erased after 90 days."}</p>
      {message.problem && <p dir="auto">{message.problem.message}</p>}
      <div className="settings-actions">
        {message.problem?.code === "TOO_LONG" && <Link to="/settings/notifications">Shorten notification text</Link>}
        {message.bookingId && <Link to={"/bookings/" + message.bookingId}>View booking</Link>}
        {message.leadId && operationsEnabled && <Link to={"/leads/" + message.leadId}>View lead</Link>}
        {message.status === "queued" && (cancelling === message.id ? <>
          <button type="button" disabled={locked} onClick={() => cancel(message.id)}>Confirm cancellation</button>
          <button type="button" disabled={locked} onClick={() => setCancelling(undefined)}>Keep queued</button>
        </> : <button type="button" disabled={locked || !!cancelling} onClick={() => setCancelling(message.id)}>Cancel message</button>)}
      </div>
    </article>)}
    {page?.nextCursor && <button type="button" disabled={locked} onClick={() => load(page.nextCursor!)}>More</button>}
  </>;
}

const tools = { notes: Notes, settings: Settings, setup: Setup, messages: Messages };

export function AssistantTools({ panel, ...props }: Scope & { panel: Panel }) {
  if (props.overview.tenantId !== props.tenant.toLowerCase() || props.overview.role !== "BUSINESS_OWNER") return null;
  const Tool = tools[panel];
  return <section key={props.tenant + panel} className="assistant-tools lx-panel"
    style={{ whiteSpace: "pre-line", overflowWrap: "anywhere", minWidth: 0 }}>
    <Tool {...props} />
  </section>;
}
