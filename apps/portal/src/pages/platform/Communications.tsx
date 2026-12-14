import { useState } from "react";
import { LxAvatar, LxHeader, LxPill } from "./shared";
import "./platform.css";

/** Front-end layout for Communications (design preview, sample threads). */

const THREADS = [
  {
    id: "maya", name: "Maya Chen", channel: "Email", unread: 2, time: "10:42",
    messages: [
      { from: "them", text: "Hi! Can I move my Saturday detail to Sunday morning?", at: "10:38" },
      { from: "me", text: "Of course — Sunday 9:00 AM is open. Shall I move it?", at: "10:40" },
      { from: "them", text: "Yes please, that works. Thank you!", at: "10:42" },
    ],
  },
  {
    id: "derek", name: "Derek Olson", channel: "SMS", unread: 0, time: "Yesterday",
    messages: [
      { from: "them", text: "Do you offer interior detailing for a 7-seater?", at: "16:02" },
      { from: "me", text: "We do — the Interior Reset covers 7-seaters for $180.", at: "16:10" },
    ],
  },
  {
    id: "priya", name: "Priya Raman", channel: "Email", unread: 1, time: "Yesterday",
    messages: [{ from: "them", text: "Sending over the signed service agreement now.", at: "11:15" }],
  },
];

const TEMPLATES = ["Booking confirmation", "Reminder 24h before", "Review request", "Payment receipt"];

export function CommunicationsPage() {
  const [activeId, setActiveId] = useState(THREADS[0]!.id);
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState<Array<{ from: string; text: string; at: string }>>([]);
  const active = THREADS.find(thread => thread.id === activeId) ?? THREADS[0]!;
  const messages = active.id === THREADS[0]!.id ? [...active.messages, ...sent] : active.messages;

  return (
    <div>
      <LxHeader title="Communications" subtitle="Conversations with customers, automated messages and templates.">
        <button type="button">Templates</button>
        <button type="button" className="lx-primary">+ New message</button>
      </LxHeader>

      <div className="lx-split">
        <section className="lx-panel" aria-label="Conversations">
          <div className="lx-panel-head"><h2>Inbox</h2><LxPill tone="violet">3 open</LxPill></div>
          <ul className="lx-list">
            {THREADS.map(thread => (
              <li key={thread.id}>
                <button type="button" className="lx-step" aria-current={thread.id === active.id} onClick={() => setActiveId(thread.id)} style={{ alignItems: "center" }}>
                  <LxAvatar name={thread.name} />
                  <span className="lx-step-main"><strong>{thread.name}</strong><small>{thread.channel} · {thread.time}</small></span>
                  {thread.unread ? <LxPill tone="violet">{thread.unread}</LxPill> : null}
                </button>
              </li>
            ))}
          </ul>
          <div className="lx-panel-head" style={{ marginTop: 18 }}><h2>Automated templates</h2></div>
          <ul className="lx-list">
            {TEMPLATES.map(name => (
              <li className="lx-row" key={name}>
                <span className="lx-row-main"><strong>{name}</strong><small>Sent automatically</small></span>
                <LxPill tone="green">On</LxPill>
              </li>
            ))}
          </ul>
        </section>

        <section className="lx-panel" aria-label={`Conversation with ${active.name}`}>
          <div className="lx-panel-head">
            <h2>{active.name}</h2>
            <span className="lx-row-meta"><LxPill tone="blue">{active.channel}</LxPill><button type="button">View booking</button></span>
          </div>
          <div className="lx-thread">
            {messages.map((message, i) => (
              <div key={`${message.at}-${i}`} className={message.from === "me" ? "lx-bubble mine" : "lx-bubble"}>
                {message.text}
                <small>{message.from === "me" ? "You" : active.name} · {message.at}</small>
              </div>
            ))}
          </div>
          <form className="lx-composer" onSubmit={event => { event.preventDefault(); if (!draft.trim()) return; setSent(list => [...list, { from: "me", text: draft.trim(), at: "Now" }]); setDraft(""); }}>
            <input value={draft} onChange={event => setDraft(event.target.value)} placeholder={`Reply to ${active.name}`} aria-label={`Reply to ${active.name}`} />
            <button type="submit" className="lx-primary">Send</button>
          </form>
        </section>
      </div>
    </div>
  );
}
