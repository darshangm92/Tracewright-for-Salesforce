import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateTokens, expectedOutputTokens, outputCapFor, priceFor, costUsd, estimateRun, addUsage, monthKey, formatUsd } from '../background/llm/usage.js';
import { DEFAULT_OUTPUT_CAPS, DEFAULT_PRICING } from '../shared/constants.js';

test('LLM-08 input tokens are characters / 4, rounded up', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('abcde'), 2);
});

test('LLM-08 expected output grows with the case count and detail', () => {
  assert.ok(expectedOutputTokens(10, 'detailed') > expectedOutputTokens(10, 'standard'));
  assert.ok(expectedOutputTokens(20) > expectedOutputTokens(10));
});

test('LLM-03 output caps: 65,536 for gpt-oss, 16,384 for qwen, fallback otherwise', () => {
  assert.equal(outputCapFor('openai/gpt-oss-120b', DEFAULT_OUTPUT_CAPS), 65536);
  assert.equal(outputCapFor('qwen/qwen3.8-27b', DEFAULT_OUTPUT_CAPS), 16384);
  assert.equal(outputCapFor('meta/other', DEFAULT_OUTPUT_CAPS), 8192);
  assert.equal(outputCapFor('x', [{ pattern: '(', cap: 1 }]), 8192, 'invalid pattern skipped');
});

test('LLM-09 cost from the pricing table, unknown models have no price', () => {
  const p = priceFor('openai/gpt-oss-120b', DEFAULT_PRICING);
  assert.equal(costUsd(1_000_000, 1_000_000, p), 1.04);
  assert.equal(priceFor('nope', DEFAULT_PRICING), null);
  assert.equal(costUsd(1, 1, null), null);
});

test('LLM-08 estimate warns above the per-model tokens-per-minute limit', () => {
  const base = { system: 'x'.repeat(400), user: 'y'.repeat(4000), cases: 10, detail: 'standard', model: 'openai/gpt-oss-20b', pricing: DEFAULT_PRICING };
  const e = estimateRun({ ...base, tpmLimits: { 'openai/gpt-oss-20b': 3000 } });
  assert.equal(e.inputTokens, 1100);
  assert.equal(e.outputTokens, 4200);
  assert.equal(e.tpmWarning, true);
  assert.equal(e.priceVerified, false);
  assert.equal(estimateRun({ ...base, tpmLimits: {} }).tpmWarning, false);
});

test('LLM-09 running monthly totals', () => {
  const at = new Date(2026, 11, 3);
  let t = addUsage(undefined, { model: 'm', inputTokens: 100, outputTokens: 50, reasoningTokens: 10, durationMs: 5, costUsd: 0.01, at });
  t = addUsage(t, { model: 'm', inputTokens: 1, outputTokens: 1, reasoningTokens: 0, durationMs: 5, costUsd: null, at });
  const m = t.months[monthKey(at)];
  assert.deepEqual(m, { calls: 2, inputTokens: 101, outputTokens: 51, reasoningTokens: 10, costUsd: 0.01, unpricedCalls: 1 });
  assert.equal(monthKey(at), '2026-12');
  assert.equal(formatUsd(0.004), '<$0.01');
  assert.equal(formatUsd(1.234), '$1.23');
  assert.equal(formatUsd(null), 'unknown');
});
