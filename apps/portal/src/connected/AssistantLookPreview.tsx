import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { defaultAppearance, type Appearance } from "@lumin/flow-ui/src/v5-appearance";
import { decodeAppearance } from "@lumin/flow-ui/src/v5-codec";
import { V5Preview, type PreviewService, type PreviewStep } from "@lumin/flow-ui/src/V5Preview";
import type { AssistantProposalStep } from "@lumin/contracts";
import { DeviceButtons } from "./V5Presentation";
import "./assistant-look-preview.css";

const widths = { Mobile: 376, Tablet: 650, Desktop: 900 };
type Device = keyof typeof widths;
// Drawn here, so that the settings of a picture can be seen without opening one of the owner's private pictures.
const picture = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">'
  + '<linearGradient id="a" y2="1"><stop stop-color="#9fc3ea"/><stop offset="1" stop-color="#fbe3c4"/></linearGradient><path fill="url(#a)" d="M0 0h640v360H0z"/>'
  + '<circle cx="470" cy="110" r="42" fill="#fff4dc"/><path fill="#7d9bb8" d="m0 250 170-120 130 110 120-80 220 130v70H0z"/><path fill="#54748f" d="M0 290q160-50 320 0t320-10v80H0z"/></svg>');
const example: PreviewService = {
  id: "example", name: "Example service", description: "Your own description goes here.", image: picture, duration: 60,
  options: [{ id: "one", label: "An extra" }, { id: "two", label: "Another extra" }],
};
const steps: PreviewStep[] = [
  { id: "service", kind: "service", label: "Service" }, { id: "options", kind: "options", label: "Extras" },
  { id: "schedule", kind: "schedule", label: "Date and time" }, { id: "questions", kind: "questions", label: "Details" },
  { id: "payment", kind: "payment", label: "Payment" },
];
// The screen that shows a setting best. All others can be seen on the first one.
const shown: Partial<Record<keyof Appearance, string>> = Object.fromEntries(Object.entries({
  options: ["optionStyle", "selection", "choiceLayout", "choicePrice", "choiceRadius", "choicePadding", "optionImage", "selectedBorder"],
  schedule: ["calendar", "slots", "dayRadius", "selectedDate", "unavailableDate", "legend"],
  questions: ["fieldStyle", "labelPosition", "labelSize", "focusColor", "fieldHeight", "fieldRadius", "fieldBorder"],
  payment: ["checkout", "summary", "total", "paymentSurface", "panelRadius"],
}).flatMap(([screen, keys]) => keys.map(key => [key, screen])));

/** Where the owner sees the difference first: the screen of the settings that change, and the width they are for. */
function firstView(before: Appearance, after: Appearance): { index: number; device: Device } {
  const changed = (Object.keys(after) as (keyof Appearance)[]).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  const screens = new Set(changed.map(key => shown[key]));
  const device = (["mobile", "tablet", "desktop"] as const).find(name => JSON.stringify(before.responsive[name]) !== JSON.stringify(after.responsive[name]));
  return {
    index: screens.size === 1 ? Math.max(0, steps.findIndex(step => screens.has(step.id))) : 0,
    device: changed.every(key => key === "responsive") && device ? device === "mobile" ? "Mobile" : device === "tablet" ? "Tablet" : "Desktop"
      : changed.includes("layout") || changed.includes("width") ? "Desktop" : "Mobile",
  };
}

/** The booking form with the proposed look, before anything is saved. It is an example: nothing in it can be pressed or sent. */
export function LookPreview({ look }: { look: NonNullable<AssistantProposalStep["look"]> }) {
  const after = useMemo(() => decodeAppearance(look.after)?.value, [look.after]);
  const before = useMemo(() => look.before === null ? defaultAppearance : decodeAppearance(look.before)?.value, [look.before]);
  return after && before ? <Preview key={look.before + look.after} before={before} after={after} /> : <p>The preview of this look cannot be shown here.</p>;
}

function Preview({ before, after }: { before: Appearance; after: Appearance }) {
  const [first] = useState(() => firstView(before, after));
  const [old, showOld] = useState(false), [index, setIndex] = useState(first.index), [device, setDevice] = useState<Device>(first.device);
  const space = useRef<HTMLDivElement>(null), [scale, setScale] = useState(1), width = widths[device], value = old ? before : after;
  // A wide form is drawn smaller in a narrow conversation instead of being cut off.
  useLayoutEffect(() => {
    const node = space.current!, fit = () => setScale(Math.min(1, node.clientWidth / width) || 1);
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width]);
  return <figure className="proposal-look">
    <div className="proposal-look-tools">
      <div role="group" aria-label="Look">{(["Before", "After"] as const).map(name =>
        <button type="button" key={name} aria-pressed={old === (name === "Before")} onClick={() => showOld(name === "Before")}>{name}</button>)}</div>
      <label>Screen <select value={index} onChange={event => setIndex(Number(event.target.value))}>
        {steps.map((step, i) => <option key={step.id} value={i}>{step.label}</option>)}
      </select></label>
      <DeviceButtons device={device} setDevice={name => setDevice(name as Device)} />
    </div>
    <div className="proposal-look-stage" data-theme={value.theme}>
      <div ref={space}>
        <div className="proposal-look-form" style={{ width, zoom: scale }} aria-hidden="true" {...{ inert: "" }}>
          <V5Preview value={value} services={[example]} serviceId={example.id} onService={() => {}} steps={steps} index={index} onIndex={setIndex} testing={false} />
        </div>
      </div>
    </div>
    <figcaption>An example service in {old ? "the look of today" : "the new look"}, without prices. Booking Form shows the saved look with your own services.</figcaption>
  </figure>;
}
