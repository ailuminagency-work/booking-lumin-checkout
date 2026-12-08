/* Internal controlled staging fixture only; no owner writer or merchant-origin grant. */
(() => {
  'use strict';
  const status = document.getElementById('fixture-status');
  const netlifyInstallation = '0fe09ceb-7660-444d-bb6a-161eb4baa665';
  const fixtures = new Map([
    ['https://booking-lumin-portal-staging.netlify.app', {
      scriptOrigin: 'https://booking-lumin-checkout-staging.netlify.app',
      installation: netlifyInstallation,
    }],
    ['https://deploy-preview-97--booking-lumin-portal-staging.netlify.app', {
      scriptOrigin: 'https://deploy-preview-97--booking-lumin-checkout-staging.netlify.app',
      installation: netlifyInstallation,
    }],
    ['https://booking-lumin-portal-staging-staging.up.railway.app', {
      scriptOrigin: 'https://booking-lumin-checkout-staging-staging.up.railway.app',
      installation: '8803bb5f-c083-4968-9bd2-bdb3ce52286b',
      manual: true,
    }],
  ]);
  const fixture = fixtures.get(location.origin);
  if (!fixture || location.search || location.hash) {
    if (status) status.textContent = 'Fixture unavailable: only the exact approved Portal staging origins without query or fragment overrides are permitted.';
    return;
  }
  const inline = document.getElementById('inline-install');
  const launcher = document.getElementById('launcher-install');
  if (!status || !inline || !launcher || inline.hasAttribute('data-fixture-started') || launcher.hasAttribute('data-fixture-started')) return;

  function load() {
    if (inline.hasAttribute('data-fixture-started') || launcher.hasAttribute('data-fixture-started')) return;
    inline.setAttribute('data-fixture-started', 'true');
    launcher.setAttribute('data-fixture-started', 'true');
    status.textContent = 'Loading controlled staging controllers. Browser and iframe loading remain unverified.';
    let loaded = 0;
    let failed = false;
    for (const [host, mode] of [[inline, 'inline'], [launcher, 'launcher']]) {
      const script = document.createElement('script');
      script.src = fixture.scriptOrigin + '/booking-lumin-staging.js';
      script.setAttribute('data-installation', fixture.installation);
      script.setAttribute('data-mode', mode);
      script.referrerPolicy = 'no-referrer';
      let loadSeen = false;
      script.addEventListener('load', () => {
        if (loadSeen) return;
        loadSeen = true;
        loaded++;
        if (!failed && loaded === 2) status.textContent = 'Controllers loaded. Explicit browser, keyboard and iframe checks are still required; booking and payment remain untested.';
      });
      script.addEventListener('error', () => {
        failed = true;
        status.textContent = 'A staging controller could not load. Installation and browser loading remain unverified.';
      });
      host.append(script);
    }
  }

  if (fixture.manual) {
    const start = document.getElementById('load-railway-fixture');
    if (!start || !start.hidden) return;
    status.textContent = 'Start the Railway check to load the fixed staging form.';
    start.addEventListener('click', () => {
      start.disabled = true;
      load();
    }, { once: true });
    start.hidden = false;
  } else {
    load();
  }
})();
