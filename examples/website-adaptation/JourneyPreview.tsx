import * as React from "react"
import { addPropertyControls, ControlType, RenderTarget } from "framer"

interface Props {
    siteId?: string
    testBooking?: boolean
    design?: string
    calendar?: "native" | "month" | "strip"
    style?: React.CSSProperties
}

// The preview is the default. Test reservations require a separate server grant.
const entry = "https://booking-lumin-checkout-staging-staging.up.railway.app/journey-embed.js"
const id = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

/**
 * @framerSupportedLayoutWidth any
 * @framerSupportedLayoutHeight auto
 */
export default function JourneyPreview({ siteId = "", testBooking = false, design = "", calendar = "native", style }: Props) {
    const booking = testBooking === true
    const tag = booking ? "lumin-journey-booking" : "lumin-journey-preview"
    const key = typeof siteId === "string" ? siteId.trim().toLowerCase() : ""
    const canvas = RenderTarget.current() === RenderTarget.canvas
    const [attempt, retry] = React.useState(0)
    const [result, update] = React.useState({ key: "", tag: "", attempt: -1, ok: false })
    const configured = id.test(key)
    const finished = result.key === key && result.tag === tag && result.attempt === attempt
    React.useEffect(() => {
        if (canvas || !configured) return
        if (!window.customElements) {
            update({ key, tag, attempt, ok: false })
            return
        }
        if (customElements.get(tag)) {
            update({ key, tag, attempt, ok: true })
            return
        }
        let done = false
        const loader = document.createElement("script")
        function finish(ok: boolean) {
            if (!done) update({ key, tag, attempt, ok })
            done = true
            clearTimeout(timer)
        }
        const timer = window.setTimeout(() => finish(false), 12000)
        loader.type = "module"
        loader.src = attempt ? entry + "?retry=" + attempt : entry
        loader.crossOrigin = "anonymous"
        loader.referrerPolicy = "origin"
        loader.onload = () => finish(Boolean(customElements.get(tag)))
        loader.onerror = () => finish(false)
        document.head.appendChild(loader)
        return () => {
            done = true
            clearTimeout(timer)
            loader.remove()
        }
    }, [configured, key, tag, canvas, attempt])
    const ready = configured && !canvas && finished && result.ok
    const failed = configured && !canvas && finished && !result.ok
    return (
        <section aria-label={booking ? "Test booking" : "Journey preview"} style={{ ...style, minWidth: 0 }}>
            {ready ? React.createElement(tag, {
                key, "site-id": key, "calendar-design": calendar, presentation: design.trim(), style: { display: "block", width: "100%", minWidth: 0 }
            }) : (
                <div style={{ background: "#033d4a", color: "#fff", borderRadius: 24,
                    padding: "clamp(24px,4vw,40px)", font: '16px/1.5 "Inter", sans-serif' }}>
                    <p style={{ margin: "0 0 16px", fontSize: 13, letterSpacing: "0.07em" }}>{booking ? "TEST BOOKING" : "STAGING PREVIEW"}</p>
                    <h2 style={{ font: '600 clamp(24px,3vw,36px)/1.2 "Cal Sans", sans-serif', margin: "0 0 12px" }}>
                        {failed ? (booking ? "Test booking unavailable" : "Preview unavailable") : !configured ? "Connect the published form" :
                         canvas ? "Open in Preview" : "Checking this website…"}
                    </h2>
                    <p role="status" style={{ margin: 0 }}>
                        {!configured ? "Set the Site ID from Booking Form in the component properties." :
                         failed ? "The form could not load. Check the approved website address." :
                         canvas ? "The form checks the website address before it loads." : "Waiting for the published form."}
                    </p>
                    <p style={{ margin: "12px 0 0" }}>{booking ? "Uses test inventory and simulated payments only." : "No reservations or payments are taken here."}</p>
                    {failed && <button type="button" onClick={() => retry(n => n + 1)}
                        style={{ marginTop: 20, padding: "12px 24px", minHeight: 44, cursor: "pointer",
                            border: "none", background: "#fff", color: "#012830", borderRadius: 48, font: "inherit" }}>
                        Try again
                    </button>}
                </div>
            )}
        </section>
    )
}

addPropertyControls(JourneyPreview, {
    siteId: { type: ControlType.String, title: "Site ID", defaultValue: "" },
    calendar: {type: ControlType.Enum, title: "Calendar", options: ["native", "month", "strip"],
        optionTitles: ["Date field", "Month", "Week"], defaultValue: "native", hidden: props => !!props.design?.trim()},
    design: {type: ControlType.String, title: "Design JSON", defaultValue: "", displayTextArea: true},
    testBooking: { type: ControlType.Boolean, title: "Test booking", defaultValue: false },
})
