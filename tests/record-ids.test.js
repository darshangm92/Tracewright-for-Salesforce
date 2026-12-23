// Owner decision 97: hardcoded IDs of records the recorded journey created. Positive cases follow the four findings of
// the D93 run; negative cases are prerequisite records, look-alikes, comments and documentation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordIdEvidence, findRecordIds, recordIdLines } from '../shared/record-ids.js';
import { processAutomation, applyLocatorFix, filesToMarkdown, scriptArchive, mergeRuns } from '../shared/automation.js';
import { buildAutomationRequest } from '../background/automate-input.js';
import { defaultSettings } from '../shared/settings.js';
import { sfConfig } from '../shared/dual.js';
import { loadCases } from '../tools/eval/run.mjs';

const ID = '006Hn00000XyZ12IAB';
const ORG = 'https://acme--dev.sandbox.lightning.force.com';
const rec = (o, id) => `${ORG}/lightning/r/${o}/${id}/view`;
const NEW = `${ORG}/lightning/o/Opportunity/new`;
const created = [{ id: ID, object: 'Opportunity', step: 7 }];
const at = (source, language, role) => findRecordIds(source, language, created, role).map((r) => [r.line, r.use]);
const nav = (url, fromUrl) => ({ type: 'navigate', url, ...(fromUrl ? { fromUrl } : {}) });
const click = (name, url, over) => ({ type: 'click', url, target: { role: 'button', tag: 'button', accessibleName: name, ...over } });

test('decision 97: the five create journeys of the benchmark, and the CPQ quote that existed before', () => {
  const found = Object.fromEntries(loadCases().map((c) => { const e = recordIdEvidence(c.recording.events, sfConfig); return [c.id, [e.created.map((r) => r.id), e.existing.map((r) => r.id)]]; }));
  assert.deepEqual(found, {
    'assert-check': [[ID], []], 'cpq-line-editor': [[], ['a0x000000000001AAA']], 'date-pick': [[ID], []], 'new-opportunity': [[ID], []],
    'related-list-new': [[ID], []], 'tab-switch': [[], []], upload: [[], []], 'validation-error': [[ID], []],
  });
});

test('decision 159: the success message stored before the navigation step does not hide that the record was created', () => {
  const ids = (events) => { const e = recordIdEvidence(events, sfConfig); return [e.created.map((r) => r.id), e.existing.map((r) => r.id)]; };
  const view = rec('Opportunity', ID);
  const LIST = `${ORG}/lightning/o/Opportunity/list`;
  const toast = (url, over) => ({ type: 'observe', kind: 'toast', variant: 'success', text: 'Opportunity "Acme" was created.', url, frame: { isTop: true }, ...over });
  assert.deepEqual(ids([nav(NEW), click('Save', NEW), toast(view), nav(view, NEW)]), [[ID], []], 'message first');
  assert.deepEqual(ids([nav(NEW), click('Save', NEW), nav(view, NEW), toast(view)]), [[ID], []], 'navigation first');
  assert.deepEqual(ids([nav(NEW), click('Save', NEW), toast(view)]), [[ID], []], 'recording stopped before the navigation was stored');
  // The same rules as for a navigation: opened by a link, from a list, another object, or no action on the New page.
  assert.deepEqual(ids([nav(NEW), click('Old deal', NEW, { role: 'link', tag: 'a' }), toast(view), nav(view, NEW)]), [[], [ID]]);
  assert.deepEqual(ids([nav(LIST), click('Open', LIST), toast(view), nav(view, LIST)]), [[], [ID]]);
  assert.deepEqual(ids([nav(`${ORG}/lightning/o/Quote/new`), click('Save', `${ORG}/lightning/o/Quote/new`), toast(view), nav(view, `${ORG}/lightning/o/Quote/new`)]), [[], [ID]]);
  assert.deepEqual(ids([nav(NEW), toast(view), nav(view, NEW)]), [[], [ID]]);
  // A frame that shows another record is not a navigation of the page; neither is a tab that opened nothing.
  assert.deepEqual(ids([nav(NEW), click('Save', NEW), toast(view, { frame: { isTop: false } })]), [[], [ID]]);
  assert.deepEqual(ids([click('Save', view), toast(view)]), [[], [ID]]);
  // Two tabs: the New page and the Save of the other tab do not count.
  assert.deepEqual(ids([{ ...nav(NEW), tab: 0 }, { ...click('Save', NEW), tab: 0 }, { ...nav(LIST), tab: 1 }, { ...toast(view), tab: 1 }]), [[], [ID]]);
});

test('decision 159 decisions 97 and 100: with the message first, the ID is not sent and a script that holds it is blocked', () => {
  const view = rec('Opportunity', ID);
  const target = { role: 'button', tag: 'button', accessibleName: 'Save', candidates: [] };
  const events = [nav(NEW), { ...click('Save', NEW), target }, { type: 'observe', kind: 'toast', variant: 'success', text: 'Opportunity "Acme" was created.', url: view }, nav(view, NEW)].map((e, i) => ({ id: `e${i}`, framePath: [], ...e }));
  const recording = { id: 'r', org: { orgType: 'Sandbox' }, events, snapshots: [] };
  const s = defaultSettings();
  const req = buildAutomationRequest(s, recording, { recordingId: 'r', testCases: [{ id: 'TC-001', title: 'x', steps: [] }] }, ['TC-001']);
  assert.ok(!req.user.includes(ID.slice(0, 15)));
  assert.match(req.user, /<NEW_OPPORTUNITY_ID_1>/);
  assert.deepEqual(req.recordIds.created.map((r) => r.id), [ID]);
});

test('decision 97: a record the recording only opened is a prerequisite', () => {
  const ids = (events) => { const e = recordIdEvidence(events, sfConfig); return [e.created.length, e.existing.length]; };
  // Opened by its URL, from a list, and edited: never created.
  assert.deepEqual(ids([nav(rec('Opportunity', ID)), click('Edit', rec('Opportunity', ID)), click('Save', rec('Opportunity', ID))]), [0, 1]);
  assert.deepEqual(ids([nav(`${ORG}/lightning/o/Opportunity/list`), click('Acme', `${ORG}/lightning/o/Opportunity/list`, { role: 'link', tag: 'a' }), nav(rec('Opportunity', ID), `${ORG}/lightning/o/Opportunity/list`)]), [0, 1]);
  // New is opened and left again: back on a record that was there before, or on one behind a link.
  assert.deepEqual(ids([nav(rec('Opportunity', ID)), nav(NEW, rec('Opportunity', ID)), click('Cancel', NEW), nav(rec('Opportunity', ID), NEW)]), [0, 1]);
  assert.deepEqual(ids([nav(NEW), click('Old deal', NEW, { role: 'link', tag: 'a' }), nav(rec('Opportunity', ID), NEW)]), [0, 1]);
  // Saving a new Quote leads back to the Opportunity it belongs to.
  assert.deepEqual(ids([nav(`${ORG}/lightning/o/Quote/new`), click('Save', `${ORG}/lightning/o/Quote/new`), nav(rec('Opportunity', ID), `${ORG}/lightning/o/Quote/new`)]), [0, 1]);
  // The New page without any action on it.
  assert.deepEqual(ids([nav(NEW), nav(rec('Opportunity', ID), NEW)]), [0, 1]);
  // Created on the New page, and created in a dialog whose message names the record the tester opens.
  assert.deepEqual(ids([nav(NEW), click('Save', NEW), nav(rec('Opportunity', ID), NEW)]), [1, 0]);
  const home = `${ORG}/lightning/page/home`;
  const toast = (text) => ({ type: 'observe', kind: 'toast', variant: 'success', text, url: home });
  assert.deepEqual(ids([nav(home), click('Save', home), toast('Contact "Ann Lee" was created.'), click('Ann Lee', home, { role: 'link', tag: 'a' }), nav(rec('Contact', '003Hn00000AbC12IAB'), home)]), [1, 0]);
  assert.deepEqual(ids([nav(home), click('Save', home), toast('Contact "Ann Lee" was created.'), click('Bob Ray', home, { role: 'link', tag: 'a' }), nav(rec('Contact', '003Hn00000AbC12IAB'), home)]), [0, 1]);
});

test('decision 97: the four D93 findings: navigation in Java and both Python scripts, an assertion in C#', () => {
  assert.deepEqual(at(`class A {\n  void tc002() {\n    driver.get(System.getenv("SF_FRONTDOOR_URL") + "/lightning/r/Opportunity/${ID}/view");\n  }\n}\n`, 'Java'), [[3, 'navigation']]);
  assert.deepEqual(at(`def test_tc_002(page):\n    page.goto("http://localhost:4310/lightning/r/Opportunity/${ID}/view")\n`, 'Python'), [[2, 'navigation']]);
  assert.deepEqual(at(`def test_tc_002(driver):\n    driver.get(f"{frontdoor}/lightning/r/Opportunity/${ID}/view")\n`, 'Python'), [[2, 'navigation']]);
  assert.deepEqual(at(`class A\n{\n  async Task T()\n  {\n    await Expect(Page).ToHaveURLAsync(new Regex(@"/lightning/r/Opportunity/${ID}/view"));\n  }\n}\n`, 'C#'), [[5, 'assertion']]);
});

test('decision 97: selectors, references, data files, joined texts, regular expressions and the 15 character form', () => {
  const short = ID.slice(0, 15);
  assert.deepEqual(at(`await page.locator('[data-recordid="${ID}"]').click();\n`, 'TypeScript'), [[1, 'selector']]);
  assert.deepEqual(at(`WebElement e = visibleUnique(driver,\n    By.cssSelector("[data-row-key-value='${short}']"));\n`, 'Java'), [[2, 'selector']]);
  assert.deepEqual(at(`const recordId = '${ID}';\nconst url = \`/lightning/r/\${recordId}/view\`;\n`, 'JavaScript'), [[1, 'reference']]);
  assert.deepEqual(at(`const id = '006Hn00000' +\n  'XyZ12IAB';\n`, 'TypeScript'), [[1, 'reference']]);
  assert.deepEqual(at(`await expect(page).toHaveURL(/\\/Opportunity\\/${ID}\\/view/);\n`, 'TypeScript'), [[1, 'assertion']]);
  assert.deepEqual(at(`await page.goto(\n  \`\${base}/lightning/r/Opportunity/${short}/view\`,\n);\n`, 'TypeScript'), [[2, 'navigation']]);
  assert.deepEqual(at(`[\n  { "caseId": "TC-001", "id": "${ID}" }\n]`, 'JSON', 'data'), [[2, 'test data']]);
  assert.deepEqual(at(`caseId,id\nTC-001,${ID}\n`, '', 'data'), [[2, 'test data']]);
});

test('decision 97: no finding for look-alikes, comments, documentation, or other records', () => {
  const none = [
    ['await page.goto("/lightning/r/Opportunity/006Hn00000AbC99IAB/view"); // another record', 'TypeScript'],
    ['const token = "abcdefghijklmno"; const sha = "a1b2c3d4e5f6a7b8c9"; const t = "Opportunity006Hn0";', 'JavaScript'],
    [`const longer = "x${ID}"; const more = "${ID}9"; const lower = "${ID.toLowerCase()}";`, 'JavaScript'],
    [`// recorded: /lightning/r/Opportunity/${ID}/view\n/* ${ID} */\nconst a = 1; // ${ID}\n`, 'TypeScript'],
    [`def test_a(page):\n    """Recorded on ${ID}."""\n    # ${ID}\n    page.goto(url)  # ${ID}\n`, 'Python'],
    ['await expect(page).toHaveURL(/\\/lightning\\/r\\/Opportunity\\/\\w{15,18}\\/view/);', 'TypeScript'],
  ];
  for (const [s, l] of none) assert.deepEqual(at(s, l), [], s);
  assert.deepEqual(findRecordIds(`driver.get("${rec('Opportunity', ID)}")`, 'Python', []), [], 'nothing created: nothing to flag');
});

const JAVA = `class OpportunityTests {\n  @Test void tc001() {\n    driver.get(BASE + "/lightning/r/Opportunity/${ID}/view");\n    visibleUnique(driver, By.cssSelector("#save")).click();\n  }\n}\n`;
const answer = (content, gaps = []) => ({ framework: 'selenium', language: 'Java', files: [{ path: 'tests/OpportunityTests.java', role: 'spec', content }, { path: 'tests/Other.java', role: 'setup', content: 'class Other { }\n' }], locators: [{ id: 'L1', strategy: 'css', value: '#save', usedIn: ['tests/OpportunityTests.java'] }], gaps });
const OPTS = { framework: 'selenium', language: 'Java', caseIds: ['TC-001'], recordIds: { created, existing: [] } };

test('decision 97 in the pipeline: the code is kept, the script is marked, every export says what to do', () => {
  const run = { ...processAutomation(answer(JAVA, ['A value is missing.']), OPTS), ...{ framework: 'selenium', language: 'Java', caseIds: ['TC-001'] } };
  const [f, other] = run.files;
  assert.ok(f.content.endsWith(JAVA), 'the source is not changed');
  assert.deepEqual(f.recordIds, [{ id: ID, object: 'Opportunity', step: 7, line: 6, use: 'navigation' }], 'the line of the file the user gets, below the TODO lines');
  assert.ok(f.content.split('\n')[5].includes(ID));
  assert.ok(!other.recordIds);
  const line = recordIdLines(run.files)[0];
  assert.match(line, /^OpportunityTests\.java line 6 \(navigation\): hardcoded ID 006Hn00000XyZ12IAB of the Opportunity record that was created while recording \(step 7\)\. A new run creates another record\. Let the test create the record/);
  assert.equal((line.match(/[a-zA-Z0-9]{15,18}(?![a-zA-Z0-9])/g) || []).filter((x) => /\d/.test(x)).length, 1, 'no other ID is proposed');
  assert.match(filesToMarkdown(run, run.files), /## Correct before running\n\n- OpportunityTests\.java line 6/);
  assert.match(scriptArchive(run, run.files).readme, /Correct before running\n- OpportunityTests\.java line 6/);
  // A follow-up run keeps the findings of the first; a locator fix looks again.
  assert.equal(recordIdLines(mergeRuns(run, { ...run, files: [other] }).files).length, 1);
  const fixed = applyLocatorFix(run, { locatorId: 'L1', locator: { id: 'L1', strategy: 'css', value: '#s' }, oldCode: `"/lightning/r/Opportunity/${ID}/view"`, newCode: 'recordPath' });
  assert.ok(fixed.ok && !fixed.run.files[0].recordIds, 'gone once the code no longer has the ID');
  // Runs without the evidence (older callers) are not judged.
  assert.ok(!processAutomation(answer(JAVA), { ...OPTS, recordIds: undefined }).files[0].recordIds);
});

test('decision 97 with decision 96: found in a file that was escaped twice, on the line of the recovered copy', () => {
  const run = processAutomation(answer(JAVA.replace(/\n/g, '\\n')), OPTS);
  assert.deepEqual(run.files[0].recordIds.map((r) => [r.line, r.use]), [[3, 'navigation']]);
  assert.match(recordIdLines(run.files)[0], /line 3 \(line of the readable text\) \(navigation\)/);
});

test('decision 97: the request carries the evidence, and none of it reaches the model', () => {
  const c = loadCases(['date-pick'])[0];
  const s = defaultSettings();
  const req = buildAutomationRequest(s, c.recording, { id: 'r', testCases: [{ id: 'TC-001', title: 'x', steps: [], expectedResult: '' }], maskMap: [], recordingId: c.recording.id }, ['TC-001']);
  assert.deepEqual(req.recordIds.created.map((r) => [r.id, r.step]), [[ID, 7]]);
  assert.doesNotMatch(req.system + req.user, /saved on the New/);
});
