// TEST-03 end-to-end: record flows on fixtures and assert stored events, locator candidates and context.
import { test, expect, openFixture, openPanel, storage, waitForStorage, MOCK_BASE, mockReset, startRecording, stopRecording, clickGenerate } from './fixtures.mjs';

// REC-04 unstable patterns, as in shared/sf-config.js.
const UNSTABLE = [/^\d+:\d+;a$/, /-\d+$/, /^window-\d+/, /\d{3,}/, /(?=[0-9a-f]*\d)[0-9a-f]{8,}/i];
const ATTRIBUTE_STRATEGIES = new Set(['testid', 'name', 'id', 'sfField']);

function assertNoUnstableCandidates(events) {
  for (const e of events) {
    for (const c of (e.target && e.target.candidates) || []) {
      if (ATTRIBUTE_STRATEGIES.has(c.strategy)) {
        for (const re of UNSTABLE) expect(re.test(c.value), `${c.strategy}=${c.value} in ${e.type}`).toBe(false);
      }
      if (c.strategy === 'css') {
        expect(/#[^\s>]*-\d+\b/.test(c.value), `css ${c.value}`).toBe(false);
        expect(/#\d+\\?:/.test(c.value), `css ${c.value}`).toBe(false);
      }
    }
    expect(UNSTABLE.some((re) => e.target && e.target.id && re.test(e.target.id)), `descriptor id ${e.target && e.target.id}`).toBe(false);
  }
}

test('REC-01 REC-02 REC-03 REC-04 SF-03 SF-04 SF-05 SEC-02 record a new-opportunity flow on the Lightning-like fixture', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  page.on('pageerror', (e) => consoleErrors.push(`page: ${e.message}`));
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  // Section 5.1: no job indicator or production bar when idle on a non-production page.
  await expect(panel.locator('#job-bar')).toBeHidden();
  await expect(panel.locator('#prod-bar')).toBeHidden();
  await startRecording(panel, sw);
  await expect(panel.locator('#job-bar')).toBeHidden();
  await page.bringToFront();

  // REC-01 repeated edits to one field merge into the final value.
  const name = page.getByLabel('Opportunity Name');
  await name.fill('First draft');
  await name.evaluate((el) => el.blur());
  await name.fill('Acme - 200 Widgets');
  await name.evaluate((el) => el.blur());

  // Lookup, date picker, combobox.
  await page.getByPlaceholder('Search Accounts...').fill('Acme');
  await page.getByRole('option', { name: 'Acme Corp' }).click();
  await page.getByTitle('Select a date for Close Date').click();
  await page.getByRole('gridcell', { name: '15' }).click();
  await page.getByRole('combobox', { name: 'Stage' }).click();
  await page.getByRole('option', { name: 'Qualification' }).click();

  // Open shadow root (Playwright pierces open roots).
  await page.getByLabel('Amount').fill('25000');
  await page.getByLabel('Amount').press('Tab');

  // Closed shadow root: click where the textarea is, then type like a user.
  const box = await page.locator('c-secret-note').evaluate((host) => {
    const r = host._root.querySelector('textarea').getBoundingClientRect();
    return { x: r.x + 10, y: r.y + 10 };
  });
  await page.mouse.click(box.x, box.y);
  await page.keyboard.type('Call back next week');
  await page.keyboard.press('Tab');

  // SEC-02 password is masked at capture; checkbox and select.
  await page.getByLabel('Partner Portal Password').fill('S3cret!pass');
  await page.getByLabel('Partner Portal Password').press('Tab');
  await page.getByLabel('Private').check();
  // selectOption() fires untrusted events, which the recorder ignores by design; use the keyboard like a user.
  await page.getByLabel('Lead Source').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel('Lead Source')).toHaveValue('Web');

  // Save: spinner, toast and an SPA route change to the new record.
  await page.getByTestId('save-opportunity').click();
  await expect(page).toHaveURL(/\/lightning\/r\/Opportunity\/006Hn00000XyZ12IAB\/view/);
  await expect(page.locator('.slds-page-header__title')).toHaveText('Acme - 200 Widgets');

  // The navigate event and the record page snapshot arrive asynchronously.
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'navigate' && /006Hn00000XyZ12IAB/.test(e.url)));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.some((s) => s.context.pageType === 'record-view'), 8000);

  // Owner decision 7 scoping: both related-list cards have a "New" button; the click is scoped to its card.
  await page.locator('article', { hasText: 'Quotes' }).getByRole('button', { name: 'New', exact: true }).click();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click' && e.target && e.target.accessibleName === 'New'));

  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  if (process.env.DUMP) (await import('node:fs')).writeFileSync('test-results/recording.json', JSON.stringify(rec, null, 2));
  const ev = rec.events;
  const types = ev.map((e) => e.type);

  // REC-01 event types and order.
  expect(types[0]).toBe('navigate');
  const nameChanges = ev.filter((e) => e.type === 'change' && e.target.label === 'Opportunity Name');
  expect(nameChanges).toHaveLength(1);
  expect(nameChanges[0].value).toBe('Acme - 200 Widgets');
  expect(ev.find((e) => e.type === 'click' && e.target.accessibleName === 'Acme Corp')).toBeTruthy();
  expect(ev.find((e) => e.type === 'select' && e.label === 'Web' && e.value === 'Web')).toBeTruthy();
  expect(ev.find((e) => e.type === 'check' && e.checked === true)).toBeTruthy();
  expect(ev.find((e) => e.type === 'keydown' && e.key === 'Tab')).toBeTruthy();
  expect(ev.filter((e) => e.type === 'navigate').map((e) => new URL(e.url).pathname)).toEqual([
    '/lightning/o/Opportunity/new', '/lightning/r/Opportunity/006Hn00000XyZ12IAB/view',
  ]);

  // REC-03 / REC-04 ranked candidates.
  const save = ev.find((e) => e.type === 'click' && e.target.accessibleName === 'Save');
  // Owner decision 7: role + exact accessible name first; the test id stays as the next candidate.
  // A hidden mobile footer repeats "Save" and a visible "Save & New" sits beside it: the exact name and the visible-only
  // count keep the candidate unique (1 visible of 2 in total).
  expect(save.target.candidates[0]).toMatchObject({ strategy: 'role', role: 'button', name: 'Save', exact: true, matchCount: 1, totalCount: 2 });
  expect(save.target.candidates[1]).toMatchObject({ strategy: 'testid', value: 'save-opportunity', matchCount: 1 });
  expect(save.target.candidates.find((c) => c.strategy === 'name')).toMatchObject({ value: 'SaveEdit', matchCount: 1, totalCount: 2 });

  // Owner decision 7: "New" is not unique on the record page, so it is recorded scoped to the Quotes card.
  const newQuote = ev.find((e) => e.type === 'click' && e.target.accessibleName === 'New');
  const unscopedNew = newQuote.target.candidates.find((c) => c.strategy === 'role' && !c.scope);
  expect(unscopedNew).toMatchObject({ name: 'New', exact: true, matchCount: 2 });
  const scopedNew = newQuote.target.candidates.find((c) => c.strategy === 'role' && c.scope);
  expect(scopedNew).toMatchObject({ role: 'button', name: 'New', exact: true, matchCount: 1, unscopedCount: 2, scope: { selector: 'article', name: 'Quotes' } });
  expect(newQuote.target.candidates[0].scope).toMatchObject({ selector: 'article', name: 'Quotes' });
  expect(nameChanges[0].target.candidates[0]).toMatchObject({ strategy: 'role', role: 'textbox', name: 'Opportunity Name', matchCount: 1 });
  expect(nameChanges[0].target.candidates.some((c) => c.strategy === 'label' && c.value === 'Opportunity Name')).toBe(true);
  const stage = ev.find((e) => e.type === 'click' && e.target.role === 'combobox');
  expect(stage.target.candidates[0]).toMatchObject({ strategy: 'role', name: 'Stage' });
  // REC-13 pickDate: the click inside the picker folds into one step with the final input value.
  const dateChange = ev.find((e) => e.type === 'pickDate' && e.target.label === 'Close Date');
  expect(dateChange.value).toBe('12/15/2026');
  expect(ev.some((e) => e.inDatePicker)).toBe(false);
  // Decision 28: the click that opened the picker is folded too.
  expect(ev.some((e) => e.type === 'click' && e.target && e.target.title === 'Select a date for Close Date')).toBe(false);
  assertNoUnstableCandidates(ev);

  // REC-02 open and closed shadow roots.
  const amount = ev.find((e) => e.type === 'change' && e.target.label === 'Amount');
  expect(amount.value).toBe('25000');
  expect(amount.target.shadowPath).toEqual([expect.objectContaining({ tag: 'c-amount-input', closed: false, matchCount: 1 })]);
  const note = ev.find((e) => e.type === 'change' && e.target.label === 'Private Note');
  expect(note.value).toBe('Call back next week');
  expect(note.target.shadowPath).toEqual([expect.objectContaining({ tag: 'c-secret-note', closed: true })]);

  // SEC-02 masking at capture.
  const pw = ev.find((e) => e.type === 'change' && e.target.label === 'Partner Portal Password');
  expect(pw.value).toBe('<MASKED>');
  expect(pw.masked).toBe(true);
  expect(JSON.stringify(rec)).not.toContain('S3cret!pass');

  // SF-03 / SF-04 / SF-05 snapshot of the record page.
  const snap = rec.snapshots.find((s) => s.context.pageType === 'record-view');
  expect(snap.context).toMatchObject({ objectApiName: 'Opportunity', recordId: '006Hn00000XyZ12IAB', keyPrefix: '006', recordName: 'Acme - 200 Widgets', appName: 'Sales', pathCurrent: 'Qualification', activeTab: 'Details', lang: 'en-US' });
  expect(snap.context.relatedLists).toEqual(expect.arrayContaining(['Contact Roles', 'Quotes']));
  expect(snap.fields).toEqual(expect.arrayContaining([
    expect.objectContaining({ apiName: 'Name', label: 'Opportunity Name', required: true, readOnly: false, value: 'Acme - 200 Widgets' }),
    expect.objectContaining({ apiName: 'Probability', readOnly: true }),
  ]));
  expect(snap.durationMs).toBeLessThan(300); // NFR-01
  expect(rec.org.orgType).toBe('Not Salesforce');

  // Panel step list shows the steps.
  await expect(panel.getByRole('list', { name: 'Recorded steps' }).getByText('Enter "Acme - 200 Widgets" in textbox "Opportunity Name"')).toBeVisible();
  expect(consoleErrors).toEqual([]); // NFR-04
});

test('REC-02 REC-14 SF-06 records inside a cross-origin iframe with its frame path; quantity edits are grid edits', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/apex/sbqq__sb?id=a0x000000000001AAA');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const frame = page.frameLocator('iframe[title="Quote Line Editor"]');
  await expect(frame.getByRole('button', { name: 'Calculate' })).toBeVisible();
  await startRecording(panel, sw);
  await page.bringToFront();
  await frame.getByRole('button', { name: 'Calculate' }).click();
  await frame.locator('[name=qty-1]').fill('12');
  await frame.locator('[name=qty-1]').press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'gridEdit'));
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const click = rec.events.find((e) => e.type === 'click');
  expect(click.target.accessibleName).toBe('Calculate');
  expect(click.cpqAction).toBe('Calculate'); // SF-06 named step
  expect(click.target.candidates[0]).toMatchObject({ strategy: 'role', role: 'button', name: 'Calculate' });
  expect(click.framePath).toEqual([expect.objectContaining({ selector: 'iframe[name="sb-frame"]', src: '/apex/sbqq__sb' })]);
  expect(click.frame.isTop).toBe(false);
  // REC-14: one gridEdit with the row key (Product Code), label, column, CPQ field, old and new values.
  const qty = rec.events.find((e) => e.type === 'gridEdit');
  expect(qty).toMatchObject({ rowKey: 'WID-100', rowKeyFrom: 'column', rowLabel: 'Widget Standard', column: 'Quantity', columnField: 'SBQQ__Quantity__c', oldValue: '10', newValue: '12' });
  expect(rec.events.some((e) => e.type === 'change' || e.type === 'keydown')).toBe(false);
  // REC-04: name="qty-1" ends in -<digits>, so it is an unstable value and must not be a candidate.
  expect(qty.target.candidates.some((c) => c.value === 'qty-1')).toBe(false);
  // Two rows share the accessible name: the role locator is marked non-unique; scripts locate the row by its key.
  expect(qty.target.candidates.find((c) => c.strategy === 'role')).toMatchObject({ role: 'spinbutton', name: 'Quantity', matchCount: 2 });
  const ctx = rec.snapshots[rec.snapshots.length - 1].context;
  expect(ctx.pageType).toBe('cpq-line-editor');
  assertNoUnstableCandidates(rec.events);
  expect(consoleErrors).toEqual([]);
});

test('REC-04 warns when text locators are recorded in a non-English UI', async ({ context, sw, extensionId }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new?lang=de');
  const panel = await openPanel(context, extensionId, tabId);
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click'));
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  expect(rec.warnings.join(' ')).toContain('The page language is "de"');
  await expect(panel.getByText('Text-based locators were recorded')).toBeVisible();
});

test('SF-01 SF-02 production orgs are blocked unless allowlisted', async ({ context, sw, extensionId }) => {
  const prodUrl = 'https://acme.my.salesforce.com/lightning/page/home';
  await context.route('https://acme.my.salesforce.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><body><h1>Home</h1><button>Go</button></body></html>' }));
  const page = await context.newPage();
  await page.goto(prodUrl);
  const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u).id, prodUrl);
  const panel = await openPanel(context, extensionId, tabId);
  await expect(panel.locator('#org-badge')).toHaveText('Production (blocked)');
  await expect(panel.getByRole('button', { name: 'Start recording' })).toBeDisabled();
  await expect(panel.getByText(/Recording is blocked/).first()).toBeVisible();
  // The worker refuses too, even if the button were bypassed.
  const res = await panel.evaluate((id) => chrome.runtime.sendMessage({ type: 'rec:start', tabId: id }), tabId);
  expect(res.ok).toBe(false);
  expect(res.error).toMatch(/Production org/);

  // Allowlist the host (typed twice), then recording is allowed and the orange bar shows.
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByRole('heading', { name: 'Production allowlist' }).click();
  await panel.getByLabel('Host', { exact: true }).fill('acme.my.salesforce.com');
  await panel.getByLabel('Type the host again to confirm').fill('acme.my.salesforce.com');
  await panel.getByRole('button', { name: 'Allow this production host' }).click();
  await expect(panel.locator('#org-badge')).toHaveText('Production (allowed)');
  await expect(panel.locator('#prod-bar')).toBeVisible();
  await panel.getByRole('tab', { name: /Record/ }).click();
  await expect(panel.getByRole('button', { name: 'Start recording' })).toBeEnabled();
});

async function downloadCsv(panel) {
  const [dl] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: 'Download CSV' }).click()]);
  const csv = await (await dl.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString('utf8'));
  return { dl, csv, rows: csv.split('\r\n').filter((l) => l.startsWith('"TC-')) };
}

test('GEN-01 GEN-02 GEN-04 GEN-05 GEN-07 EXP-01 EXP-03 EXP-04 EXP-11 SEC-02 generate with the mock Groq server and export', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  await mockReset(); // the mock is shared by the worker: no queued error modes from other tests
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);

  // LLM-12 developer base URL and a fake key (the mock accepts any gsk_ key).
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await panel.getByLabel('API key', { exact: true }).fill('gsk_mock_key_for_tests_0001');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('Groq key: saved');
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
  await panel.getByRole('button', { name: 'Test key' }).click();
  // LLM-11, LLM-02 filter. Scoped to the tab: the hidden screen-reader announcer repeats the text 30 ms later.
  await expect(panel.getByRole('tabpanel', { name: 'Settings' }).getByText('Key works (2 models).')).toBeVisible();

  // Record a short flow.
  await panel.getByRole('tab', { name: /Record/ }).click();
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('Mock Opp');
  await page.getByLabel('Opportunity Name').press('Tab');
  await page.getByLabel('Contact Email').fill('jane.doe@example.com');
  await page.getByLabel('Contact Email').press('Tab');
  await page.getByTestId('save-opportunity').click();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click'));
  await panel.bringToFront();
  await stopRecording(panel, sw);

  // Generate 6 cases.
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await panel.getByLabel(/Max cases/).fill('6');
  await panel.getByLabel(/Max cases/).blur();
  await expect(panel.getByText(/Input ~/)).toBeVisible(); // LLM-08 estimate
  await clickGenerate(panel, sw);
  await expect(panel.getByRole('tab', { name: /Results/ })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  const results = await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 6);
  expect(results.usage).toMatchObject({ inputTokens: 1200, outputTokens: 2400, reasoningTokens: 100 });
  expect(results.costUsd).toBeGreaterThan(0);
  const usage = await storage(sw, 'usageTotals');
  expect(Object.values(usage.months)[0].calls).toBe(1);
  await expect(panel.getByRole('heading', { name: '6 test cases' })).toBeVisible();
  // SEC-02: the email left the browser only as a placeholder; the mapping stays local (decision 11).
  const sent = servers.groq.requests.at(-1).messages[1].content;
  expect(sent).toContain('<EMAIL_1>');
  expect(sent).not.toContain('jane.doe@example.com');
  expect(results.maskMap).toEqual([{ placeholder: '<EMAIL_1>', value: 'jane.doe@example.com' }]);

  // GEN-07 filter, expand, duplicate, delete, undo.
  await panel.getByLabel('Filter by priority').selectOption('High');
  await expect(panel.getByRole('listitem').filter({ hasText: 'TC-' })).toHaveCount(2);
  await panel.getByLabel('Filter by priority').selectOption('');
  await panel.getByRole('button', { name: /TC-001/ }).click();
  // Decision 11: "Show original values locally" (default on) restores the email on the card.
  const tc1 = panel.getByRole('listitem').filter({ hasText: 'TC-001' });
  await expect(tc1.getByText('Contact Email = jane.doe@example.com')).toBeVisible();
  await panel.getByRole('button', { name: 'Duplicate' }).click();
  await expect.poll(async () => (await storage(sw, 'results')).testCases.length).toBe(7);
  await panel.getByRole('button', { name: 'Undo last change' }).click();
  await expect.poll(async () => (await storage(sw, 'results')).testCases.length).toBe(6);

  // EXP-01 / EXP-11 CSV download: nothing selected and no filter, so every case.
  await expect(panel.getByText('Exports all 6 cases.')).toBeVisible();
  const all = await downloadCsv(panel);
  expect(all.dl.suggestedFilename()).toMatch(/^tracewright-testcases-[a-z0-9-]+-\d{8}-\d{4}\.csv$/);
  expect(all.csv.startsWith('﻿"ID","Title","Module"')).toBe(true);
  expect(all.rows).toHaveLength(6);
  // Decision 11: "Keep masked in exports" (default on) keeps the placeholder in the file.
  expect(all.csv).toContain('Contact Email = <EMAIL_1>');
  expect(all.csv).not.toContain('jane.doe@example.com');

  // Decision 10: the selection is exported first.
  await panel.getByLabel('Select TC-002 for automation').check();
  await panel.getByLabel('Select TC-005 for automation').check();
  await expect(panel.getByText('Exports 2 selected cases.')).toBeVisible();
  expect((await downloadCsv(panel)).rows.map((l) => l.slice(1, 7))).toEqual(['TC-002', 'TC-005']);

  // Decision 10: with no selection, the cases matching the filter.
  await panel.getByLabel('Select TC-002 for automation').uncheck();
  await panel.getByLabel('Select TC-005 for automation').uncheck();
  await panel.getByLabel('Filter by priority').selectOption('High');
  await expect(panel.getByText('Exports 2 cases matching the filter.')).toBeVisible();
  expect((await downloadCsv(panel)).rows.map((l) => l.slice(1, 7))).toEqual(['TC-001', 'TC-004']);

  // Decision 11: exports carry original values only when "Keep masked in exports" is off.
  await panel.getByLabel('Keep masked in exports').uncheck();
  await expect.poll(async () => (await storage(sw, 'settings')).results.keepMaskedInExports).toBe(false);
  expect((await downloadCsv(panel)).csv).toContain('Contact Email = jane.doe@example.com');
  await panel.getByLabel('Keep masked in exports').check();

  // Decision 11: with "Show original values locally" off, the card shows the placeholder.
  await panel.getByLabel('Show original values locally').uncheck();
  await expect(tc1.getByText('Contact Email = <EMAIL_1>')).toBeVisible();
  await panel.getByLabel('Show original values locally').check();
  await expect(tc1.getByText('Contact Email = jane.doe@example.com')).toBeVisible();
  await panel.getByLabel('Filter by priority').selectOption('');

  const [txtDl] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: 'Download TXT' }).click()]);
  expect(txtDl.suggestedFilename()).toMatch(/\.txt$/);
  const [mdDl] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: 'Download MD' }).click()]);
  expect(mdDl.suggestedFilename()).toMatch(/\.md$/);

  expect(consoleErrors).toEqual([]);
});

test('GEN-02 prompt modes (decision 9): Advanced needs confirmation, is prefilled and can be reset', async ({ context, sw, extensionId, consoleErrors }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await expect(panel.getByRole('radio', { name: 'Default' })).toBeChecked();

  // Custom appends team instructions.
  await panel.getByRole('radio', { name: 'Custom (append to built-in)' }).check();
  await expect(panel.getByLabel('Team instructions')).toBeVisible();

  // Advanced: cancelling the confirmation keeps the previous mode.
  await panel.getByRole('radio', { name: 'Advanced: replace system prompt' }).click();
  await expect(panel.getByRole('dialog')).toContainText('Replace the system prompt?');
  await panel.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('radio', { name: 'Custom (append to built-in)' })).toBeChecked();
  expect((await storage(sw, 'settings')).generation.promptMode).toBe('custom');

  // Confirming switches, shows a warning that stays, and prefills the built-in system prompt.
  await panel.getByRole('radio', { name: 'Advanced: replace system prompt' }).click();
  await panel.getByRole('dialog').getByRole('button', { name: 'Use Advanced mode' }).click();
  const ta = panel.getByLabel('System prompt (replaces the built-in prompt)');
  await expect(ta).toBeVisible();
  await expect(panel.getByText(/Advanced mode replaces the system prompt/)).toBeVisible();
  await expect(ta).toHaveValue(/^# Persona[\s\S]*Return exactly 15 test cases/);
  await expect(ta).toHaveAttribute('maxlength', '12000');
  const stored = await waitForStorage(sw, 'settings', (s) => s.generation.promptMode === 'advanced');
  expect(stored.generation.systemPromptOverride).toMatch(/^# Persona/);

  // Edits are saved; Reset to built-in restores the prompt after a confirmation.
  await ta.fill('My own system prompt.');
  await waitForStorage(sw, 'settings', (s) => s.generation.systemPromptOverride === 'My own system prompt.');
  await panel.getByRole('button', { name: 'Reset to built-in' }).click();
  await panel.getByRole('dialog').getByRole('button', { name: 'Reset' }).click();
  await expect(ta).toHaveValue(/^# Persona/);
  await waitForStorage(sw, 'settings', (s) => /^# Persona/.test(s.generation.systemPromptOverride));

  // Leaving Advanced keeps the override stored but stops sending it.
  await panel.getByRole('radio', { name: 'Default' }).check();
  await expect(ta).toHaveCount(0);
  await expect(panel.getByText(/Advanced mode replaces the system prompt/)).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test('SEC-01 SEC-05 the Groq key stays in trusted storage and content scripts cannot use key or panel messages', async ({ context, sw, extensionId }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId);
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Remember key on this computer').uncheck();
  await panel.getByLabel('API key', { exact: true }).fill('gsk_session_only_key_0002');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(panel.getByText('A key is saved (until the browser closes).')).toBeVisible();

  // "Remember key" off: chrome.storage.session only (TRUSTED_CONTEXTS: not readable by content scripts).
  const where = await sw.evaluate(async () => ({
    local: JSON.stringify(await chrome.storage.local.get(null)),
    session: (await chrome.storage.session.get('groqKey')).groqKey || null,
  }));
  expect(where.local).not.toContain('gsk_session_only_key_0002');
  expect(where.session).toBe('gsk_session_only_key_0002');

  // From the content-script (isolated) world of the page: session storage is closed, panel-only messages are refused.
  const [{ result }] = await sw.evaluate(async (id) => chrome.scripting.executeScript({
    target: { tabId: id },
    func: async () => {
      let sessionReadable = true;
      try { await chrome.storage.session.get(null); } catch { sessionReadable = false; }
      const test = await chrome.runtime.sendMessage({ type: 'key:test' });
      const save = await chrome.runtime.sendMessage({ type: 'key:save', key: 'gsk_evil', remember: true });
      const clear = await chrome.runtime.sendMessage({ type: 'data:clearAll' });
      return { sessionReadable, test, save, clear };
    },
  }), tabId);
  expect(result.sessionReadable).toBe(false);
  for (const r of [result.test, result.save, result.clear]) expect(r).toEqual({ ok: false, error: 'Not allowed.' });
  expect((await sw.evaluate(async () => (await chrome.storage.session.get('groqKey')).groqKey))).toBe('gsk_session_only_key_0002');
});

test('SEC-01 decision 158 changing "Remember key" keeps a key and a passphrase being typed, in the field only', async ({ context, sw, extensionId, consoleErrors }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const logged = [];
  panel.on('console', (m) => logged.push(m.text()));
  await sw.evaluate(() => { globalThis.__seen = []; chrome.runtime.onMessage.addListener((m) => { globalThis.__seen.push(JSON.stringify(m)); }); });
  await panel.getByRole('tab', { name: 'Settings' }).click();
  const section = panel.locator('#api-keys');
  const key = section.getByLabel('API key', { exact: true });
  const pass = section.getByLabel('Passphrase (optional)');
  const remember = section.getByLabel('Remember key on this computer');
  await key.fill('gsk_typed_not_saved_0003');
  await pass.fill('typed-passphrase-0003');

  // Off: the passphrase field goes away (the sign that the form followed the setting); the typed key stays.
  await remember.uncheck();
  await waitForStorage(sw, 'settings', (s) => s && s.rememberKey === false);
  await expect(pass).toBeHidden();
  await expect(key).toHaveValue('gsk_typed_not_saved_0003');
  // On again: the passphrase field is back with its text.
  await remember.check();
  await waitForStorage(sw, 'settings', (s) => s && s.rememberKey === true);
  await expect(pass).toBeVisible();
  await expect(pass).toHaveValue('typed-passphrase-0003');
  await expect(key).toHaveValue('gsk_typed_not_saved_0003');

  // Before Save key the typed text is in no storage area, message or log.
  const kept = await sw.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null), globalThis.__seen]));
  for (const text of [kept, logged.join('\n')]) expect(text).not.toMatch(/typed_not_saved|typed-passphrase/);

  // Another provider clears both, and coming back does not bring them back.
  await section.getByLabel('Provider').selectOption('anthropic');
  await expect(key).toHaveValue('');
  await expect(pass).toHaveValue('');
  await section.getByLabel('Provider').selectOption('groq');
  await expect(key).toHaveValue('');
  await expect(pass).toHaveValue('');

  // A passphrase typed before "Remember key" was turned off is not used, and a saved key clears the fields.
  await key.fill('gsk_session_only_key_0004');
  await pass.fill('typed-passphrase-0004');
  await remember.uncheck();
  await expect(pass).toBeHidden();
  await section.getByRole('button', { name: 'Save key' }).click();
  await expect(section.getByText('A key is saved (until the browser closes).')).toBeVisible();
  await expect(key).toHaveValue('');
  const saved = await sw.evaluate(async () => ({ local: JSON.stringify(await chrome.storage.local.get(null)), session: await chrome.storage.session.get(null) }));
  expect(saved.session.groqKey).toBe('gsk_session_only_key_0004');
  expect(saved.local + JSON.stringify(saved.session)).not.toContain('typed-passphrase-0004');
  await remember.check();
  await expect(pass).toBeVisible();
  await expect(pass).toHaveValue('');
  expect(consoleErrors).toEqual([]);
});
