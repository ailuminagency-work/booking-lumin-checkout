"""Offline browser regressions for independent owner sections and Framer deep-link recovery.

Requires Playwright Chromium, Node and the repository's installed esbuild, react and
react-dom. ARUBA_TEST_NODE_MODULES can point to an existing checkout's node_modules.
"""
import json
import os
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
PARENT = "https://aruba-framer-test.invalid"
FRAME = "https://aruba-charter-pilot--booking-lumin-checkout-staging.netlify.app"
SERVICE = {"id": "party-bus", "name": "Party Bus & Group Celebrations"}
REFERENCE = "00000000-0000-4000-8000-000000000001"


def bundle_framer():
    modules = Path(os.environ.get("ARUBA_TEST_NODE_MODULES", HERE.parents[1] / "node_modules")).resolve()
    code = (HERE / "FramerCharterTest.tsx").read_text(encoding="utf-8")
    code += '\nimport {createRoot} from "react-dom/client";createRoot(document.getElementById("root")).render(<FramerCharterTest/>);'
    bundle = """
const fs=require("node:fs"),path=require("node:path"),modules=process.argv[1];
const esbuild=require(path.join(modules,"esbuild"));
process.stdout.write(esbuild.buildSync({stdin:{contents:fs.readFileSync(0,"utf8"),loader:"tsx",resolveDir:path.dirname(modules)},
  bundle:true,write:false,platform:"browser",define:{"process.env.NODE_ENV":JSON.stringify("production")}}).outputFiles[0].text);
"""
    return subprocess.run(["node", "-e", bundle, str(modules)], input=code, text=True,
                          encoding="utf-8", capture_output=True, check=True, timeout=30).stdout


def run():
    script = bundle_framer()
    owner_html = (HERE / "public/owner.html").read_text(encoding="utf-8")
    guest_html = (HERE / "public/index.html").read_text(encoding="utf-8")
    denied = False
    receipt = None
    ops = []

    def serve(route):
        nonlocal receipt
        url = urlsplit(route.request.url)
        if url.path == "/api":
            body = route.request.post_data_json
            op = body["operation"]
            ops.append(op)
            if op == "owner_read":
                return route.fulfill(status=503, json={"error": "CHECK_STATUS"})
            if op == "service_owner_read":
                if denied:
                    return route.fulfill(status=403, json={"error": "OWNER_INVITATION_REQUIRED"})
                return route.fulfill(json={"data": {"requests": [{"serviceId": SERVICE["id"], "serviceName": SERVICE["name"],
                    "reference": REFERENCE, "guests": 3, "date": "2030-05-10", "status": "requested",
                    "name":"Fixture Guest", "email":"fixture@example.test", "notes":""}]}})
            if op == "session":
                return route.fulfill(json={"data":{"token":"local-guest-session"}})
            if op == "service_catalog":
                return route.fulfill(json={"data":{"services":[{"id":"jet-ski","name":"Jet Ski Adventures"},SERVICE]}})
            if op == "service_request":
                data = body["payload"]
                assert data["serviceId"] == SERVICE["id"]
                receipt = {"reference":REFERENCE,"serviceId":SERVICE["id"],"serviceName":SERVICE["name"],
                           "date":data["date"],"guests":data["guests"],"status":"requested"}
                return route.fulfill(json={"data":receipt})
            if op == "service_read":
                assert receipt and body["payload"]["reference"] == REFERENCE
                return route.fulfill(json={"data":receipt})
            raise AssertionError("Unexpected operation: " + op)
        if url.hostname == urlsplit(PARENT).hostname:
            if url.path == "/bundle.js":
                return route.fulfill(content_type="text/javascript",body=script)
            return route.fulfill(content_type="text/html",body='<div id="root"></div><script src="/bundle.js"></script>')
        if url.hostname == urlsplit(FRAME).hostname:
            if url.path == "/owner.html":
                return route.fulfill(content_type="text/html",body=owner_html)
            if url.path == "/":
                return route.fulfill(content_type="text/html",body=guest_html)
            if url.path in ["/deck.css","/charter.css"]:
                return route.fulfill(content_type="text/css",body=(HERE/"public"/url.path[1:]).read_text(encoding="utf-8"))
        return route.abort()

    with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ.get("CATAMARAN_BROWSER_PATH"),
                                                    timeout=20000) as browser:
        session=browser.new_context(service_workers="block")
        session.route("**/*", serve)
        page=session.new_page()
        page.goto(FRAME + "/owner.html#owner="+"c"*64)
        expect(page.locator("#status")).to_contain_text("could not load")
        expect(page.locator("#service-requests")).to_contain_text(REFERENCE)
        denied=True
        page.locator("#refresh").click()
        expect(page.locator("#access")).to_be_visible()
        expect(page.locator("#service-requests")).to_be_empty()
        expect(page.locator("#enquiries")).to_be_hidden()
        page.goto(PARENT + "/?experience=jet-ski#test="+"d"*64)
        guest=page.frame_locator("iframe")
        expect(guest.locator("#service-title")).to_have_text("Request Jet Ski Adventures")
        guest.locator("#experience-select").select_option(SERVICE["id"])
        page.wait_for_url(PARENT+"/?experience=party-bus")
        field=guest.locator("#request-date")
        field.fill(field.get_attribute("max"))
        guest.locator("#request-guests").fill("3")
        guest.locator("#request-name").fill("Fixture Guest")
        guest.locator("#request-email").fill("fixture@example.test")
        guest.locator("#submit-request").click()
        expect(guest.locator("#request-reference")).to_have_text(REFERENCE)
        page.reload()
        expect(guest.locator("#request-reference")).to_have_text(REFERENCE)
        expect(guest.locator("#receipt-experience")).to_have_text(SERVICE["name"])
        assert ops.count("service_request")==1 and ops.count("service_read")==1, ops
        print("PASS: owner enquiries survive charter outage, denial clears records, and the real Framer wrapper restores the selected service receipt after parent reload.")


if __name__ == "__main__":
    run()
