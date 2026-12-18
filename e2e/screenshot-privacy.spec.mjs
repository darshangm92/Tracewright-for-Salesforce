// REC-09 / SEC-02 / owner decision 130: what the stored (and exported) screenshot shows. Every synthetic sensitive value is
// drawn on a pure green background, every value that must stay visible on a pure blue one; the test decodes the image that
// IndexedDB holds, which is the same Blob the bug report downloads (sidepanel/lib/shots.js shotBlob), and counts pixels.
// The markup is invented and lives in this test, not in test-pages/.
import http from 'node:http';
import { test, expect, openFixture, openPanel, startRecording, stopRecording, waitForStorage, storage } from './fixtures.mjs';

const GREEN = 'background:rgb(0,255,0);color:rgb(0,255,0)';
const BLUE = 'background:rgb(0,0,255);color:rgb(0,0,255)';
const BOX = 'display:block;width:180px;height:28px;margin:4px 0;border:0';

/** Sensitive by label, ARIA name, API name, multi-select, open lists, a lookup and its results, shadow roots. */
const SENSITIVE = `
  <div class="slds-form-element"><span id="sq-l">Secret Question</span>
    <button role="combobox" aria-labelledby="sq-l" aria-expanded="true" aria-controls="sq-list" style="${BOX};${GREEN}">First pet</button>
    <div id="sq-list" role="listbox" style="display:block;width:180px;${GREEN}"><div role="option" style="height:24px">First pet</div><div role="option" style="height:24px">Street</div></div></div>
  <div class="slds-form-element"><label for="ch">Card Holder</label>
    <input id="ch" role="combobox" aria-expanded="true" aria-controls="ch-list" value="Vandelay" style="${BOX};${GREEN}">
    <div id="ch-list" role="listbox" style="display:block;width:180px;${GREEN}"><div role="option" style="height:24px">Vandelay Industries</div></div></div>
  <div data-target-selection-name="sfdc:RecordField.Account.Bank_Account_Number__c"><label for="rt">Routing</label><input id="rt" value="12345678" style="${BOX};${GREEN}"></div>
  <div data-target-selection-name="sfdc:RecordField.Account.Card_Type__c"><span id="ct-l">Kinds</span><button role="combobox" aria-labelledby="ct-l" style="${BOX};${GREEN}">Gold</button></div>
  <select multiple aria-label="Card types" style="width:180px;height:60px;${GREEN}"><option>Visa</option><option>Amex</option></select>
  <div data-target-selection-name="sfdc:RecordField.Contact.SSN_Options__c"><div role="group" aria-label="Options">
    <div role="listbox" aria-multiselectable="true" aria-label="Chosen" style="display:block;width:180px;${GREEN}"><div role="option" style="height:24px">Option A</div></div></div></div>
  <div data-target-selection-name="sfdc:RecordField.Contact.Secret_Notes__c"><div contenteditable="true" aria-label="Notes" style="${BOX};${GREEN}">rich text</div></div>
  <x-open-field></x-open-field><x-closed-field></x-closed-field>
  <button id="go" style="display:block;margin-top:8px">Go</button>
  <label for="plain">Description</label><input id="plain" value="visible" style="${BOX};${BLUE}">
  <span id="rg-l">Region</span><button role="combobox" aria-labelledby="rg-l" style="${BOX};${BLUE}">North</button>`;

/** Elements in an open and a closed shadow root. */
function addShadow(green) {
  document.querySelector('x-open-field').attachShadow({ mode: 'open' }).innerHTML = `<label for="p">Password</label><input id="p" value="hunter2" style="display:block;width:180px;height:28px;${green}">`;
  document.querySelector('x-closed-field').attachShadow({ mode: 'closed' }).innerHTML = `<label for="t">API Token</label><input id="t" value="abc" style="display:block;width:180px;height:28px;${green}">`;
}

/** Pixels of the stored image: how many are pure-ish green or blue, and the colour at some CSS points. */
async function pixels(panel, eventId, points = []) {
  return panel.evaluate(async ({ id, points }) => {
    const { shotBlob } = await import('/sidepanel/lib/shots.js');
    const blob = await shotBlob(id);
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    let green = 0;
    let blue = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 1] > 170 && d[i] < 110 && d[i + 2] < 110) green++;
      if (d[i + 2] > 170 && d[i] < 110 && d[i + 1] < 110) blue++;
    }
    const at = points.map((p) => Array.from(ctx.getImageData(Math.round(p.x * p.scale), Math.round(p.y * p.scale), 1, 1).data.slice(0, 3)));
    return { green, blue, at, type: blob.type, width: bmp.width };
  }, { id: eventId, points });
}

/** Status of the screenshot after one step: 'ok' or the skip reason. */
function shotStatus(panel, eventId) {
  return panel.evaluate((id) => new Promise((resolve) => {
    const req = indexedDB.open('tracewright');
    req.onsuccess = () => { const g = req.result.transaction('shotMeta').objectStore('shotMeta').get(id); g.onsuccess = () => resolve(g.result ? (g.result.status === 'ok' ? 'ok' : g.result.reason) : ''); };
  }), eventId);
}

/** Start recording with screenshots, click Go, wait for that step's screenshot record; returns its event id. */
async function captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page, { maskAll = false } = {}) {
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const tab = panel.getByRole('tabpanel', { name: 'Record' });
  await tab.getByLabel('Screenshots').check();
  if (maskAll) await panel.getByLabel('Mask all typed values').check();
  await expect.poll(async () => (await storage(sw, 'settings')).capture.screenshots).toBe(true);
  await startRecording(panel, sw);
  await waitForStorage(sw, 'recording', (r) => r && r.active && r.snapshots.length >= 1);
  await page.bringToFront();
  await page.locator('#go').click();
  const rec = await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click' && e.target && e.target.accessibleName === 'Go'));
  const id = rec.events.find((e) => e.type === 'click' && e.target && e.target.accessibleName === 'Go').id;
  await expect.poll(() => shotStatus(panel, id), { timeout: 10_000 }).not.toBe('');
  return { panel, id };
}

test.describe('with access to all sites', () => {
  test.use({ allUrls: true });

  test('REC-09 SEC-02 decision 130 picklists, open lists, lookups, API names, multi-selects, rich text and shadow roots are blacked out; the rest is not', async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await openFixture(context, sw, '/errors');
    await page.evaluate((h) => { document.body.innerHTML = h; }, SENSITIVE);
    await page.evaluate(addShadow, GREEN);
    // Decision 130: redaction must not touch the page. Its DOM and the open list are the same after the capture.
    // Tracewright's own elements (the REC badge appears when recording starts) are left out of the comparison.
    const pageDom = () => page.evaluate(() => document.body.innerHTML.replace(/<tracewright-[\w-]+[^>]*><\/tracewright-[\w-]+>/g, ''));
    const domBefore = await pageDom();
    const { panel, id } = await captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page);
    expect(await shotStatus(panel, id)).toBe('ok');
    const px = await pixels(panel, id);
    expect(px.type).toBe('image/jpeg');
    expect(px.green, 'green (sensitive) pixels left in the stored image').toBe(0);
    expect(px.blue, 'blue (ordinary) pixels kept').toBeGreaterThan(2000);
    expect(await pageDom()).toBe(domBefore);
    await expect(page.locator('#sq-list')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Secret Question' })).toHaveAttribute('aria-expanded', 'true');
    await stopRecording(panel, sw);
    expect(consoleErrors).toEqual([]);
  });

  test('REC-09 SEC-02 decisions 125 and 130 "Mask all typed values" blacks out every editable value, picklists and open lists included', async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await openFixture(context, sw, '/errors');
    // Nothing here is sensitive by name: only the option makes it masked.
    await page.evaluate((g) => {
      document.body.innerHTML = `<label for="c">Colour</label><input id="c" value="Magenta" style="display:block;width:180px;height:28px;${g}">
        <span id="r-l">Region</span><button role="combobox" aria-labelledby="r-l" aria-expanded="true" aria-controls="r-list" style="display:block;width:180px;height:28px;${g}">North</button>
        <div id="r-list" role="listbox" style="display:block;width:180px;${g}"><div role="option" style="height:24px">North</div></div>
        <div role="listbox" aria-label="Unowned" style="display:block;width:180px;${g}"><div role="option" style="height:24px">Loose</div></div>
        <textarea aria-label="Comments" style="display:block;width:180px;height:40px;${g}">x</textarea>
        <button id="go">Go</button><p style="width:180px;height:28px;background:rgb(0,0,255)">plain text</p>`;
    }, GREEN);
    const { panel, id } = await captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page, { maskAll: true });
    expect(await shotStatus(panel, id)).toBe('ok');
    const px = await pixels(panel, id);
    expect(px.green).toBe(0);
    expect(px.blue).toBeGreaterThan(2000);
    await stopRecording(panel, sw);
  });

  test('REC-09 decision 130 global masking off: ordinary fields stay visible in the screenshot', async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await openFixture(context, sw, '/errors');
    await page.evaluate((b) => {
      document.body.innerHTML = `<label for="c">Colour</label><input id="c" value="Magenta" style="display:block;width:180px;height:28px;${b}">
        <span id="r-l">Region</span><button role="combobox" aria-labelledby="r-l" aria-expanded="true" aria-controls="r-list" style="display:block;width:180px;height:28px;${b}">North</button>
        <div id="r-list" role="listbox" style="display:block;width:180px;${b}"><div role="option" style="height:24px">North</div></div><button id="go">Go</button>`;
    }, BLUE);
    const { panel, id } = await captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page);
    expect(await shotStatus(panel, id)).toBe('ok');
    expect((await pixels(panel, id)).blue).toBeGreaterThan(8000);
    await stopRecording(panel, sw);
  });

  test('REC-09 decision 130 scrolled page and browser zoom: the black box lands on the field', async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await openFixture(context, sw, '/errors');
    await page.evaluate((g) => {
      document.body.innerHTML = `<div style="height:900px"></div><label for="pw">Password</label><input id="pw" type="text" value="hunter2" style="display:block;width:300px;height:40px;${g}"><button id="go">Go</button><div style="height:1500px"></div>`;
    }, GREEN);
    await page.evaluate(() => window.scrollTo(0, 700));
    await sw.evaluate(async (id) => chrome.tabs.setZoom(id, 1.5), tabId);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeGreaterThan(1.2);
    await page.locator('#go').scrollIntoViewIfNeeded();
    const { panel, id } = await captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page);
    try {
      expect(await shotStatus(panel, id)).toBe('ok');
      const box = await page.locator('#pw').evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, vw: innerWidth }; });
      const first = await pixels(panel, id);
      const scale = first.width / box.vw;
      const px = await pixels(panel, id, [{ x: box.x, y: box.y, scale }]);
      expect(px.green).toBe(0);
      expect(Math.max(...px.at[0]), 'the field\'s centre is black').toBeLessThan(40);
    } finally {
      await sw.evaluate(async (id) => chrome.tabs.setZoom(id, 1), tabId);
    }
    await stopRecording(panel, sw);
  });

  test('REC-09 decision 130 a sensitive field in a frame: the frame is blacked out', async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await openFixture(context, sw, '/errors');
    await page.evaluate(() => { document.body.innerHTML = '<iframe name="inner" src="http://localhost:4311/errors" style="width:400px;height:200px;border:0"></iframe><button id="go">Go</button>'; });
    await expect.poll(() => (page.frame({ name: 'inner' }) || { url: () => '' }).url()).toContain('4311');
    const frame = page.frame({ name: 'inner' });
    await frame.waitForLoadState();
    await frame.evaluate((g) => { document.body.innerHTML = `<label for="s">SSN</label><input id="s" value="078-05-1120" style="display:block;width:200px;height:40px;${g}">`; }, GREEN);
    const { panel, id } = await captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page);
    expect(await shotStatus(panel, id)).toBe('ok');
    expect((await pixels(panel, id)).green).toBe(0);
    await stopRecording(panel, sw);
  });

  test('REC-09 decision 130 a drawn frame the recorder is not in: no screenshot, and the reason is shown', async ({ context, sw, extensionId, consoleErrors }) => {
    // A site outside the manifest's matches (127.0.0.2 is not localhost or 127.0.0.1). With access to all sites the worker
    // registers the recorder for every site (SEC-05), but only for pages loaded afterwards: a frame that was already there,
    // for example when screenshots are turned on mid-session, has no recorder, so its fields cannot be checked. The test
    // takes that registration away before the frame loads. (srcdoc, about:blank and data: frames get the recorder.)
    await expect.poll(() => sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts({ ids: ['tw-all-urls'] })).length)).toBe(1);
    await sw.evaluate(() => chrome.scripting.unregisterContentScripts({ ids: ['tw-all-urls'] }));
    const other = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<label for="s">Note</label><input id="s" value="x">'); });
    await new Promise((r) => other.listen(4341, '127.0.0.2', r));
    try {
      const { page, tabId } = await openFixture(context, sw, '/errors');
      await page.evaluate(() => { document.body.innerHTML = '<iframe name="other" src="http://127.0.0.2:4341/" style="width:300px;height:100px;border:0"></iframe><button id="go">Go</button>'; });
      await expect(page.frameLocator('iframe[name="other"]').getByLabel('Note')).toBeVisible();
      expect(await sw.evaluate(async (id) => (await chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, func: () => [location.port, !!(globalThis.TW && globalThis.TW.screen)] })).map((r) => r.result).filter((r) => r[0] === '4341'), tabId), 'no recorder in the frame').toEqual([['4341', false]]);
      const { panel, id } = await captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page);
      expect(await shotStatus(panel, id)).toBe('unreadableFrame');
      expect(await panel.evaluate((i) => new Promise((resolve) => {
        const req = indexedDB.open('tracewright');
        req.onsuccess = () => { const g = req.result.transaction('shots').objectStore('shots').get(i); g.onsuccess = () => resolve(!!g.result); };
      }), id), 'nothing stored for an omitted screenshot').toBe(false);
      await expect(panel.getByRole('tabpanel', { name: 'Record' })).toContainText('no screenshot (a frame');
      await stopRecording(panel, sw);
    } finally {
      await new Promise((r) => other.close(r));
    }
  });
});

/** All screenshot images stored, as event ids (decision 130 follow-up: an omitted capture leaves none). */
function storedShotIds(panel) {
  return panel.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('tracewright');
    req.onsuccess = () => { const g = req.result.transaction('shots').objectStore('shots').getAllKeys(); g.onsuccess = () => resolve(g.result); };
  }));
}

/**
 * Force a race in the worker: wrap chrome.tabs.captureVisibleTab so that something happens around the real capture.
 * The product code is not changed; only the timing that a user or the page could cause is made certain.
 */
function wrapCapture(sw, kind, args) {
  return sw.evaluate(({ kind, args }) => {
    const orig = chrome.tabs.captureVisibleTab.bind(chrome.tabs);
    const pause = () => new Promise((r) => setTimeout(r, 150));
    chrome.tabs.captureVisibleTab = async (w, o) => {
      if (kind === 'awayDuring') {
        // Another tab is active while the image is taken; the recorded tab is back before the second read.
        await chrome.tabs.update(args.other, { active: true });
        await pause();
        try { return await orig(w, o); } finally { await chrome.tabs.update(args.target, { active: true }); await pause(); }
      }
      if (kind === 'awayBefore') {
        // Away and back before the image is taken: the image is of the right tab, but the interval was not quiet.
        await chrome.tabs.update(args.other, { active: true });
        await pause();
        await chrome.tabs.update(args.target, { active: true });
        await pause();
        return orig(w, o);
      }
      if (kind === 'moveFrame') {
        // The sensitive frame moves between the read before and the capture, and stays there.
        await chrome.scripting.executeScript({ target: { tabId: args.target }, func: () => { document.querySelector('iframe[name="inner"]').style.marginTop = '140px'; } });
        await pause();
        return orig(w, o);
      }
      return orig(w, o);
    };
  }, { kind, args });
}

test.describe('decision 130 follow-up: races during the capture', () => {
  test.use({ allUrls: true });

  for (const kind of ['awayDuring', 'awayBefore']) {
    test(`REC-09 decision 130 the window's active tab changes during the capture interval (${kind}): nothing stored, reason given`, async ({ context, sw, extensionId, consoleErrors }) => {
      // A distinct URL: openFixture finds its tab by URL.
      const other = await openFixture(context, sw, '/errors?tab=other');
      // The other tab shows synthetic green content that no rule masks: it must never end up in a stored image.
      await other.page.evaluate((g) => { document.body.innerHTML = `<div style="width:600px;height:400px;${g}">other tab</div>`; }, GREEN);
      const { page, tabId } = await openFixture(context, sw, '/errors');
      await page.evaluate(() => { document.body.innerHTML = '<p>recorded tab</p><button id="go">Go</button>'; });
      await wrapCapture(sw, kind, { other: other.tabId, target: tabId });
      const { panel, id } = await captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page);
      expect(await shotStatus(panel, id)).toBe('tabChanged');
      expect(await storedShotIds(panel)).toEqual([]);
      // The step list refreshes 700 ms after the last recording change; a capture slowed down this much lands later, so
      // the reason is checked after Stop, which changes the recording again.
      await stopRecording(panel, sw);
      await expect(panel.getByRole('tabpanel', { name: 'Record' })).toContainText('no screenshot (another tab was shown');
    });
  }

  test('REC-09 decision 130 a sensitive frame moves between the reads: nothing stored, reason given', async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await openFixture(context, sw, '/errors');
    await page.evaluate(() => { document.body.innerHTML = '<iframe name="inner" src="http://localhost:4311/errors" style="width:400px;height:200px;border:0"></iframe><button id="go">Go</button>'; });
    await expect.poll(() => (page.frame({ name: 'inner' }) || { url: () => '' }).url()).toContain('4311');
    const frame = page.frame({ name: 'inner' });
    await frame.waitForLoadState();
    await frame.evaluate((g) => { document.body.innerHTML = `<label for="s">SSN</label><input id="s" value="078-05-1120" style="display:block;width:200px;height:40px;${g}">`; }, GREEN);
    await wrapCapture(sw, 'moveFrame', { target: tabId });
    const { panel, id } = await captureAfterGo(context, sw, extensionId, consoleErrors, tabId, page);
    expect(await shotStatus(panel, id)).toBe('frameMoved');
    expect(await storedShotIds(panel)).toEqual([]);
    // The step list refreshes 700 ms after the last recording change; a capture slowed down this much lands later, so
    // the reason is checked after Stop, which changes the recording again.
    await stopRecording(panel, sw);
    await expect(panel.getByRole('tabpanel', { name: 'Record' })).toContainText('no screenshot (a frame with a masked field moved');
  });
});
