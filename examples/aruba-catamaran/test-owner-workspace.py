"""Exercise the owner workspace in Chromium with local synthetic booking and enquiry records.

Set ARUBA_OWNER_DESIGN_EVIDENCE to a directory to save desktop and phone screenshots.
"""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
THEME = HERE.parents[1] / "packages" / "ui"
ORIGIN = "https://owner-ui.invalid"
BOOKINGS = [
    {"reference":"ALC-0000000000000001", "vessel":"Sea Glass", "name":"Alex Rivera", "guests":4, "amount":84000},
    {"reference":"ALC-0000000000000002", "vessel":"Blue Horizon", "name":"Casey Lane", "guests":7, "amount":126000},
    {"reference":"ALC-0000000000000003", "vessel":"Sea Glass", "name":"Jamie Chen", "guests":6, "amount":84000},
]
ENQUIRIES = [
    {"reference":"00000000-0000-4000-8000-000000000001", "serviceName":"Jet Ski Adventures", "status":"requested"},
    {"reference":"00000000-0000-4000-8000-000000000002", "serviceName":"The Bonanza Lounge", "status":"reviewed"},
]


def run():
    receipts = [{**b, "guest":{"name":b["name"], "email":"fixture@example.test"},
                 "start":f"2030-05-{10+i:02}T13:00:00Z", "end":f"2030-05-{10+i:02}T15:00:00Z",
                 "currency":"USD", "totalCents":b["amount"], "allocation":"consumed",
                 "state":"confirmed", "paymentState":"succeeded"} for i, b in enumerate(BOOKINGS)]
    requests = [{**r, "email":"enquiry@example.test", "name":"Jordan Park", "notes":"Private group",
                 "date":"2030-05-12", "guests":5} for r in ENQUIRIES]
    writes = []
    assets = {"/owner.html":HERE / "public/owner.html", "/owner.css":HERE / "public/owner.css",
              "/internal-theme.css":THEME / "internal-theme.css",
              "/fonts/dm-sans-latin.woff2":THEME / "fonts/dm-sans-latin.woff2"}

    def route_request(route):
        path = route.request.url.removeprefix(ORIGIN)
        if path in assets:
            return route.fulfill(path=str(assets[path]))
        if path == "/api":
            if route.request.headers.get("authorization") != "Bearer fixture-owner":
                return route.fulfill(status=403, json={"error":"OWNER_INVITATION_REQUIRED"})
            body = route.request.post_data_json
            if body["operation"] == "owner_read":
                return route.fulfill(json={"data":{"bookings":receipts}})
            if body["operation"] == "service_owner_read":
                return route.fulfill(json={"data":{"requests":requests}})
            if body["operation"] == "service_owner_review":
                ref = body["payload"]["reference"]
                record = next(r for r in requests if r["reference"] == ref)
                record["status"] = "reviewed"
                writes.append(ref)
                return route.fulfill(json={"data":record})
        return route.abort()

    target = Path(os.environ["ARUBA_OWNER_DESIGN_EVIDENCE"]) if os.environ.get("ARUBA_OWNER_DESIGN_EVIDENCE") else None
    if target:
        target.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p, p.chromium.launch(executable_path=os.environ.get("CATAMARAN_BROWSER_PATH")) as browser:
        page = browser.new_page(viewport={"width":1440, "height":960}, reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/*", route_request)
        page.goto(ORIGIN + "/owner.html")
        expect(page.locator("#access")).to_be_visible()
        expect(page.locator("#workspace")).to_be_hidden()
        page.locator("#owner-code").fill("fixture-owner")
        page.locator("#owner-code").press("Enter")
        expect(page.locator("#booking-count")).to_have_text("3")
        expect(page.locator("#booking-value")).to_have_text("$2,940")
        expect(page.locator("#guest-count")).to_have_text("17")
        expect(page.locator("#awaiting-count")).to_have_text("1")
        expect(page.locator("#reviewed-count")).to_have_text("1")
        expect(page.locator("#vessel-mix meter")).to_have_count(2)
        page.evaluate("document.fonts.ready")
        expect(page.locator("#bookings .record-choice")).to_have_count(3)
        assert page.evaluate("document.fonts.check('16px \"DM Sans\"')")
        if target:
            page.screenshot(path=target / "owner-desktop.png", full_page=True)
        for width in [320, 375, 390, 430, 768, 1024, 1440]:
            page.set_viewport_size({"width":width, "height":900})
            assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), width
            for selector in ["#show-bookings", "#refresh", "#record-filter", "#record-search", "#bookings article"]:
                r = page.locator(selector).bounding_box()
                assert r and r["x"] >= -1 and r["x"] + r["width"] <= width + 1, (width, selector)
            if target and width == 390:
                page.screenshot(path=target / "owner-mobile.png", full_page=True)
        page.locator("#record-filter").select_option("Blue Horizon")
        expect(page.locator("#bookings .record-choice")).to_have_count(1)
        expect(page.locator("#bookings article .amount")).to_have_text("USD 1,260.00")
        page.locator("#record-filter").select_option("")
        page.locator("#record-search").fill("no such booking")
        expect(page.locator("#bookings")).to_contain_text("No records match")
        page.locator("#record-search").fill("jamie")
        expect(page.locator("#bookings article .email")).to_have_text("fixture@example.test")
        page.locator("#record-search").fill("")
        page.locator('[data-select-reference="ALC-0000000000000002"]').focus()
        page.keyboard.press("Enter")
        expect(page.locator('#bookings article[data-reference="ALC-0000000000000002"]')).to_be_visible()
        page.locator("#show-enquiries").focus()
        page.keyboard.press("Space")
        page.locator("#open-requested").click()
        expect(page.locator("#record-filter")).to_have_value("requested")
        expect(page.locator("#service-requests .record-choice")).to_have_count(1)
        page.get_by_role("button", name="Mark reviewed").click()
        expect(page.locator("#awaiting-count")).to_have_text("0")
        expect(page.locator("#reviewed-count")).to_have_text("2")
        expect(page.locator("#service-requests")).to_contain_text("No records match")
        page.locator("#open-reviewed").click()
        expect(page.locator("#record-filter")).to_have_value("reviewed")
        expect(page.locator("#service-requests .record-choice")).to_have_count(2)
        page.locator("#refresh").click()
        expect(page.locator("#service-requests .record-choice")).to_have_count(2)
        page.reload()
        page.locator("#open-queue").click()
        expect(page.locator("#service-requests article")).to_contain_text("Reviewed")
        assert writes == [ENQUIRIES[0]["reference"]], writes
        assert not errors, errors
        print("PASS: owner entry, reconciled totals, selection, filters, keyboard, review, refresh, readback and seven responsive widths.")


if __name__ == "__main__":
    run()
