"""Run against the private Aruba Life pilot. A successful run books one synthetic charter.

Set CATAMARAN_TEST_API, CATAMARAN_TEST_URL and CATAMARAN_TEST_ENTRY_FILE. Set
CATAMARAN_HOST_PAGE to exercise the embedded form instead of the renderer alone.
CATAMARAN_TEST_VESSEL chooses "Sea Glass" (default) or "Blue Horizon" for the
booking. CATAMARAN_TEST_WIDTH sets both guest viewport widths in CSS pixels,
for example 390. Without an override, the two guests use widths of 1280 and 390.
Optional CATAMARAN_TEST_REPORT writes a JSON receipt, and CATAMARAN_BROWSER_PATH
selects an installed Chromium executable. Requires Python 3.9+ and Playwright.
"""

import asyncio
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect


ARUBA = timezone(timedelta(hours=-4))
VESSELS = {"Sea Glass": (42, 84000), "Blue Horizon": (60, 126000)}
PARTY = 4
TEST_GUEST = {"name": "Alex Morgan", "email": "alex.morgan@example.test"}


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def required(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"Set {name} before starting the booking check.")
    return value


def test_url(value):
    url = urlsplit(value)
    local = url.hostname in {"localhost", "127.0.0.1", "::1"}
    require(url.scheme == "https" or (local and url.scheme == "http"), "Use HTTPS or a loopback test URL.")
    require(url.hostname and not url.username and not url.password and not url.fragment,
            "Supply a test URL without embedded credentials or a fragment.")
    return value


def sailing_time(departure):
    instant = datetime.fromisoformat(departure["start"].replace("Z", "+00:00"))
    require(instant.tzinfo is not None, "Expected a time zone in the sailing date.")
    return instant.astimezone(ARUBA)


def choose_departures(catalog):
    departures = sorted(catalog["departures"], key=sailing_time)
    now = datetime.now(ARUBA)
    result = {}
    for vessel, (capacity, cents) in VESSELS.items():
        matches = [d for d in departures if d["vessel"] == vessel and d["available"] is True
                   and sailing_time(d) > now + timedelta(minutes=10)]
        require(matches, f"No available future test sailing for {vessel}.")
        slot = matches[0]
        require((slot["capacity"], slot["totalCents"], slot["currency"]) == (capacity, cents, "USD"),
                f"Unexpected test capacity or charter rate for {vessel}.")
        result[vessel] = slot
    return result


def matches_response(response, api, operation):
    request = response.request
    if request.url != api or request.method != "POST":
        return False
    body = request.post_data_json
    return isinstance(body, dict) and body.get("operation") == operation


async def on_action(page, api, operation, action):
    async with page.expect_response(lambda response: matches_response(response, api, operation)) as pending:
        await action()
    return await pending.value


async def success(response, operation):
    require(response.ok, f"{operation} returned HTTP {response.status}.")
    result = await response.json()
    require(isinstance(result.get("data"), dict), f"{operation} returned an incomplete response.")
    return result["data"]


async def rejected(response, status, code):
    require(response.status == status and (await response.json()).get("error") == code,
            f"Expected {code} (HTTP {status}), got HTTP {response.status}.")


async def rpc(client, api, token, operation, payload):
    return await client.post(api, data={"operation": operation, "payload": payload},
                             headers={"Authorization": "Bearer " + token}, max_redirects=0)


async def open_guest(context, url, framed, api, entry):
    page = await context.new_page()
    page.set_default_timeout(30000)
    ui = page.frame_locator('iframe[title="Private catamaran test booking"]') if framed else page
    await page.goto(url, wait_until="domcontentloaded")
    meta = ui.locator('meta[name="booking-api"]')
    await meta.wait_for(state="attached")
    configured = await meta.evaluate("m => new URL(m.content || '/api', m.ownerDocument.baseURI).href")
    require(configured == api, "The visible booking form points to a different API.")
    await ui.locator("#entry").fill(entry)
    response = await on_action(page, api, "session", ui.locator("#enter").click)
    token = (await success(response, "Guest admission"))["token"]
    require(isinstance(token, str) and token, "The guest admission returned an empty session.")
    await expect(ui.locator("#search")).to_be_visible(timeout=30000)
    return page, ui, token


async def inspect_quote(ui, slot):
    await ui.locator("#day").select_option(sailing_time(slot).date().isoformat())
    await ui.locator("#guests").select_option(str(PARTY))
    radio = ui.locator(f'input[name="departure"][value={json.dumps(str(slot["id"]))}]')
    await radio.check()
    label = radio.locator("..")
    await expect(label.locator("strong")).to_have_text(slot["vessel"])
    await expect(label.locator(".price")).to_contain_text(usd(slot))
    await expect(label.locator(".price small")).to_have_text(f'Up to {slot["capacity"]} guests')


def usd(slot):
    return f'USD {slot["totalCents"] / 100:,.2f}'


def receipt_matches(receipt, slot, reference, state):
    expected = {"reference": reference, "state": state, "departureId": slot["id"],
                "vessel": slot["vessel"], "start": slot["start"], "end": slot["end"],
                "guests": PARTY, "currency": slot["currency"], "totalCents": slot["totalCents"],
                "paymentState": "succeeded" if state == "confirmed" else "unpaid",
                "guest": TEST_GUEST if state == "confirmed" else None}
    for key, value in expected.items():
        require(receipt.get(key) == value, f"The {state} receipt has an unexpected {key}.")


async def check_receipt_widths(page, ui):
    original = page.viewport_size
    for width in (320, 353, 360, 375, 390):
        await page.set_viewport_size({"width": width, "height": 650})
        html = ui.locator("html")
        await expect(html).to_have_js_property("clientWidth", width)
        await expect(ui.locator("#go-sailings")).to_have_text("Your booking")
        require(await html.evaluate("""async el => {
            await el.ownerDocument.fonts.ready;
            const frameWidth = el.clientWidth;
            return el.scrollWidth <= frameWidth + 1 && [...el.querySelectorAll('.mast .brand, .mast button, .mast .tag')].every(node => {
                const rect = node.getBoundingClientRect();
                return rect.left >= 0 && rect.right <= frameWidth + 1;
            });
        }"""), f"The booking receipt header overflows at {width}px.")
    await page.set_viewport_size(original)


async def visible_receipt(ui, slot, ref, confirmed):
    await expect(ui.locator("#booking-state")).to_have_text("Test booking confirmed" if confirmed else "Sailing held")
    await expect(ui.locator("#reference")).to_have_text(ref)
    await expect(ui.locator("#vessel")).to_have_text(slot["vessel"])
    await expect(ui.locator("#party")).to_have_text(str(PARTY))
    await expect(ui.locator("#amount")).to_have_text(usd(slot))
    await expect(ui.locator("#payment")).to_have_text("Simulated payment succeeded" if confirmed else "Unpaid")
    if confirmed:
        await expect(ui.locator("#contact")).to_contain_text(TEST_GUEST["email"])


async def run():
    vessel = os.environ.get("CATAMARAN_TEST_VESSEL", "Sea Glass").strip()
    require(vessel in VESSELS, "CATAMARAN_TEST_VESSEL must be Sea Glass or Blue Horizon.")
    widths = (1280, 390)
    if "CATAMARAN_TEST_WIDTH" in os.environ:
        width = os.environ["CATAMARAN_TEST_WIDTH"].strip()
        require(width.isascii() and width.isdecimal() and int(width) > 0,
                "CATAMARAN_TEST_WIDTH must be a positive number of CSS pixels.")
        widths = (int(width), int(width))
    api = test_url(required("CATAMARAN_TEST_API"))
    host = os.environ.get("CATAMARAN_HOST_PAGE")
    url = test_url(host or required("CATAMARAN_TEST_URL"))
    entry = Path(required("CATAMARAN_TEST_ENTRY_FILE")).read_text(encoding="utf-8-sig").strip()
    require(entry, "The private entry file is empty.")
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("CATAMARAN_BROWSER_PATH"),
                                                   timeout=30000)
        try:
            contexts = [await browser.new_context(viewport={"width": width, "height": 900},
                                                  is_mobile=width <= 430, has_touch=width <= 430)
                        for width in widths]
            guests = await asyncio.gather(*(open_guest(c, url, bool(host), api, entry) for c in contexts))
            require(guests[0][2] != guests[1][2], "Expected two independent guest sessions.")
            client = contexts[0].request
            token = guests[0][2]
            catalog = await success(await rpc(client, api, token, "catalog", {}), "Catalog")
            slots = choose_departures(catalog)
            slot = slots[vessel]
            for name, other in slots.items():
                if name != vessel:
                    await inspect_quote(guests[0][1], other)
            await asyncio.gather(*(inspect_quote(ui, slot) for _, ui, _ in guests))
            overflow = {"departureId": slot["id"], "guests": slot["capacity"] + 1, "attempt": str(uuid.uuid4())}
            await rejected(await rpc(client, api, token, "hold", overflow), 422, "INVALID_INPUT")

            holds = await asyncio.gather(*(on_action(page, api, "hold", ui.locator("#reserve").click)
                                           for page, ui, _ in guests))
            require(sum(reply.ok for reply in holds) == 1, "Expected exactly one successful private-charter hold.")
            winner = 0 if holds[0].ok else 1
            await rejected(holds[1 - winner], 409, "UNAVAILABLE")
            await expect(guests[1 - winner][1].locator("#status")).to_contain_text("no longer available", timeout=30000)
            page, ui, token = guests[winner]
            receipt = await success(holds[winner], "Hold")
            reference = receipt["reference"]
            require(isinstance(reference, str) and reference, "Missing held booking reference.")
            receipt_matches(receipt, slot, reference, "held")
            await visible_receipt(ui, slot, reference, False)
            await check_receipt_widths(page, ui)

            profile = ui.locator("#profile option").filter(has_text=TEST_GUEST["email"])
            await expect(profile).to_have_count(1)
            await ui.locator("#profile").select_option(value=await profile.get_attribute("value"))
            reply = await on_action(page, api, "confirm", ui.locator("#confirm").click)
            receipt_matches(await success(reply, "Confirmation"), slot, reference, "confirmed")
            await visible_receipt(ui, slot, reference, True)
            duplicate = await rpc(contexts[winner].request, api, token, "confirm", {"reference": reference, **TEST_GUEST})
            receipt_matches(await success(duplicate, "Repeated confirmation"), slot, reference, "confirmed")
            read = await on_action(page, api, "read", lambda: page.reload(wait_until="domcontentloaded"))
            receipt_matches(await success(read, "Guest read after reload"), slot, reference, "confirmed")
            await visible_receipt(ui, slot, reference, True)
            await check_receipt_widths(page, ui)
            final = await success(await rpc(client, api, token, "catalog", {}), "Updated catalog")
            require(any(d["id"] == slot["id"] and d["available"] is False for d in final["departures"]),
                    "The confirmed sailing should be unavailable.")
        finally:
            await browser.close()
    return {"checkedAt": datetime.now(timezone.utc).isoformat(), "surface": "host iframe" if host else "renderer",
            "viewportWidths": list(widths), "confirmedViewportWidth": widths[winner],
            "reference": reference, "departureId": slot["id"], "vessel": slot["vessel"], "start": slot["start"],
            "end": slot["end"], "guests": PARTY, "currency": slot["currency"], "totalCents": slot["totalCents"],
            "syntheticGuest": TEST_GUEST, "checkedQuotes": {k: d["totalCents"] for k, d in slots.items()},
            "holdStates": ["held", "UNAVAILABLE"], "overflow": "INVALID_INPUT",
            "confirmState": "confirmed", "paymentState": "succeeded",
            "repeatConfirmSameReference": True, "guestReadAfterReload": True, "availableAfterConfirm": False}


if __name__ == "__main__":
    try:
        report = asyncio.run(run())
        result = json.dumps(report, indent=2)
        if os.environ.get("CATAMARAN_TEST_REPORT"):
            target = Path(os.environ["CATAMARAN_TEST_REPORT"])
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(result + "\n", encoding="utf-8")
        print(result)
    except Exception as error:
        # Browser diagnostics can include typed invitation values. Report only known-safe messages.
        if isinstance(error, (AssertionError, ValueError)) and len(str(error).splitlines()) == 1:
            print(f"Booking check failed: {error}", file=sys.stderr)
        else:
            import traceback
            line = next((frame for frame in reversed(traceback.extract_tb(error.__traceback__))
                         if frame.filename == __file__), None)
            where = f" at {line.name} (line {line.lineno})" if line else ""
            print(f"Booking check failed with {type(error).__name__}{where}.", file=sys.stderr)
        sys.exit(1)
