// Owner decision 96: files escaped twice are found one by one, read back only when there is one safe way, checked by
// the language's own parser, and never put in place of the original. Nothing generated is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverSource, hasEscapedBreaks, sourceLanguage } from '../shared/source-recovery.js';
import { scanSource } from '../shared/source-lexer.js';
import { processAutomation, filesToMarkdown, scriptArchive, filesForMode, applyLocatorFix } from '../shared/automation.js';
import { checkFiles, parseSources, readiness } from '../tools/eval/syntax.js';

// One correct file per language with what a blanket unescape destroys: inner quotes, "\n" in a text, a regular
// expression, a Windows path.
const SOURCES = {
  Python: 'import re\n\n# A comment, it\'s fine\ndef test_tc_001(page):\n    """Doc text."""\n    page.locator("[data-testid=\\"save\\"]").click()\n    assert re.search(r"\\d+\\s", "a 1 ")\n    path = "C:\\\\new\\\\table"\n    text = \'two\\nlines\'\n',
  JavaScript: "const { test } = require('@playwright/test');\n// it's a comment\ntest('TC-001', async ({ page }) => {\n  const re = /\\d+\\/\"x\"\\n/;\n  const p = \"C:\\\\new\\\\table\";\n  const t = `a \\n ${p.replace(/\"/g, '\\\\\"')} b`;\n  await page.locator(\"[data-testid=\\\"save\\\"]\").click();\n  const half = 4 / 2;\n});\n",
  TypeScript: "import { test } from '@playwright/test';\n/* block */\ntest('TC-001', async ({ page }) => {\n  const p: string = \"C:\\\\temp\";\n  const re: RegExp = /^\\/lightning\\/r\\/\\w+$/;\n  await page.locator(\"[title=\\\"New\\\"]\").click();\n});\n",
  Java: 'class OpportunityTests {\n  // it\'s a comment\n  void tc001() {\n    String css = "[data-testid=\\"save\\"]";\n    String path = "C:\\\\new\\\\table";\n    String re = "\\\\d+\\n";\n    char c = \'"\';\n  }\n}\n',
  'C#': 'public class OpportunityTests\n{\n    // it\'s a comment\n    public void Tc001()\n    {\n        var css = "[data-testid=\\"save\\"]";\n        var path = @"C:\\data\\table";\n        var quoted = @"say ""hi""";\n        var re = "\\\\d+\\n";\n        var id = $"{css} x";\n    }\n}\n',
};
const EXT = { Python: 'py', JavaScript: 'js', TypeScript: 'ts', Java: 'java', 'C#': 'cs' };

/** The model's mistake seen in every archived file: only the real line breaks are written as "\n". */
const escapeBreaks = (s) => s.replace(/\n/g, '\\n');
/** The whole file escaped once more. */
const escapeWhole = (s) => JSON.stringify(s).slice(1, -1);

for (const [language, source] of Object.entries(SOURCES)) {
  test(`decision 96 ${language}: both encodings are read back exactly, inner quotes, regular expressions and paths kept`, () => {
    assert.equal(scanSource(source, language).map((p) => source.slice(p.start, p.end)).join(''), source, 'the scan loses nothing');
    assert.ok(!scanSource(source, language).some((p) => p.open), 'every text ends');
    assert.deepEqual(recoverSource(source, language), { status: 'none' }, 'a correct file is left alone');
    const a = recoverSource(escapeBreaks(source), language);
    assert.deepEqual([a.status, a.encoding], ['candidate', 'line-breaks']);
    assert.equal(a.text, source);
    const b = recoverSource(escapeWhole(source), language);
    assert.deepEqual([b.status, b.encoding, b.text], ['candidate', 'whole-file', source]);
  });

  test(`decision 96 ${language}: the parser refuses the original, accepts the copy, and the file stays blocked`, () => {
    const raw = escapeBreaks(source);
    const path = `tests/x.${EXT[language]}`;
    const [f] = checkFiles([{ path, accepted: true, content: raw, raw }], language);
    if (f.syntax.status === 'unmeasured') return; // no tool for this language on this computer
    assert.equal(f.syntax.status, 'invalid');
    assert.deepEqual([f.recovery.status, f.recovery.syntax.status, f.recovery.validated], ['candidate', 'valid', true]);
    assert.equal(readiness([f], { requested: [], accepted: [] }).status, 'blocked');
  });
}

test('decision 96: line 43 of the D93 related-list-new file was correct; the blanket unescape broke it', () => {
  const line = '    save_btn = visible_unique(driver, (By.CSS_SELECTOR, "[data-testid=\\"save-opportunity\\"]"))';
  const source = `def test_tc_001(driver):\n    login(driver)\n    a = 1\n    b = 2\n${line}\n    assert toast == "Opportunity \\"Quote Holder\\" was created."\n`;
  const [f] = checkFiles([{ path: 'tests/test_opportunity.py', accepted: true, content: escapeBreaks(source) }], 'Python');
  assert.equal(recoverSource(escapeBreaks(source), 'Python').text.split('\n')[4], line);
  if (f.syntax.status === 'unmeasured') return;
  // The older measure keeps its meaning and its result; the guarded one is reported apart.
  assert.deepEqual([f.recovered.status, f.recoveryValidated], ['invalid', false]);
  assert.deepEqual([f.recovery.syntax.status, f.recovery.validated], ['valid', true]);
});

test('decision 96: legitimate escapes are never taken for an escaped file', () => {
  const none = [
    ['Python', 'text = "a\\nb\\nc\\nd\\ne\\nf"\n\nx = r"\\new"\n# C:\\new\\table\n'],
    ['JavaScript', 'const a = "\\n\\n\\n";\n\nconst b = /\\n/.test(a);\nconst c = `\\n`;\n'],
    ['Java', 'class A {\n  String a = "\\n\\r\\t\\n\\n\\n";\n}\n'],
    ['C#', 'class A\n{\n  string p = @"C:\\new\\road\\temp";\n}\n'],
    ['JSON', '{\n  "a": "x\\ny"\n}\n'],
    ['TypeScript', "const one = 'a\\nb';"],
  ];
  for (const [language, s] of none) assert.equal(hasEscapedBreaks(s, language), false, `${language}: ${s}`);
  // A short file counts too: the older rule needed five line breaks.
  assert.equal(hasEscapedBreaks('import os\\nx = os.getenv("A")\\n', 'Python'), true);
  assert.equal(hasEscapedBreaks('# setup\\nimport os\\n', 'Python'), true);
});

test('decision 96: what can be read in two ways, or not at all, stays unresolved', () => {
  const r = (s, l) => { const x = recoverSource(s, l); return [x.status, x.text === undefined, x.reason]; };
  // No quote says how deep the escaping goes, and the two readings differ.
  assert.deepEqual(r("const a = 'x\\\\ny';\\nconst b = 1;\\nconst c = 2;\\nconst d = 3;\\nconst e = 4;\\n", 'JavaScript'), ['ambiguous', true, 'it can be read in two ways: the whole file escaped, or only its line breaks']);
  assert.deepEqual(r('a = 1\\nb = 2\\n\nc = "3"\n', 'Python'), ['ambiguous', true, 'the file has real and escaped line breaks']);
  assert.deepEqual(r('a = "open\\nb = 2\\nc = 3\\nd = 4\\ne = 5\\n', 'Python'), ['ambiguous', true, 'a text or comment does not end']);
  assert.deepEqual(r('class A\\n{\\n  string p = @"line\\nor text";\\n  string q = "a";\\n}\\n', 'C#'), ['ambiguous', true, 'a text over several lines holds "\\n", which can be a line break or part of the text']);
  // A C# path in a verbatim text: C:\new, or a line break after C: . Nothing in the file says which.
  assert.equal(r('class A\\n{\\n  string p = @"C:\\new";\\n  string q = "a";\\n}\\n', 'C#')[0], 'ambiguous');
  assert.deepEqual(r('a,b\\n1,2\\n3,4\\n5,6\\n7,8\\n', sourceLanguage('data/x.csv', 'Java')), ['unsupported', true, 'no recovery rules for this file type']);
  // One safe reading that the parser refuses is a candidate, not a recovery.
  const [f] = checkFiles([{ path: 'x.py', accepted: true, content: 'def a(:\\n    x = "1"\\n' }], 'Python');
  if (f.syntax.status !== 'unmeasured') assert.deepEqual([f.recovery.status, f.recovery.validated], ['candidate', false]);
});

test('decision 96 JSON data files', () => {
  const s = '[\n  { "caseId": "TC-001", "path": "C:\\\\new", "note": "a\\nb" }\n]\n';
  assert.equal(recoverSource(escapeBreaks(s), 'JSON').text, s);
  assert.equal(parseSources('JSON', [recoverSource(escapeWhole(s), 'JSON').text])[0].status, 'valid');
});

const run = (content) => processAutomation({
  framework: 'playwright', language: 'Python',
  files: [{ path: 'tests/test_a.py', role: 'spec', content }, { path: 'conftest.py', role: 'setup', content: 'import pytest\n' }],
  locators: [{ id: 'L1', strategy: 'css', value: '#save', usedIn: ['tests/test_a.py'] }],
  gaps: ['The file path is missing.'],
}, { framework: 'playwright', language: 'Python', caseIds: ['TC-001'] });

test('decision 96 in the extension: each file by itself, the original kept, the copy named, nothing called checked', () => {
  const raw = escapeBreaks('def test_tc_001(page):\n    page.fill("#mail", "<EMAIL_1>")\n    page.click("#save")\n');
  const out = run(raw);
  const [bad, good] = out.files;
  assert.ok(bad.content.endsWith(raw), 'the model\'s text is kept');
  assert.equal(bad.doubleEscaped, true);
  assert.deepEqual([bad.recovery.status, bad.recovery.encoding], ['candidate', 'line-breaks']);
  assert.match(bad.recovery.text, /^# TODO: gaps reported[\s\S]*# TODO: The file path is missing\.\n\ndef test_tc_001\(page\):\n {4}page\.fill\("#mail", "<EMAIL_1>"\)\n/, 'the copy has the TODO lines too');
  assert.ok(!good.doubleEscaped && !good.recovery);
  assert.equal(out.warnings.filter((w) => /blocked\. Line breaks are written as "\\n"/.test(w)).length, 1);
  const stored = { ...out, language: 'Python', framework: 'playwright', caseIds: ['TC-001'], maskMap: [{ placeholder: '<EMAIL_1>', value: 'a@b.example', kind: 'email' }] };
  const md = filesToMarkdown(stored, stored.files);
  assert.match(md, /### Recovered copy of test_a\.py \(syntax not checked\)/);
  assert.match(md, /## Files escaped twice: blocked\n\n- test_a\.py: blocked\./);
  const zip = scriptArchive(stored, stored.files);
  assert.equal(zip.entries[0].data, bad.content, 'the archive has the original under its own name');
  assert.equal(zip.entries.find((e) => e.path === 'recovered/tests/test_a.py.txt').data, bad.recovery.text);
  assert.match(zip.readme, /Files escaped twice: blocked\n- test_a\.py: blocked/);
  assert.match(zip.readme, /the original files are unchanged\)\n- recovered\/tests\/test_a\.py\.txt/);
  assert.ok(filesForMode(stored, 'original')[0].recovery.text.includes('a@b.example'), 'the value mode applies to the copy');
  // An accepted locator fix reaches the copy as well.
  const fixed = applyLocatorFix(stored, { locatorId: 'L1', locator: { id: 'L1', strategy: 'css', value: '#save2' }, oldCode: 'page.click("#save")', newCode: 'page.click("#save2")' });
  assert.ok(fixed.ok && fixed.run.files[0].content.includes('#save2') && fixed.run.files[0].recovery.text.includes('page.click("#save2")'));
});

test('decision 96: no safe reading: the file is blocked without a copy', () => {
  const out = run('a = "open\\nb = 2\\nc = 3\\nd = 4\\ne = 5\\ntc_001 = 1\\n');
  assert.equal(out.files[0].recovery.text, undefined);
  assert.match(out.warnings.join('\n'), /could not be recovered safely: a text or comment does not end\. Generate the scripts again\./);
});
