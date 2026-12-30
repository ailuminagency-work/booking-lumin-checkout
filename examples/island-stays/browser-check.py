"""Exercise the guest journey and the separate desktop owner session on the test server."""
import json
import os
import sys
from datetime import date, timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

port = int(os.environ.get('ISLAND_TEST_PORT', 4198))
base = f'http://127.0.0.1:{port}'
output = Path(sys.argv[1])
output.mkdir(exist_ok=True, parents=True)
evidence = {'scope': 'Local Chromium, dedicated PostgreSQL test database, simulated payments', 'trips': [], 'widths': []}

def find_dates(page, size):
    today = date.fromisoformat(page.request.get(base + '/api/catalog').json()['today'])
    for offset in range(60, 700, 8):
        first = today + timedelta(days=offset)
        legs = [dict(home=home,arrival=(first+timedelta(days=i*2)).isoformat(),departure=(first+timedelta(days=i*2+2)).isoformat()) for i,home in enumerate(['aruba','curacao','bonaire'][:size])]
        reply = page.request.post(base+'/api/quote',data={'guests':2,'legs':legs},headers={'Origin':base})
        assert reply.ok, reply.text()
        if all(l['available'] for l in reply.json()['legs']):
            return legs
    raise AssertionError('No open test interval')

with sync_playwright() as pw, pw.chromium.launch(headless=True,timeout=22000) as browser:
    context=browser.new_context(viewport={'width':1440,'height':960},reduced_motion='reduce')
    page=context.new_page()
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.set_default_timeout(8000)
    page.goto(base)
    expect(page.get_by_role('heading',name='Plan your trip')).to_be_visible()
    for width in [320,375,390,430,768,1440]:
        page.set_viewport_size({'width':width,'height':940})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
        assert page.locator('.home img').evaluate_all('(imgs)=>imgs.every(i=>i.complete && i.naturalWidth>0)')
        evidence['widths'].append(width)
    page.screenshot(path=str(output/'island-stays-desktop.png'),full_page=True)
    for size, amount in [(1,48000),(2,84000),(3,123000)]:
        page.goto(base+'/#plan')
        page.set_viewport_size({'width':390 if size==2 else 1280,'height':900})
        expect(page.get_by_role('heading',name='Plan your trip')).to_be_visible()
        page.get_by_role('button',name=['One island','Two islands','Three islands'][size-1],exact=True).click()
        legs=find_dates(page,size)
        for i,leg in enumerate(legs):
            for key in ('arrival','departure'):
                field=page.locator('[data-field="'+key+'"]').nth(i)
                field.fill(leg[key])
                field.press('Tab')
        page.get_by_role('button',name='Check dates & price').click()
        expect(page.locator('#review .total')).to_have_text('${:,.2f}'.format(amount/100))
        page.get_by_role('button',name='Hold itinerary for 10 minutes').click()
        expect(page.get_by_role('heading',name='Your stays are held.')).to_be_visible()
        original=page.url
        page.reload()
        expect(page.get_by_role('heading',name='Your stays are held.')).to_be_visible()
        page.get_by_label('Guest name').fill('Browser Traveller')
        page.get_by_label('Guest email').fill('browser-traveller@example.test')
        if size==2:
            def lose_confirmation_response(request):
                reply=request.fetch()
                assert reply.ok
                request.abort('failed')
            page.route('**/confirm',lose_confirmation_response,times=1)
        page.get_by_role('button',name='Confirm test booking').focus()
        page.keyboard.press('Enter')
        if size==2:
            expect(page.get_by_role('alert')).to_contain_text('Connection interrupted.')
            page.get_by_role('link',name='Open trip ledger').click()
            page.locator('a.record').first.click()
        expect(page.get_by_role('heading',name='Your trip is confirmed.')).to_be_visible()
        ref=page.locator('.receipt > .kicker').inner_text().split(' · ')[0]
        assert page.url==original
        page.reload()
        expect(page.get_by_role('heading',name='Your trip is confirmed.')).to_be_visible()
        expect(page.locator('.receipt .total')).to_have_text('${:,.2f}'.format(amount/100))
        if size==2:
            page.screenshot(path=str(output/'two-island-confirmation-phone.png'),full_page=True)
        page.get_by_role('link',name='Open trip ledger').click()
        page.get_by_role('link').filter(has_text=ref).click()
        expect(page.get_by_role('heading',name='Your trip is confirmed.')).to_be_visible()
        saved=page.request.get(base+'/api/trips').json()
        record=next(t for t in saved if t['reference']==ref)
        assert [dict(home=l['home'],arrival=l['arrival'],departure=l['departure']) for l in record['legs']]==legs
        assert record['total']==amount and all(l['payment']=='succeeded' and l['allocation']=='consumed' for l in record['legs'])
        evidence['trips'].append({'islands':size,'reference':ref,'totalUsdCents':amount,'legs':legs,'confirmedAfterReload':True})
    assert page.request.get(base+'/api/owner/trips').status==403
    owner_context=browser.new_context(viewport={'width':390,'height':844})
    owner=owner_context.new_page()
    owner.goto((Path.home()/'.booking-lumin-local/island-stays-v1'/f'owner-{port}.html').as_uri())
    expect(owner.get_by_role('heading',name='Rental bookings.')).to_be_visible()
    for t in evidence['trips']:
        record=owner.locator('details').filter(has_text=t['reference'])
        record.locator('summary').click()
        expect(record).to_contain_text('Browser Traveller')
        expect(record).to_contain_text('${:,.2f}'.format(t['totalUsdCents']/100))
        for l in t['legs']:
            expect(record).to_contain_text(l['home'].capitalize() if l['home']!='curacao' else 'Curaçao')
    owner.reload()
    expect(owner.locator('details').filter(has_text=evidence['trips'][-1]['reference'])).to_be_visible()
    expect(owner.locator('dl.metrics')).to_be_visible()
    assert owner.evaluate('document.documentElement.scrollWidth <= innerWidth')
    owner.screenshot(path=str(output/'rental-owner-phone.png'),full_page=True)
    owner.set_viewport_size({'width':1440,'height':900})
    owner.screenshot(path=str(output/'rental-owner-desktop.png'),full_page=True)
    assert not errors,errors
    evidence['ownerReadback']='Three itineraries in separate authorized browser context after reload'
    evidence['guestOwnerAccess']='Rejected'
    evidence['lostConfirmationResponse']='Recovered the same two-island confirmation through the trip ledger'
    evidence['pageErrors']=errors
    (output/'browser-evidence.json').write_text(json.dumps(evidence,indent=2),encoding='utf-8')
    print('PASS 1/2/3 islands, guest and separate owner readback, refresh, keyboard confirmation, six widths, zero uncaught page errors.')
