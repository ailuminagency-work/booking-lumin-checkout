"""Check the guest design without holding a sailing or submitting a booking.

Run python examples/aruba-catamaran/test-guest-design.py with CATAMARAN_TEST_API
set. By default use the private Framer launcher from test-owner.py, overridable
with CATAMARAN_GUEST_BOOKMARK. Use --renderer to visit CATAMARAN_TEST_URL and
enter the guest code from CATAMARAN_TEST_ENTRY_FILE. CATAMARAN_BROWSER_PATH
can select installed Chromium. Each run prints a JSON report without URLs.
"""

import argparse
import json
import os
import re
import sys
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


PRIVATE_DIR = Path.home() / ".booking-lumin-local" / "aruba-life-pilot"
FRAME = 'iframe[title="Private catamaran test booking"]'
WIDTHS = (320, 375, 390, 430, 768, 1200)
ARUBA = timezone(timedelta(hours=-4))


class CheckFailed(Exception):
    """Diagnostics containing only static labels and numeric sizes."""


def check(condition, message):
    if not condition:
        raise CheckFailed(message)


def endpoint(name):
    value = os.environ.get(name, "").strip()
    parsed = urlsplit(value)
    local = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    check(parsed.hostname and not parsed.username and not parsed.password and not parsed.fragment
          and (parsed.scheme == "https" or (local and parsed.scheme == "http")),
          f"Set {name} to the intended HTTPS endpoint or a local test server.")
    return value


def admit(page, api, renderer):
    ui = page if renderer else page.frame_locator(FRAME)
    with page.expect_response(lambda r: r.url == api and r.request.method == "POST"
                              and r.request.post_data_json.get("operation") == "catalog", timeout=40000) as pending:
        if renderer:
            page.goto(endpoint("CATAMARAN_TEST_URL"), wait_until="domcontentloaded")
            configured = ui.locator('meta[name="booking-api"]').evaluate(
                "m => new URL(m.content || '/api', m.ownerDocument.baseURI).href")
            check(configured == api, "The renderer points to a different booking API.")
            path = Path(os.environ.get("CATAMARAN_TEST_ENTRY_FILE", PRIVATE_DIR / "entry"))
            entry = path.read_text(encoding="utf-8-sig").strip()
            check(entry, "The private guest entry file is empty.")
            ui.locator("#entry").fill(entry)
            ui.locator("#enter").click()
        else:
            path = Path(os.environ.get("CATAMARAN_GUEST_BOOKMARK", PRIVATE_DIR / "open-framer-test.html"))
            check(path.is_file(), "The private guest launcher is missing.")
            page.goto(path.resolve().as_uri(), wait_until="commit")
    response = pending.value
    check(response.ok, f"Catalog returned HTTP {response.status}.")
    expect(ui.locator("#search")).to_be_visible(timeout=30000)
    return ui, response.json()["data"]["departures"]


def select_test_day(ui, departures):
    days = defaultdict(dict)
    for slot in departures:
        if slot["available"] and slot["capacity"] >= 4:
            instant = datetime.fromisoformat(slot["start"].replace("Z", "+00:00"))
            days[instant.astimezone(ARUBA).date().isoformat()][slot["vessel"]] = slot
    for day, vessels in sorted(days.items()):
        if {"Sea Glass", "Blue Horizon"}.issubset(vessels):
            ui.locator("#guests").select_option("4")
            ui.locator("#day").select_option(day)
            return {str(v["id"]): v for v in vessels.values()}
    raise CheckFailed("The catalog has no day with available four-guest sailings on both vessels.")


def check_fit(ui, page, renderer, width):
    html = ui.locator("html")
    for surface in ([html] if renderer else [page.locator("html"), html]):
        try:
            expect(surface).to_have_js_property("clientWidth", width)
        except AssertionError:
            actual = surface.evaluate("el => el.clientWidth")
            raise CheckFailed(f"Expected a {width}px layout, measured {actual}px.") from None
        check(surface.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "Page overflows horizontally.")
    if not renderer:
        frame = page.locator(FRAME)
        expect(frame).to_be_visible()
        check(frame.evaluate("""el => {
            const rect = el.getBoundingClientRect();
            return rect.left >= -1 && rect.right <= document.documentElement.clientWidth + 1;
        }"""), "The host clips the guest frame horizontally.")
    for selector in ("#open-gallery", "#hero-jump", "#view-sailings", "#day", "#guests",
                     ".slot", "#summary-price", "#reserve"):
        boxes = ui.locator(selector).evaluate_all("""items => items.map(e => {
            const r = e.getBoundingClientRect(), width = e.ownerDocument.documentElement.clientWidth;
            return r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= width + 1;
        })""")
        check(boxes and all(boxes), f"{selector} does not fit horizontally.")


def loaded_photo(photo):
    expect(photo).to_be_visible()
    photo.scroll_into_view_if_needed()
    expect(photo).to_be_in_viewport()
    check(photo.evaluate("""async img => {
        try { await img.decode() } catch { return false }
        const box = img.getBoundingClientRect();
        return img.complete && img.naturalWidth >= 64 && img.naturalHeight >= 48
            && box.width >= 40 && box.height >= 32;
    }"""), "A visible photo is broken or too small to view.")
    return photo.evaluate("img => img.currentSrc")


def price_in_cents(text):
    match = re.search(r"(?:USD\s*\$?|\$)\s*([0-9][0-9,]*(?:\.\d{2})?)(?![\d.])", text)
    check(match, "A charter price has no recognizable USD amount.")
    return int(Decimal(match[1].replace(",", "")) * 100)


def check_quote(ui, selected, slots):
    expect(selected).to_be_checked()
    slot = slots[selected.input_value()]
    card = selected.locator("xpath=ancestor::label[1]")
    expect(card.locator("strong")).to_have_text(slot["vessel"])
    expect(ui.locator("#summary-vessel")).to_contain_text(slot["vessel"])
    expect(ui.locator("#hero-sailing")).to_be_visible()
    expect(ui.locator("#hero-sailing")).to_contain_text(slot["vessel"])
    expect(ui.locator("#hero-photo")).to_have_attribute("src", card.locator("img").get_attribute("src"))
    check(slot["currency"] == "USD", "Unexpected catalog currency.")
    for label in [card.locator(".price"), ui.locator("#summary-price")]:
        check(price_in_cents(label.inner_text()) == slot["totalCents"], "Displayed quote differs from catalog.")
    return slot["vessel"]


def keyboard_quotes(ui, slots):
    radios = ui.locator('input[name="departure"]:enabled')
    expect(radios).to_have_count(2)
    first, second = radios.nth(0), radios.nth(1)
    first.focus()
    first.press("Space")
    vessels = {check_quote(ui, first, slots)}
    first.press("ArrowDown")
    expect(second).to_be_focused()
    vessels.add(check_quote(ui, second, slots))
    second.press("ArrowUp")
    expect(first).to_be_focused()
    check_quote(ui, first, slots)
    check(vessels == {"Sea Glass", "Blue Horizon"}, "Keyboard selection did not exercise both vessels.")


def check_cover(ui):
    cover = ui.locator("#island-cover")
    source = loaded_photo(cover)
    check(cover.evaluate("""img => img.naturalWidth >= 600 &&
        img.getBoundingClientRect().width >= document.documentElement.clientWidth * .75"""),
          "The destination cover artwork did not load across the guest page.")
    postcard = ui.locator("#open-gallery #hero-photo")
    check(loaded_photo(postcard) != source, "The sailing postcard duplicates the destination image.")
    return source


def check_shortcuts(ui, page, touch=False):
    active = ui.locator('input[name="departure"]:checked:enabled')
    original = active.input_value()
    for button in ("#hero-jump", "#view-sailings"):
        jump = ui.locator(button)
        if touch:
            jump.tap()
        else:
            jump.focus()
            jump.press("Enter")
        focused = ui.locator('input[name="departure"]:enabled:focus')
        expect(focused).to_have_count(1)
        expect(active).to_have_value(original)
        card = focused.locator("xpath=ancestor::label[1]")
        expect(card).to_be_in_viewport()
        deadline = time.monotonic() + 4
        while True:
            box = card.bounding_box()
            if box and 0 <= box["y"] + box["height"] / 2 < page.viewport_size["height"]:
                break
            check(time.monotonic() < deadline, f"{button} did not bring a sailing into the host viewport.")
            page.evaluate("() => new Promise(requestAnimationFrame)")


def visible_gallery_controls(ui, page):
    # A cross-origin host may deliver its visible region just after showModal().
    # Playwright reports locator boxes relative to the top-level viewport.
    viewport = page.viewport_size
    deadline = time.monotonic() + 4
    while True:
        clipped = []
        for selector in ("#close-gallery", "#photo-prev", "#photo-next"):
            bounds = ui.locator(selector).bounding_box()
            if not (bounds and bounds["x"] >= -1 and bounds["y"] >= -1
                    and bounds["x"] + bounds["width"] <= viewport["width"] + 1
                    and bounds["y"] + bounds["height"] <= viewport["height"] + 1):
                clipped.append(selector)
        if not clipped:
            return
        if time.monotonic() >= deadline:
            raise CheckFailed(", ".join(clipped) + " opens outside the visible host viewport.")
        page.evaluate("() => new Promise(requestAnimationFrame)")


def check_gallery(ui, page, touch=False, scroll_host=False):
    opener, dialog = ui.locator("#open-gallery"), ui.locator("dialog#gallery")
    if touch:
        opener.tap()
    else:
        opener.focus()
        opener.press("Enter")
    expect(dialog).to_be_visible()
    image = dialog.locator("img:visible")
    expect(image).to_be_in_viewport()
    visible_gallery_controls(ui, page)
    if scroll_host:
        page.evaluate("""() => {
            const max = document.documentElement.scrollHeight - innerHeight;
            if (max > 0) window.scrollTo(0, scrollY < max / 2 ? max : 0);
        }""")
        visible_gallery_controls(ui, page)
    first = loaded_photo(image)
    expect(ui.locator("#close-gallery")).to_be_visible()
    next_photo, previous_photo = ui.locator("#photo-next"), ui.locator("#photo-prev")
    next_photo.tap() if touch else next_photo.click()
    expect(image).not_to_have_js_property("currentSrc", first)
    second = loaded_photo(image)
    previous_photo.tap() if touch else previous_photo.click()
    expect(image).to_have_js_property("currentSrc", first)
    check(loaded_photo(image) != second, "Previous did not restore the first photo.")
    if touch:
        ui.locator("#close-gallery").tap()
    else:
        page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    expect(opener).to_be_focused()


def check_reduced_motion(ui, page):
    check(ui.locator("html").evaluate("el => matchMedia('(prefers-reduced-motion: reduce)').matches"),
          "Reduced motion is not active in the guest page.")
    snapshot = """img => {
        const values = [];
        for (let node=img; node; node=node.parentElement) {
            const s = getComputedStyle(node);
            values.push([s.transform,s.translate,s.rotate,s.scale,s.perspective,s.offsetDistance]);
        }
        return values;
    }"""
    for photo in [ui.locator("#island-cover"), ui.locator("#hero-photo"), ui.locator(".slot img").first]:
        photo.scroll_into_view_if_needed()
        page.mouse.move(0, 0)
        before = photo.evaluate(snapshot)
        # The hero's photo sits behind overlaid text. Point at its screen
        # coordinates even when a text element receives the pointer event.
        photo.hover(force=True)
        stable = photo.evaluate("""async img => {
            const nodes = [];
            for (let node=img; node; node=node.parentElement) nodes.push(node);
            const moving = /^(transform|translate|scale|rotate|perspective|top|left|bottom|right|offsetDistance)$/;
            const snapshot = () => nodes.map(n => {
                const s = getComputedStyle(n);
                return [s.transform,s.translate,s.rotate,s.scale,s.perspective,s.offsetDistance];
            });
            const first = JSON.stringify(snapshot());
            for (let i=0; i<8; i++) {
                await new Promise(requestAnimationFrame);
                if (JSON.stringify(snapshot()) !== first) return false;
                if (nodes.some(n => n.getAnimations().some(a => a.playState === 'running'
                    && a.effect.getKeyframes().some(f => Object.keys(f).some(k => moving.test(k)))))) return false;
            }
            return true;
        }""")
        check(stable and before == photo.evaluate(snapshot), "A hero or card photo moves with reduced motion enabled.")


def check_typefaces(ui):
    letterforms = ui.locator("#hero-title").evaluate("""async heading => {
        const fonts = heading.ownerDocument.fonts;
        await fonts.ready;
        const displayFace = 'Aruba Display';
        const headline = getComputedStyle(heading).fontFamily;
        const controls = ['#hero-jump', '#view-sailings', '#search h2', '.brand', '#reserve']
            .map(selector => document.querySelector(selector)).filter(Boolean);
        return {serif: headline.split(',').some(f => f.trim().toLowerCase() === 'serif'),
            display: controls.some(el => getComputedStyle(el).fontFamily.includes(displayFace))
                && Array.from(fonts).some(face => face.family.includes(displayFace) && face.status === 'loaded')};
    }""")
    check(letterforms["serif"] and letterforms["display"],
          "The destination heading or the booking interface typeface did not render as intended.")


def run(renderer):
    api = endpoint("CATAMARAN_TEST_API")
    blocked = []
    def restrict_api(route):
        request = route.request
        if request.method in {"GET", "HEAD", "OPTIONS"}:
            route.continue_()
            return
        try:
            body = request.post_data_json if request.method == "POST" else None
        except Exception:
            body = None
        if isinstance(body, dict) and body.get("operation") in {"session", "catalog", "service_catalog"}:
            route.continue_()
            return
        blocked.append(True)
        route.abort()
    with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ.get("CATAMARAN_BROWSER_PATH")) as browser:
        context = browser.new_context(viewport={"width": WIDTHS[0], "height": 844}, service_workers="block")
        context.route(api, restrict_api)
        page = context.new_page()
        ui, departures = admit(page, api, renderer)
        slots = select_test_day(ui, departures)
        check_typefaces(ui)
        for width in WIDTHS:
            try:
                page.set_viewport_size({"width": width, "height": 844 if width < 768 else 900})
                page.emulate_media(reduced_motion="no-preference")
                check_fit(ui, page, renderer, width)
                destination = check_cover(ui)
                cards = ui.locator(".slot img")
                expect(cards).to_have_count(2)
                for image in cards.all():
                    loaded_photo(image)
                keyboard_quotes(ui, slots)
                expect(ui.locator("#island-cover")).to_have_js_property("currentSrc", destination)
                check_shortcuts(ui, page)
                check_gallery(ui, page)
                page.emulate_media(reduced_motion="reduce")
                check_reduced_motion(ui, page)
            except Exception as exc:
                raise CheckFailed(f"{width}px: {safe_error(exc)}") from None
        context.close()
        touch_width = 390
        with browser.new_context(viewport={"width": touch_width, "height": 844}, is_mobile=True, has_touch=True,
                                 device_scale_factor=3, reduced_motion="reduce", service_workers="block") as touch_context:
            touch_context.route(api, restrict_api)
            # Observe short entrance and gallery effects from the first paint.
            # Sampling after the catalog or a new image loads can miss them.
            touch_context.add_init_script("""{
                window.__guestDesignMotionSeen = false;
                function sample() {
                    const app = document.getElementById('app');
                    if (app && app.getAnimations({subtree:true}).some(a => a.playState === 'running'
                            && a.effect.getComputedTiming().activeDuration > 1)) {
                        window.__guestDesignMotionSeen = true;
                    } else requestAnimationFrame(sample);
                }
                requestAnimationFrame(sample);
            }""")
            touch_page = touch_context.new_page()
            touch_ui, departures = admit(touch_page, api, renderer)
            slots = select_test_day(touch_ui, departures)
            check_fit(touch_ui, touch_page, renderer, touch_width)
            check(touch_page.evaluate("navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches"),
                  "Touch emulation is missing.")
            second = touch_ui.locator('input[name="departure"]:enabled').nth(1)
            second.locator("xpath=ancestor::label[1]").tap()
            check_quote(touch_ui, second, slots)
            check_shortcuts(touch_ui, touch_page, touch=True)
            check_gallery(touch_ui, touch_page, touch=True, scroll_host=not renderer)
            check(touch_ui.locator("html").evaluate("() => window.__guestDesignMotionSeen === false"),
                  "An animation ran on the reduced-motion guest page.")
        check(not blocked, "The guest interface attempted an unexpected booking API operation.")
    return {"surface": "renderer" if renderer else "Framer iframe", "viewportWidths": list(WIDTHS),
            "loadedPhotos": ["destination cover", "selected sailing postcard", "both vessels"],
            "keyboardQuotes": ["Sea Glass", "Blue Horizon"],
            "bookingShortcuts": ["destination hero", "booking filters"],
            "gallery": ["open", "next", "previous", "Escape", "focus restored"], "reducedMotion": True,
            "touchViewportWidth": touch_width,
            "touchActions": ["select sailing", "both booking shortcuts", "open postcard", "next", "previous", "close"]}


def safe_error(error):
    if isinstance(error, CheckFailed):
        return str(error)
    # Library exceptions can include invitation fragments and complete URLs.
    import traceback
    line = next((f for f in reversed(traceback.extract_tb(error.__traceback__)) if f.filename == __file__), None)
    return f"{type(error).__name__} in {line.name}, line {line.lineno}." if line else type(error).__name__


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Read-only guest design acceptance for the private charter pilot.")
    parser.add_argument("--renderer", action="store_true", help="Use CATAMARAN_TEST_URL directly.")
    try:
        print(json.dumps(run(parser.parse_args().renderer), indent=2))
    except Exception as exc:
        print(f"Guest design check failed. {safe_error(exc)}", file=sys.stderr)
        sys.exit(1)
