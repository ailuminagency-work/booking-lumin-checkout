import * as React from "react"

const renderer = "https://aruba-charter-pilot--booking-lumin-checkout-staging.netlify.app"

/** @framerSupportedLayoutWidth any
 * @framerSupportedLayoutHeight auto
 */
export default function FramerCharterTest({style}: {style?: React.CSSProperties}) {
    const frame = React.useRef<HTMLIFrameElement>(null)
    const [source, setSource] = React.useState("")
    const [height, setHeight] = React.useState(940)

    React.useEffect(() => {
        // An invitation is carried in a fragment and passed only to the fixed test renderer.
        const invitation = new URLSearchParams(window.location.hash.slice(1)).get("test") || ""
        if (/^[0-9a-f]{64}$/.test(invitation)) {
            history.replaceState(history.state, "", location.pathname + location.search)
            setSource(renderer + "/#test=" + invitation)
        } else {
            // A repeated mount effect sees the address after the invitation was removed.
            setSource(previous => previous || renderer + "/")
        }
        function resize(event: MessageEvent) {
            if (event.origin !== renderer || event.source !== frame.current?.contentWindow) return
            if (event.data?.type === "aruba-pilot:height" && Number.isInteger(event.data.height)) {
                setHeight(Math.max(340, Math.min(3200, event.data.height)))
            }
        }
        window.addEventListener("message", resize)
        return () => window.removeEventListener("message", resize)
    }, [])

    return <main style={{...style, width:"100%", minWidth:0, background:"#faf9f3"}}>
        {source ? <iframe ref={frame} title="Private catamaran test booking"
            src={source} referrerPolicy="origin" sandbox="allow-scripts allow-same-origin allow-forms"
            style={{display:"block", width:"100%", height, border:0}}/>
            : <p style={{padding:24, color:"#123e39"}}>Opening the private catamaran test…</p>}
    </main>
}
