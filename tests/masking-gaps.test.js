// SEC-02 / REC-14 / owner decision 131: a grid row is never named by a value that is masked. The pure choice of a row key
// skips a column that is sensitive, or a cell that holds a typed value while "Mask all typed values" is on; the row index
// is the last resort, and a masked placeholder is never a row name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interactions as I, masking as M } from '../shared/dual.js';

const cfg = { rowKeyColumns: ['Product Code', 'Account Number'], rowLabelColumns: ['Product Name', 'Name'] };

test('REC-14 SEC-02 decision 131 chooseRowKey: a sensitive key column is skipped for the label column, then the row index', () => {
  const cells = [{ header: 'Account Number', field: 'Acct__c', text: '00123456' }, { header: 'Name', field: 'Name', text: 'Acme' }];
  // Before decision 131 (no masking rule): the account number names the row.
  assert.equal(I.chooseRowKey(cells, '3', cfg).rowKey, '00123456');
  const sensitive = (c) => M.isSensitiveField({ label: c.header, name: c.field });
  assert.deepEqual(I.chooseRowKey(cells, '3', cfg, sensitive), { rowKey: 'Acme', rowKeyFrom: 'column', rowKeyColumn: 'Name', rowLabel: '' });
  assert.deepEqual(I.chooseRowKey(cells, '3', cfg, () => true), { rowKey: 'row 3', rowKeyFrom: 'aria-rowindex', rowKeyColumn: '', rowLabel: '' });
  assert.deepEqual(I.chooseRowKey(cells, null, cfg, () => true), { rowKey: '', rowKeyFrom: '', rowKeyColumn: '', rowLabel: '' });
});

test('REC-14 SEC-02 decision 131 chooseRowKey: under "Mask all typed values" a typed cell names no row; a read-only one still does', () => {
  const cells = [{ header: 'Product Code', field: 'SBQQ__ProductCode__c', text: 'WID-200' }, { header: 'Product Name', field: 'SBQQ__ProductName__c', text: 'Typed Name', editable: true }];
  const typed = (c) => !!c.editable;
  assert.deepEqual(I.chooseRowKey(cells, '2', cfg, typed), { rowKey: 'WID-200', rowKeyFrom: 'column', rowKeyColumn: 'Product Code', rowLabel: '' });
  // Without the option the label is kept as before.
  assert.equal(I.chooseRowKey(cells, '2', cfg).rowLabel, 'Typed Name');
  // A placeholder is never a row name.
  assert.notEqual(I.chooseRowKey([{ header: 'Product Code', text: M.MASKED }], '4', cfg).rowKey, M.MASKED);
});

test('SEC-02 GRD-02 decision 131 a locator that holds <MASKED> anywhere is not grounded, not only one that is <MASKED>', async () => {
  const { groundingEvidence, groundLocator } = await import('../shared/grounding.js');
  const step = {
    type: 'click', url: 'https://x.lightning.force.com/lightning/o/Opportunity/new', framePath: [],
    target: { tag: 'button', role: 'combobox', accessibleName: 'Region <MASKED>', text: M.MASKED, masked: true, shadowPath: [],
      candidates: [{ strategy: 'css', value: 'button[data-value="<MASKED>"]', css: 'button[data-value="<MASKED>"]', score: 20, matchCount: 1, totalCount: 1 }] },
  };
  const ev = groundingEvidence({ steps: [step], framework: 'playwright', language: 'TypeScript' });
  const at = { framePath: [], shadowPath: [], usedIn: [], steps: [1] };
  for (const loc of [{ strategy: 'role', value: 'combobox', name: 'Region <MASKED>' }, { strategy: 'css', value: 'button[data-value="<MASKED>"]' }, { strategy: 'text', value: 'Region <MASKED>' }]) {
    assert.equal(groundLocator({ id: 'L', ...loc, ...at }, ev).verdict, 'ungrounded', JSON.stringify(loc));
  }
});
