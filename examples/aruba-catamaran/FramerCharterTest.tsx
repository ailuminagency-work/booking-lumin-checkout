import * as React from "react"

const renderer = "https://aruba-charter-pilot--booking-lumin-checkout-staging.netlify.app"
const experiences = new Set(["catamaran", "jet-ski", "private-charter", "the-bonanza-lounge", "party-bus", "waterpark-transport"])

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
        const experience = new URLSearchParams(window.location.search).get("experience") || ""
        const frameUrl = new URL("/", renderer)
        if (experiences.has(experience)) {
            frameUrl.searchParams.set("experience", experience)
        }
        if (/^[0-9a-f]{64}$/.test(invitation)) {
            history.replaceState(history.state, "", location.pathname + location.search)
            frameUrl.hash = "test=" + invitation
            setSource(frameUrl.href)
        } else {
            // A repeated mount effect sees the address after the invitation was removed.
            setSource(previous => previous || frameUrl.href)
        }
        let trackingGallery = false
        let scheduled = 0
        function sendViewport() {
            scheduled = 0
            const element = frame.current
            if (!element || !trackingGallery) return
            const bounds = element.getBoundingClientRect()
            const viewport = window.visualViewport
            const top = viewport?.offsetTop ?? 0
            const bottom = top + (viewport?.height ?? window.innerHeight)
            const start = Math.max(0, top - bounds.top)
            const end = Math.min(bounds.height, bottom - bounds.top)
            if (end > start) element.contentWindow?.postMessage({
                type:"aruba-pilot:visible-region", top:Math.round(start), height:Math.round(end - start)
            }, renderer)
        }
        function scheduleViewport() {
            if (trackingGallery && !scheduled) scheduled = requestAnimationFrame(sendViewport)
        }
        function resize(event: MessageEvent) {
            if (event.origin !== renderer || event.source !== frame.current?.contentWindow) return
            if (event.data?.type === "aruba-pilot:experience" && experiences.has(event.data.experience)) {
                const url = new URL(window.location.href)
                url.searchParams.set("experience", event.data.experience)
                history.replaceState(history.state, "", url.href)
                return
            }
            if (event.data?.type === "aruba-pilot:height" && Number.isInteger(event.data.height)) {
                setHeight(Math.max(340, Math.min(3200, event.data.height)))
            } else if (event.data?.type === "aruba-pilot:gallery" && typeof event.data.open === "boolean") {
                trackingGallery = event.data.open
                scheduleViewport()
            }
        }
        window.addEventListener("message", resize)
        window.addEventListener("scroll", scheduleViewport, {passive:true})
        window.addEventListener("resize", scheduleViewport)
        window.visualViewport?.addEventListener("resize", scheduleViewport)
        window.visualViewport?.addEventListener("scroll", scheduleViewport)
        return () => {
            cancelAnimationFrame(scheduled)
            window.removeEventListener("message", resize)
            window.removeEventListener("scroll", scheduleViewport)
            window.removeEventListener("resize", scheduleViewport)
            window.visualViewport?.removeEventListener("resize", scheduleViewport)
            window.visualViewport?.removeEventListener("scroll", scheduleViewport)
        }
    }, [])

    return <main style={{...style, width:"100%", minWidth:0, background:"#faf9f3"}}>
        {source ? <iframe ref={frame} title="Private catamaran test booking"
            src={source} referrerPolicy="origin" sandbox="allow-scripts allow-same-origin allow-forms"
            style={{display:"block", width:"100%", height, border:0}}/>
            : <p style={{padding:24, color:"#123e39"}}>Opening the private catamaran test…</p>}
    </main>
}
