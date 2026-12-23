// AUTO-01, AUTO-02, owner decisions 98 and 137: without a reference script, the automation prompt keeps generated code to
// the language's standard library and the framework setup, and reads environment variables without a package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRAMEWORKS } from '../shared/constants.js';
import { sfConfig } from '../shared/dual.js';
import { buildAutomationPrompt } from '../background/prompts/automation.js';

const PAIRS = Object.entries(FRAMEWORKS).flatMap(([fw, f]) => f.languages.map((l) => [fw, l]));
const ENV = { TypeScript: 'process.env', JavaScript: 'process.env', Python: 'os.environ', Java: 'System.getenv', 'C#': 'Environment.GetEnvironmentVariable' };
const prompt = (framework, language, reference) => buildAutomationPrompt({ framework, language, cases: [], events: [], context: null, reference, loginStrategy: 'frontdoor', sfConfig }).system;
const libraryLines = (system) => system.split('\n').filter((l) => /owner decision 137/.test(l));

test('decision 137: without a reference, every pair limits imports and names its own environment call', () => {
  for (const [fw, lang] of PAIRS) {
    const lines = libraryLines(prompt(fw, lang));
    assert.equal(lines.length, 1, `${fw} ${lang}`);
    assert.match(lines[0], new RegExp(`only the ${lang.replace('#', '\\#')} standard library and the libraries of the setup above`), `${fw} ${lang}`);
    assert.ok(lines[0].includes(ENV[lang]), `${fw} ${lang}: ${ENV[lang]}`);
    for (const other of new Set(Object.values(ENV))) if (other !== ENV[lang]) assert.ok(!lines[0].includes(other), `${fw} ${lang}: not ${other}`);
    assert.match(lines[0], /never load a \.env file or add a package for one/, `${fw} ${lang}`);
  }
});

test('decision 137: the line sits under the no-reference conventions and is absent with a reference script', () => {
  for (const [fw, lang] of PAIRS) {
    const system = prompt(fw, lang);
    const conventions = system.indexOf('# Conventions (AUTO-01, no reference script)');
    const login = system.indexOf('# Login (AUTO-05)');
    const at = system.indexOf(libraryLines(system)[0]);
    assert.ok(conventions >= 0 && conventions < at && at < login, `${fw} ${lang}`);
    assert.deepEqual(libraryLines(prompt(fw, lang, "import 'dotenv/config';")), [], `${fw} ${lang} with a reference`);
  }
});
