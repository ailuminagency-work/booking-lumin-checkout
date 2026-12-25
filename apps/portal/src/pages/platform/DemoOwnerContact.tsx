import { useRef, useState, type FormEvent } from "react";
import { demoServiceChoice, readDemoOnboarding, saveDemoOnboarding } from "../../demo-onboarding/choice";

/** The owner entered at demo setup is separate from the sample staff directory. */
export function DemoOwnerContact() {
  const [account, setAccount] = useState(readDemoOnboarding);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const opener = useRef<HTMLButtonElement>(null);

  if (!account) return <p className="kit-hint">No owner contact is saved in this browser.</p>;

  function close(message: string) {
    setEditing(false);
    setError("");
    setNotice(message);
    opener.current?.focus();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account) return;
    const data = new FormData(event.currentTarget);
    const ownerName = String(data.get("ownerName") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    if (!ownerName || ownerName.length > 200 || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Enter the owner’s name and a valid email address.");
      return;
    }
    const current = readDemoOnboarding();
    if (!current || current.serviceKey !== account.serviceKey || current.ownerName !== account.ownerName || current.email !== account.email) {
      setError("The saved setup changed or is unreadable. Reopen Settings before editing it.");
      return;
    }
    try {
      saveDemoOnboarding({ ...current, ownerName, email });
      const saved = readDemoOnboarding();
      if (saved?.ownerName === ownerName && saved.email === email && saved.serviceKey === current.serviceKey) {
        setAccount(saved);
        close("Owner contact saved in this browser.");
        return;
      }
    } catch {
      // Keep the draft available if browser storage is blocked or full.
    }
    setError("Could not verify this contact in browser storage. Check the available space and try again.");
  }

  return <>
    <dl className="kit-facts">
      <div><dt>Service type</dt><dd>{demoServiceChoice(account.serviceKey)?.label}</dd></div>
      <div><dt>Owner name</dt><dd>{account.ownerName}</dd></div>
      <div><dt>Owner email</dt><dd>{account.email}</dd></div>
    </dl>
    <p className="kit-hint">These details stay in this browser. Editing them does not change sign-in, access or billing.</p>
    <button className="kit-btn" type="button" ref={opener} aria-expanded={editing}
      onClick={() => { setEditing(!editing); setNotice(""); setError(""); }}>Edit owner contact</button>
    {editing && <form noValidate onSubmit={save} onChange={() => setError("")}>
      <fieldset className="owp-filters">
        <legend>Demo owner contact</legend>
        <label>Business owner name<input name="ownerName" autoFocus required maxLength={200} defaultValue={account.ownerName} /></label>
        <label>Owner email<input type="email" name="email" required maxLength={200} defaultValue={account.email} /></label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="kit-page-actions">
        <button className="btn btn-primary" type="submit">Save owner contact</button>
        <button className="btn btn-secondary" type="button" onClick={() => close("Contact edits discarded.")}>Cancel contact edits</button>
      </div>
    </form>}
    {notice && <p role="status">{notice}</p>}
  </>;
}
