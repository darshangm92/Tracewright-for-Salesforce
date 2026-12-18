// SEC-02 / owner decisions 124 and 125: what the worker does with a masked choice in a Lightning picklist or lookup.
// The recorder stores the option click with `<MASKED>` as its name and text, no locator, and the combobox it belongs to
// (`optionOf`). The event below has that shape; the values in it are invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { masking } from '../shared/dual.js';
import { describeEvent } from '../shared/steps.js';
import { formatSteps } from '../background/prompts/testcases.js';
import { formatAutomationStep } from '../background/prompts/automation.js';
import { locatorHint } from '../shared/locator-hints.js';
import { groundingEvidence, groundLocator } from '../shared/grounding.js';
import { canEditValue } from '../shared/step-edit.js';

const MASKED = masking.MASKED;
const maskedOption = {
  id: 'e1', type: 'click', ts: 1, url: 'https://x.lightning.force.com/lightning/r/Case/500Hn00000AbCdEIAV/edit', frame: { isTop: true }, framePath: [],
  masked: true, optionOf: { role: 'combobox', name: 'Secret Question' },
  target: { tag: 'div', role: 'option', accessibleName: MASKED, label: '', ariaLabel: '', placeholder: '', title: '', text: MASKED, name: '', id: '', testAttributes: {}, selectionName: 'sfdc:RecordField.Case.Secret_Question__c', customAncestors: [], inputType: '', checkState: '', visible: true, shadowPath: [], candidates: [], masked: true },
};

test('SEC-02 decision 124 isSensitiveField also reads the field API name', () => {
  assert.equal(masking.isSensitiveField({ label: 'Hint', apiName: 'Security_Token__c' }), true);
  assert.equal(masking.isSensitiveField({ label: 'Hint', apiName: 'Hint__c' }), false);
  assert.equal(masking.isSensitiveField({ label: 'Stage', apiName: 'StageName' }), false);
});

test('SEC-02 decision 124 a masked option says which field it was chosen in, with <MASKED> as the value', () => {
  assert.equal(describeEvent(maskedOption), 'Click option "<MASKED>" in combobox "Secret Question"');
  // Without optionOf (every event recorded before decision 124, and every option that is not masked): as before.
  const plain = { ...maskedOption, masked: undefined, optionOf: undefined, target: { ...maskedOption.target, accessibleName: 'Low', text: 'Low', masked: undefined } };
  assert.equal(describeEvent(plain), 'Click option "Low"');
});

test('SEC-02 decision 124 GEN-01 the test case prompt has the step with no locator and "(value masked)"', () => {
  assert.equal(formatSteps([maskedOption]), '1. Click option "<MASKED>" in combobox "Secret Question" (value masked)');
});

test('SEC-02 decision 124 AUTO-06 AUTO-07 a masked option gets no locator in any framework, only a gap that says why', () => {
  for (const [framework, language] of [['playwright', 'TypeScript'], ['selenium', 'Java']]) {
    const h = locatorHint(maskedOption, framework, language);
    assert.equal(h.code, '');
    assert.deepEqual(h.gaps, ['The chosen option is masked (SEC-02), so no locator was kept for it: every locator of the option would contain its value. Choose the option from test data and add its locator by hand.']);
    const step = formatAutomationStep(maskedOption, 3, framework, language, {});
    assert.doesNotMatch(step.text, /locator:/);
    assert.match(step.text, /^3\. Click option "<MASKED>" in combobox "Secret Question" \(value masked\)\n {3}GAP: The chosen option is masked \(SEC-02\)/);
    assert.deepEqual(step.gaps, [`Step 3 (option "<MASKED>"): ${h.gaps[0]}`]);
  }
});

test('SEC-02 decision 124 GRD-02 a locator built from <MASKED> is not grounded by the masked step', () => {
  const ev = groundingEvidence({ steps: [maskedOption], framework: 'playwright', language: 'TypeScript' });
  const v = groundLocator({ id: 'L1', strategy: 'role', value: 'option', name: MASKED, framePath: [], shadowPath: [], usedIn: [], steps: [1] }, ev);
  assert.equal(v.verdict, 'ungrounded');
  const t = groundLocator({ id: 'L2', strategy: 'text', value: MASKED, framePath: [], shadowPath: [], usedIn: [], steps: [1] }, ev);
  assert.equal(t.verdict, 'ungrounded');
});

test('SEC-02 decision 124 REC-07 the step editor cannot edit a masked option', () => {
  assert.equal(canEditValue(maskedOption), false);
});
