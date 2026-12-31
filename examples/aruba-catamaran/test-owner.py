"""Reconcile two existing synthetic guest receipts in the private owner ledger.

Usage: python test-owner.py sea-glass-report.json blue-horizon-report.json
Either positional argument may also be its exact ALC- reference (four guests).
Set CATAMARAN_TEST_API. The default owner and guest bookmarks are the private
HTML launchers created by build-preview.mjs. Override CATAMARAN_OWNER_BOOKMARK
or CATAMARAN_GUEST_BOOKMARK as needed. If the guest bookmark is absent, use
CATAMARAN_TEST_ENTRY_FILE for guest admission. CATAMARAN_BROWSER_PATH selects
an installed Chromium. CATAMARAN_OWNER_REPORT writes the reconciled references.
"""

import argparse
import json
import os
import re
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


PRIVATE_DIR = Path.home() / ".booking-lumin-local" / "aruba-life-pilot"
REFERENCE = re.compile(r"ALC-[0-9A-F]{16}")
GUEST = {"name": "Alex Morgan", "email": "alex.morgan@example.test"}


class CheckFailed(Exception):
    """Contains only diagnostic text suitable for a test log."""


def check(condition, message):
    if not condition:
        raise CheckFailed(message)


def expected_receipt(argument, vessel, cents):
    expected = {"vessel": vessel, "totalCents": cents, "currency": "USD", "guests": 4,
                "guest": GUEST, "state": "confirmed", "paymentState": "succeeded", "allocation": "consumed"}
    if REFERENCE.fullmatch(argument):
        return {**expected, "reference": argument}
    source = json.loads(Path(argument).read_text(encoding="utf-8-sig"))
    check(isinstance(source, dict) and isinstance(source.get("reference"), str)
          and REFERENCE.fullmatch(source["reference"]), f"Invalid {vessel} guest report reference.")
    check(source.get("vessel") == vessel and source.get("totalCents") == cents and source.get("currency") == "USD",
          f"The {vessel} guest report does not match the expected charter rate.")
    check(source.get("confirmState") == "confirmed" and source.get("paymentState") == "succeeded"
          and source.get("syntheticGuest") == GUEST and type(source.get("guests")) is int and source["guests"] > 0,
          f"Expected a confirmed synthetic {vessel} guest report.")
    return {**expected, **{k: source[k] for k in ("reference", "guests", "start", "end")}}


def matches(response, api, op):
    return (response.url == api and response.request.method == "POST"
            and response.request.post_data_json.get("operation") == op)


def wait_response(page, api, op, action):
    with page.expect_response(lambda response: matches(response, api, op), timeout=40000) as pending:
        action()
    return pending.value


def open_bookmark(page, path):
    check(path.is_file(), "The private bookmark file is missing.")
    page.goto(path.resolve().as_uri(), wait_until="commit")


def reconcile(page, response, expected):
    check(response.ok, f"Owner read returned HTTP {response.status}.")
    records = response.json().get("data", {}).get("bookings")
    check(isinstance(records, list), "The owner ledger response has no bookings list.")
    for values in expected:
        vessel, reference = values["vessel"], values["reference"]
        matches_ref = [r for r in records if r.get("reference") == reference]
        check(len(matches_ref) == 1, f"Expected exactly one owner record for the supplied {vessel} receipt.")
        for key, value in values.items():
            check(matches_ref[0].get(key) == value, f"The owner record for {vessel} has a different {key}.")
        page.locator("#show-bookings").click()
        page.locator(f'#bookings [data-select-reference="{reference}"]').click()
        row = page.locator(f'#bookings article[data-reference="{reference}"]')
        expect(row).to_have_count(1)
        expect(row.get_by_role("heading", name=vessel, exact=True)).to_be_visible()
        expect(row.locator(".amount")).to_have_text(f'USD {values["totalCents"] / 100:,.2f}')
        for label, key in [("Reference", "reference"), ("Guests", "guests"), ("Booking", "state"),
                           ("Test payment", "paymentState"), ("Vessel allocation", "allocation")]:
            # A term's following definition is the displayed value for that label.
            definition = row.get_by_text(label, exact=True).locator("xpath=following-sibling::dd[1]")
            expect(definition).to_have_text(str(values[key]))
        expect(row.locator(".email")).to_have_text(GUEST["email"])
        expect(row.get_by_text("Test guest", exact=True).locator("xpath=following-sibling::dd[1]")).to_contain_text(GUEST["name"])
        record = matches_ref[0]
        sailing = page.evaluate("""([start, end]) => new Intl.DateTimeFormat("en-US", {
            timeZone:"America/Aruba", month:"short", day:"numeric", year:"numeric",
            hour:"numeric", minute:"2-digit"
        }).formatRange(new Date(start), new Date(end))""", [record["start"], record["end"]])
        expect(row.locator(".record-head .sub")).to_have_text(sailing)
    check(not urlsplit(page.url).fragment, "The owner page retained its invitation fragment.")


def independent_guest(context, api, path):
    if path.is_file() or "CATAMARAN_GUEST_BOOKMARK" in os.environ:
        page = context.new_page()
        admission = wait_response(page, api, "session", lambda: open_bookmark(page, path))
        expect(page.frame_locator('iframe[title="Private catamaran test booking"]').locator("#search")).to_be_visible(timeout=30000)
        check(not any(urlsplit(frame.url).fragment for frame in [page.main_frame, admission.frame]),
              "The guest page retained its invitation fragment.")
        source = "private Framer bookmark"
    else:
        entry_path = Path(os.environ.get("CATAMARAN_TEST_ENTRY_FILE", PRIVATE_DIR / "entry"))
        entry = entry_path.read_text(encoding="utf-8-sig").strip()
        admission = context.request.post(api, data={"operation": "session", "payload": {}},
                                         headers={"Authorization": "Bearer " + entry}, max_redirects=0)
        source = "private guest invitation"
    check(admission.ok, f"Independent guest admission returned HTTP {admission.status}.")
    token = admission.json().get("data", {}).get("token")
    check(isinstance(token, str) and token, "Guest admission returned no session.")
    denial = context.request.post(api, data={"operation": "owner_read", "payload": {}},
                                  headers={"Authorization": "Bearer " + token}, max_redirects=0)
    check(denial.status == 403 and denial.json() == {"error": "OWNER_INVITATION_REQUIRED"},
          "The owner ledger did not return the expected denial to the independent guest.")
    return source


def run(args):
    api = os.environ.get("CATAMARAN_TEST_API", "")
    parsed = urlsplit(api)
    check(parsed.hostname and not parsed.username and not parsed.password and not parsed.fragment
          and (parsed.scheme == "https" or (parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1", "::1"))),
          "Set CATAMARAN_TEST_API to the pilot endpoint.")
    expected = [expected_receipt(args.sea_glass, "Sea Glass", args.sea_cents),
                expected_receipt(args.blue_horizon, "Blue Horizon", args.blue_cents)]
    check(expected[0]["reference"] != expected[1]["reference"], "Supply two distinct guest receipts.")
    owner = Path(os.environ.get("CATAMARAN_OWNER_BOOKMARK", PRIVATE_DIR / "open-owner-test.html"))
    guest = Path(os.environ.get("CATAMARAN_GUEST_BOOKMARK", PRIVATE_DIR / "open-framer-test.html"))
    with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ.get("CATAMARAN_BROWSER_PATH"),
                                                     timeout=30000) as browser:
        owner_page = browser.new_context(viewport={"width": 1280, "height": 900}).new_page()
        actions = [lambda: open_bookmark(owner_page, owner), owner_page.locator("#refresh").click,
                   lambda: owner_page.reload(wait_until="commit")]
        for action in actions:
            reply = wait_response(owner_page, api, "owner_read", action)
            reconcile(owner_page, reply, expected)
        guest_source = independent_guest(browser.new_context(), api, guest)
    return {"checkedAt": datetime.now(timezone.utc).isoformat(), "ownerBookmark": True, "refresh": True,
            "pageReload": True, "guestAdmission": guest_source, "independentGuestOwnerReadStatus": 403,
            "bookings": [{k: e[k] for k in ("reference", "vessel", "guests", "totalCents", "currency",
                                            "state", "paymentState", "allocation")} for e in expected]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Reconcile two synthetic test charters with the private owner ledger.")
    parser.add_argument("sea_glass", help="Sea Glass guest report file or exact booking reference")
    parser.add_argument("blue_horizon", help="Blue Horizon guest report file or exact booking reference")
    parser.add_argument("--sea-cents", type=int, default=84000)
    parser.add_argument("--blue-cents", type=int, default=126000)
    try:
        output = json.dumps(run(parser.parse_args()), indent=2)
        if os.environ.get("CATAMARAN_OWNER_REPORT"):
            target = Path(os.environ["CATAMARAN_OWNER_REPORT"])
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(output + "\n", encoding="utf-8")
        print(output)
    except Exception as error:
        # Playwright diagnostics include page URLs and inputs. Keep them out of logs.
        if isinstance(error, CheckFailed):
            print(str(error), file=sys.stderr)
        else:
            frame = next((f for f in reversed(traceback.extract_tb(error.__traceback__)) if f.filename == __file__), None)
            print(f"Owner check failed with {type(error).__name__} in {frame.name if frame else 'test setup'}.", file=sys.stderr)
        sys.exit(1)
