"""Submit one synthetic enquiry per partner service and reconcile it in the private staging owner ledger.

Uses the guest and owner bookmarks written by build-preview.mjs. Set CATAMARAN_BROWSER_PATH
to an installed Chromium if needed. ARUBA_SERVICES_REPORT optionally saves the outcome.
This test marks only requests it created as reviewed. It never contacts a provider.
Use --links-only separately to verify the five Framer detail handoffs without submitting a request.
"""

import argparse
import json
import os
import re
import sys
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import TimeoutError as BrowserTimeout
from playwright.sync_api import expect, sync_playwright


API = "https://hqgtjztrsizjrsidtlqt.supabase.co/functions/v1/aruba-life-charter-pilot"
FRAMER = "https://extended-panther-386338.framer.app"
RENDERER = "https://aruba-charter-pilot--booking-lumin-checkout-staging.netlify.app"
GUEST_FRAME = 'iframe[title="Private catamaran test booking"]'
PRIVATE = Path.home() / ".booking-lumin-local" / "aruba-life-pilot"
ARUBA = timezone(timedelta(hours=-4))
SERVICES = [
    ("jet-ski", "Jet Ski Adventures", 320),
    ("private-charter", "Coral Private Boat Charter", 1280),
    ("the-bonanza-lounge", "The Bonanza Lounge", 390),
    ("party-bus", "Party Bus & Group Celebrations", 768),
    ("waterpark-transport", "Aruba Waterpark Experiences", 375),
]


class VerificationError(Exception):
    """Messages in this class are safe to print."""


def verify(condition, message):
    if not condition:
        raise VerificationError(message)


def operation(request):
    if request.url == API and request.method == "POST":
        return request.post_data_json.get("operation")
    return None


def response_for(page, action, callback):
    try:
        with page.expect_response(lambda response: operation(response.request) == action, timeout=40000) as pending:
            callback()
    except BrowserTimeout as error:
        raise VerificationError(f"No completed {action} response after the browser action.") from error
    return pending.value


def data(reply, label):
    verify(reply.ok, f"{label} returned HTTP {reply.status}.")
    value = reply.json().get("data")
    verify(isinstance(value, dict), f"{label} returned no data.")
    return value


def send(context, token, action, payload):
    return context.request.post(API, data={"operation": action, "payload": payload},
                                headers={"Authorization": "Bearer " + token}, max_redirects=0)


def open_bookmark(page, name):
    path = PRIVATE / name
    verify(path.is_file(), f"Missing private staging bookmark {name}.")
    page.goto(path.as_uri(), wait_until="commit")


def verify_record(record, expected):
    for field, value in expected.items():
        verify(record.get(field) == value, f"{expected['serviceId']} record has incorrect {field}.")


def verify_width(page, ui, selector):
    rects = ui.locator(selector).evaluate("""element => {
        const root = element.ownerDocument.documentElement;
        const bounds = element.getBoundingClientRect();
        return {width:root.clientWidth, scroll:root.scrollWidth, left:bounds.left, right:bounds.right};
    }""")
    verify(0 < rects["width"] <= page.viewport_size["width"] + 1 and
           rects["scroll"] <= rects["width"] + 1 and -1 <= rects["left"] <= rects["right"] <= rects["width"] + 1,
           f"Horizontal overflow at {page.viewport_size['width']}px on {selector}.")


def visible_receipt(ui, expected):
    expect(ui.locator("#service-receipt")).to_be_visible()
    for selector, key in [("#request-reference", "reference"), ("#receipt-experience", "serviceName"),
                          ("#receipt-date", "date"), ("#receipt-guests", "guests")]:
        expect(ui.locator(selector)).to_have_text(str(expected[key]))
    expect(ui.locator("#request-status")).to_have_text(expected["status"].title(), ignore_case=True)
    expect(ui.locator("#receipt-explanation")).to_contain_text(
        "No payment has been taken" if expected["status"] == "reviewed" else "No booking or payment has been made")


def new_request(browser, index, slug, name, width, date):
    context = browser.new_context(viewport={"width": width, "height": 900}, has_touch=width <= 430)
    page = context.new_page()
    page.set_default_timeout(30000)
    seen = []
    page.on("request", lambda request: seen.append(operation(request)) if operation(request) else None)
    with page.expect_response(lambda response: operation(response.request) == "session", timeout=40000) as admission:
        catalog = data(response_for(page, "service_catalog", lambda: open_bookmark(page, "open-framer-test.html")),
                       "Experience list")
    token = data(admission.value, "Guest admission")["token"]
    verify(urlsplit(page.url).hostname == urlsplit(FRAMER).hostname, "Unexpected Framer project.")
    actual = {(service["id"], service["name"]) for service in catalog["services"]}
    verify(actual == {(sid, title) for sid, title, _ in SERVICES}, "The five partner service titles do not match Aruba Life.")
    ui = page.frame_locator(GUEST_FRAME)
    verify(ui.locator('meta[name="booking-api"]').get_attribute("content") == API, "Unexpected guest API.")
    expect(ui.locator("#experience-select option")).to_have_count(6)
    ui.locator("#experience-select").select_option(slug)
    form = ui.locator("#service-request")
    expect(form).to_be_visible()
    verify_width(page, ui, "#submit-request")
    guest = {"name": f"Aruba Test Guest {index}", "email": f"synthetic.aruba.{slug}@example.test",
             "notes": f"Synthetic {name} enquiry. No supplier contact."}
    requested = {"serviceId": slug, "serviceName": name, "date": date, "guests": index + 2, "status": "requested"}
    for field, value in [("date", date), ("guests", str(requested["guests"])), *guest.items()]:
        control = form.locator("#request-" + field)
        if control.evaluate("el => el.tagName") == "SELECT":
            control.select_option(value)
        else:
            control.fill(value)
    invalid = form.evaluate("el => [...el.querySelectorAll(':invalid')].map(field => field.id)")
    verify(not invalid, f"{slug} form fields rejected valid synthetic inputs: {', '.join(invalid)}.")
    reply = response_for(page, "service_request", ui.locator("#submit-request").click)
    receipt = data(reply, "Guest request")
    reference = receipt.get("reference")
    verify(isinstance(reference, str) and re.fullmatch(r"[A-Za-z0-9-]{6,64}", reference), "Invalid service reference.")
    requested["reference"] = reference
    verify_record(receipt, requested)
    visible_receipt(ui, requested)
    verify_width(page, ui, "#service-receipt")
    retry = data(send(context, token, "service_request", reply.request.post_data_json["payload"]), "Identical retry")
    verify_record(retry, requested)
    refreshed = data(response_for(page, "service_read", lambda: page.reload(wait_until="domcontentloaded")), "Guest reload")
    verify_record(refreshed, requested)
    visible_receipt(ui, requested)
    return {"context": context, "page": page, "ui": ui, "token": token, "seen": seen,
            "expected": requested, "guest": guest, "width": width}


def ledger_record(page, records, visit, state):
    expected = {**visit["expected"], **visit["guest"], "status": state}
    reference = expected["reference"]
    matches = [row for row in records if row["reference"] == reference]
    verify(len(matches) == 1, f"Expected one owner record for {expected['serviceId']}.")
    verify_record(matches[0], expected)
    page.locator("#show-enquiries").click()
    page.locator(f'#service-requests [data-select-reference="{reference}"]').click()
    row = page.locator(f'#service-requests [data-reference="{reference}"]')
    expect(row).to_have_count(1)
    for value in [expected["serviceName"], expected["name"], expected["email"], expected["notes"],
                  expected["date"], reference]:
        expect(row).to_contain_text(value)
    for label, key in [("Guests", "guests"), ("Status", "status")]:
        expect(row.get_by_text(label, exact=True).locator("xpath=following-sibling::dd[1]")).to_have_text(str(expected[key]))
    return row


def check_links():
    with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ.get("CATAMARAN_BROWSER_PATH")) as browser:
        page = browser.new_context(viewport={"width": 390, "height": 844}).new_page()
        data(response_for(page, "service_catalog", lambda: open_bookmark(page, "open-framer-test.html")), "Guest entry")
        for slug, title, _ in SERVICES:
            page.goto(FRAMER + "/?experience=" + slug, wait_until="domcontentloaded")
            # Check the handoff in the frame URL independently from the persisted guest selection.
            expect(page.locator(GUEST_FRAME)).to_have_attribute(
                "src", re.compile(re.escape(RENDERER) + r"/\?experience=" + re.escape(slug) + r"(?:#.*)?$"), timeout=20000)
            ui = page.frame_locator(GUEST_FRAME)
            expect(ui.locator("#experience-select")).to_have_value(slug, timeout=30000)
            expect(ui.locator("#service-title")).to_contain_text(title)
        return {"checkedAt": datetime.now(timezone.utc).isoformat(), "from": FRAMER,
                "verifiedExperienceLinks": [slug for slug, _, _ in SERVICES]}


def run():
    today = datetime.now(ARUBA).date()
    with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ.get("CATAMARAN_BROWSER_PATH")) as browser:
        visits = []
        for index, (slug, name, width) in enumerate(SERVICES):
            visits.append(new_request(browser, index, slug, name, width, (today + timedelta(days=index + 3)).isoformat()))
        references = [v["expected"]["reference"] for v in visits]
        verify(len(set(references)) == len(SERVICES), "Different service requests shared a reference.")
        catalog = data(send(visits[0]["context"], visits[0]["token"], "catalog", {}), "Charter availability")
        counts = {vessel: sum(1 for d in catalog["departures"] if d["vessel"] == vessel and d["available"])
                  for vessel in ("Sea Glass", "Blue Horizon")}
        for visit, neighbor in zip(visits, visits[1:] + visits[:1]):
            denied = send(visit["context"], visit["token"], "service_read", {"reference": neighbor["expected"]["reference"]})
            verify(denied.status == 404 and denied.json().get("error") == "NOT_FOUND", "Another guest could read an enquiry.")
        owner = browser.new_context(viewport={"width": 1280, "height": 900}).new_page()
        read = response_for(owner, "service_owner_read", lambda: open_bookmark(owner, "open-owner-test.html"))
        verify(urlsplit(owner.url).hostname == urlsplit(RENDERER).hostname, "Unexpected owner ledger origin.")
        records = data(read, "Owner ledger")["requests"]
        for visit in visits:
            row = ledger_record(owner, records, visit, "requested")
            action = row.get_by_role("button", name="Mark reviewed", exact=True)
            review = data(response_for(owner, "service_owner_review", action.click), "Owner mark reviewed")
            verify_record(review, {**visit["expected"], "status": "reviewed"})
            expect(row).to_contain_text(re.compile("reviewed", re.IGNORECASE))
        fresh = data(response_for(owner, "service_owner_read", lambda: owner.reload(wait_until="domcontentloaded")),
                     "Owner reload")["requests"]
        for visit in visits:
            ledger_record(owner, fresh, visit, "reviewed")
            reviewed = {**visit["expected"], "status": "reviewed"}
            page, ui = visit["page"], visit["ui"]
            result = data(response_for(page, "service_read", lambda: page.reload(wait_until="domcontentloaded")),
                          "Guest reload after owner review")
            verify_record(result, reviewed)
            visible_receipt(ui, reviewed)
            verify(set(visit["seen"]).isdisjoint({"hold", "confirm"}), "An enquiry attempted an inventory or payment operation.")
        screenshot = os.environ.get("ARUBA_REVIEWED_SCREENSHOT")
        if screenshot:
            visits[1]["ui"].locator("#service-receipt").screenshot(path=screenshot)
        return {"checkedAt": datetime.now(timezone.utc).isoformat(), "host": FRAMER, "owner": RENDERER + "/owner.html",
                "serviceRequests": [{**v["expected"], "statusAfterOwnerReview": "reviewed", "width": v["width"],
                                     "identicalRetryReturnedSameReference": True, "oneOwnerRow": True,
                                     "foreignGuestReadDenied": True, "guestAndOwnerReloaded": True,
                                     "noHoldOrConfirmationSubmitted": True} for v in visits],
                "remainingCharterDeparturesAtRead": counts}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--links-only", action="store_true", help="read-only Framer experience link acceptance")
    try:
        output = json.dumps(check_links() if parser.parse_args().links_only else run(), indent=2)
        if os.environ.get("ARUBA_SERVICES_REPORT"):
            target = Path(os.environ["ARUBA_SERVICES_REPORT"])
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(output + "\n", encoding="utf-8")
        print(output)
    except Exception as error:
        # Playwright's raw errors can contain private bookmark fragments or filled invitations.
        frame = next((f for f in reversed(traceback.extract_tb(error.__traceback__)) if f.filename == __file__), None)
        where = f"{frame.name} line {frame.lineno}" if frame else "setup"
        reason = str(error) if isinstance(error, VerificationError) else type(error).__name__
        print(f"Service acceptance failed in {where}: {reason}", file=sys.stderr)
        sys.exit(1)
