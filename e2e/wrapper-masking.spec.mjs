// SEC-02 / REC-01 owner decision 136: a click on the element around a picklist (its field wrapper) must not carry a masked
// value into the step. Found on a real org (decision 132, T5 step 5): `Click div "Stage <VALUE>"` (the assistant redacted
// the value, so whether it was the --None-- placeholder is not known). Values here are synthetic.
// Markup: the picklist's layout item, field wrapper, label, button and closed list copy the org fixtures' picklist()
// (SEEN, test-pages-org/app.js); the div around label and control that receives the click (the org's step named a div by
// label and value, so the clicked div held both), and the native shadow root variant, are INVENTED (the org's elements between the wrapper and the button were not read). The CPQ cell copies the
// closed Quantity cell of the decision 132 report (M3b/C3, SEEN: a div[field] holding a div with the value); the grid,
// row and header elements around it follow shared/sf-config.js (CONFIRMED 2026-12-12) and are otherwise INVENTED.
import { test, expect, openFixture, openPanel, waitForStorage, startRecording, stopRecording } from './fixtures.mjs';

/** GEN-03 The user message of "Preview what will be sent". */
async function previewText(panel) {
  await panel.getByRole('tab', { name: /^Generate/ }).click();
  await panel.getByRole('button', { name: 'Preview what will be sent' }).click();
  const dlg = panel.getByRole('dialog', { name: 'Preview what will be sent' });
  await expect(dlg).toBeVisible();
  const text = await dlg.getByRole('region', { name: 'User message' }).textContent();
  await dlg.getByRole('button', { name: 'Close' }).click();
  return text;
}

async function begin(context, sw, extensionId, consoleErrors, tabId, page, maskAll) {
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  if (maskAll) await panel.getByLabel('Mask all typed values').check();
  await startRecording(panel, sw);
  await waitForStorage(sw, 'recording', (x) => x && x.active && x.snapshots.length >= 1);
  await page.bringToFront();
  return panel;
}

/** Stop; then the recording, its .json export, the preview and the script prompt's step lines. */
async function everywhere(panel, sw) {
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const exported = await panel.evaluate(async (r) => (await import('/shared/recording-io.js')).recordingToJson(r, { masker: null }), rec);
  const sent = await previewText(panel);
  const auto = await panel.evaluate(async (r) => {
    const { formatAutomationStep } = await import('/background/prompts/automation.js');
    return r.events.map((e, i) => JSON.stringify(formatAutomationStep(e, i + 1, 'playwright', 'TypeScript', {}))).join('\n');
  }, rec);
  const steps = await panel.evaluate(async (r) => {
    const { describeEvent } = await import('/shared/steps.js');
    return r.events.map((e) => describeEvent(e));
  }, rec);
  // Evidence for the report: the step texts as the step list shows them.
  test.info().annotations.push({ type: 'steps', description: steps.join(' | ') });
  return { rec, all: [JSON.stringify(rec), exported, sent, auto, steps.join('\n')].join('\n'), steps };
}

/**
 * One picklist field after a choice: the button shows the value, the closed list keeps its options (SEEN, check B). The
 * div around label and control (INVENTED) has room on its right, so a click there lands on the div itself.
 */
const picklist = (api, label, value, options, { shadow = false } = {}) => {
  const control = `<button class="slds-combobox__input slds-input_faux" id="cb-${api}" type="button" role="combobox" aria-expanded="false" aria-haspopup="listbox" aria-label="${label}" data-value="${value}" aria-controls="dd-${api}">${value}</button>
    <div id="dd-${api}" role="listbox" aria-label="${label}" style="display:none">${options.map((o) => `<div role="option" data-value="${o}"><span>${o}</span></div>`).join('')}</div>`;
  return `<records-record-layout-item field-label="${label}">
    <div role="listitem" data-target-selection-name="sfdc:RecordField.Opportunity.${api}"><span class="test-id__field-value"><lightning-combobox>
      <div class="slds-form-element" id="ctl-${api}" style="padding:4px 120px 4px 4px;width:200px;border:1px dotted #aaa">
        <label class="slds-form-element__label" part="label" for="cb-${api}">${label}</label>
        <div class="slds-form-element__control">
        ${shadow ? `<x-shadow-combobox data-api="${api}"></x-shadow-combobox>` : `<lightning-base-combobox>${control}</lightning-base-combobox>`}
      </div></div></lightning-combobox></span></div></records-record-layout-item>
    ${shadow ? `<template id="tpl-${api}">${control}</template>` : ''}`;
};

/** Fill each invented native shadow root from its template (open root). */
function attachShadows() {
  for (const h of document.querySelectorAll('x-shadow-combobox')) {
    h.attachShadow({ mode: 'open' }).appendChild(document.querySelector(`#tpl-${h.dataset.api}`).content.cloneNode(true));
  }
}

const STAGES = ['--None--', 'Zephyr Qualify', 'Quillon Review', 'Closed Won'];

/** Click the control div of a field on its own padding, then the button of another field (a step to wait for). */
async function clickWrapper(page, sw, api) {
  await page.locator(`#ctl-${api}`).click({ position: { x: 300, y: 8 } });
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click'));
}

const wrapperClick = (rec, api) => rec.events.find((e) => e.type === 'click' && e.target && e.target.id === `ctl-${api}`);

test('SEC-02 decision 136 a field sensitive by its API name: a click on its wrapper carries the chosen value nowhere', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, picklist('Secret_Stage__c', 'Stage', 'Zephyr Qualify', STAGES) + picklist('Token_Tier__c', 'Tier', '--None--', ['--None--', 'Quillon Gold']));
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, false);
  await clickWrapper(page, sw, 'Secret_Stage__c');
  await page.locator('#ctl-Token_Tier__c').click({ position: { x: 300, y: 8 } });
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'click').length >= 2);
  const { rec, all, steps } = await everywhere(panel, sw);
  for (const s of ['Zephyr Qualify', 'Quillon Review', 'Quillon Gold', 'Closed Won']) expect(all, s).not.toContain(s);
  const stage = wrapperClick(rec, 'Secret_Stage__c');
  expect(stage, steps.join('\n')).toBeTruthy();
  expect(stage.target.masked).toBe(true);
  // The field's name stays (identity); the placeholder of an untouched sensitive picklist is masked as its value.
  expect(stage.target.text).toContain('Stage');
  const tier = wrapperClick(rec, 'Token_Tier__c');
  expect(tier.target.masked).toBe(true);
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 decision 136 "Mask all typed values": a click on an ordinary picklist\'s wrapper carries the chosen value nowhere', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, picklist('StageName', 'Stage', 'Zephyr Qualify', STAGES));
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, true);
  await clickWrapper(page, sw, 'StageName');
  const { rec, all, steps } = await everywhere(panel, sw);
  for (const s of ['Zephyr Qualify', 'Quillon Review', 'Closed Won']) expect(all, s).not.toContain(s);
  expect(wrapperClick(rec, 'StageName'), steps.join('\n')).toBeTruthy();
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 decision 136 a sensitive picklist in a native shadow root under the wrapper: the value is carried nowhere', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, picklist('Secret_Stage__c', 'Stage', 'Zephyr Qualify', STAGES, { shadow: true }));
  await page.evaluate(`(${attachShadows.toString()})()`);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, false);
  await clickWrapper(page, sw, 'Secret_Stage__c');
  const { rec, all, steps } = await everywhere(panel, sw);
  for (const s of ['Zephyr Qualify', 'Quillon Review', 'Closed Won']) expect(all, s).not.toContain(s);
  expect(wrapperClick(rec, 'Secret_Stage__c'), steps.join('\n')).toBeTruthy();
  expect(consoleErrors).toEqual([]);
});

test('REC-01 decision 136 an ordinary picklist with global masking off: the wrapper click is named with the value (naming, not privacy; decision 128 keeps ordinary values)', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, picklist('StageName', 'Stage', 'Prospecting', ['--None--', 'Prospecting']) + picklist('LeadSource', 'Lead Source', '--None--', ['--None--', 'Web']));
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, false);
  await clickWrapper(page, sw, 'StageName');
  await page.locator('#ctl-LeadSource').click({ position: { x: 300, y: 8 } });
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'click').length >= 2);
  const { rec, steps } = await everywhere(panel, sw);
  // As on the org: the step names the div by the label and the shown value (or the placeholder), not the combobox.
  const stage = wrapperClick(rec, 'StageName');
  const lead = wrapperClick(rec, 'LeadSource');
  expect([stage.target.tag, stage.target.role || '', stage.target.masked || false]).toEqual(['div', '', false]);
  expect(steps.join('\n')).toMatch(/Click div "Stage ?Prospecting"/);
  expect(steps.join('\n')).toMatch(/Click div "Lead Source ?--None--"/);
  expect(lead.target.masked || false).toBe(false);
  expect(consoleErrors).toEqual([]);
});

/** The closed CPQ Quantity cell as the decision 132 report read it (M3b): div[field] holding a div with the value. */
const CPQ = `<sf-standard-table><sf-le-table-header><div field="SBQQ__ProductCode__c">Product Code</div><div field="SBQQ__ProductName__c">Product Name</div><div field="SBQQ__Quantity__c">Quantity</div></sf-le-table-header>
  <sf-le-table-row data-index="0"><div class="td" field="SBQQ__ProductCode__c" tabindex="-1">WID-900</div><div class="td" field="SBQQ__ProductName__c" tabindex="-1">Widget Nine</div>
  <div class="td" field="SBQQ__Quantity__c" tabindex="-1" index="0"><div class="value" id="qty">4417</div></div></sf-le-table-row></sf-standard-table>`;

for (const maskAll of [true, false]) {
  test(`REC-14 SEC-02 decision 136 the closed CPQ Quantity value element${maskAll ? ' under "Mask all typed values"' : ''}: a plain click is no step and carries the value nowhere`, async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await openFixture(context, sw, '/errors');
    await page.evaluate((h) => { document.body.innerHTML = `${h}<button type="button">After</button>`; }, CPQ);
    const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, maskAll);
    await page.locator('#qty').click();
    await page.getByRole('button', { name: 'After' }).click();
    await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click'));
    const { rec, all, steps } = await everywhere(panel, sw);
    // REC-14: a plain cell click inside the configured line grid is not a step.
    expect(rec.events.filter((e) => e.type === 'click').map((e) => e.target.accessibleName || e.target.text), steps.join('\n')).toEqual(['After']);
    if (maskAll) expect(all).not.toContain('4417');
    expect(consoleErrors).toEqual([]);
  });
}
