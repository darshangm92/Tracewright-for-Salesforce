// Owner decision 117: fixtures with the markup of a real org. They stand next to test-pages/, which is the baseline of
// the archived benchmark and is not changed.
//
// Two kinds of markup are on these pages, and every block says which it is:
// - SEEN: read on one Developer Edition org with CPQ, in English, on 2026-12-12 and 2026-12-17, and sanitized. Other
//   orgs, releases and languages can differ.
// - FILLED IN: not read on the org. It is here only so that a journey can be finished, mostly copied from test-pages/.
//   Nothing may be concluded about Salesforce from it.
// A mark covers what its comment names and nothing around it (owner decision 118). What has no mark is FILLED IN.
// Lightning's synthetic shadow is not imitated: an extension's content script sees that markup as plain DOM.
// The org's page also had 6 native shadow roots outside the dialog, none inside it. They are not imitated: which elements
// hold them was not read.
// A form that no org has shown does not belong here; put it in the test that needs it, marked as invented.
(function () {
  'use strict';
  const app = document.getElementById('app');
  const overlay = document.getElementById('overlay');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Generated ids. SEEN: their shape (input-569, combobox-button-583, help-message-569), once. FILLED IN: new numbers on
  // every load, never repeated on one page.
  let lastId = 500 + Math.floor(Math.random() * 300);
  const nextId = () => { lastId += 1 + Math.floor(Math.random() * 7); return lastId; };

  const NEW_ID = '006Hn00000QrStUIAZ';
  const STAGES = ['Prospecting', 'Qualification', 'Needs Analysis', 'Proposal', 'Closed Won', 'Closed Lost'];
  const ACCOUNTS = ['Acme Corp', 'Acme Industries', 'Globex', 'Initech'];
  const records = {};
  for (let i = 1; i <= 14; i++) {
    records[`006Hn00000Row${String(i).padStart(2, '0')}IAV`] = { name: `Sample deal ${i}`, account: ACCOUNTS[i % 4], closeDate: `12/${String(i + 10)}/2026`, stage: STAGES[i % 6], amount: String(i * 1000) };
  }

  function navigate(path) {
    history.pushState({}, '', path);
    route();
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-nav]');
    if (!a) return;
    e.preventDefault();
    navigate(a.getAttribute('href'));
  });
  window.addEventListener('popstate', route);

  /**
   * SEEN: .forceToastMessage with .slds-theme--success (double dash) and .toastMessage. FILLED IN: the wording, slds-notify,
   * role="status", and how the three classes are nested.
   */
  function toast(text) {
    const t = document.createElement('div');
    t.className = 'forceToastMessage';
    t.innerHTML = `<div class="slds-notify slds-theme--success" role="status"><span class="toastMessage">${esc(text)}</span></div>`;
    document.getElementById('toasts').appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  /** SEEN: lightning-spinner while saving, for about 40 ms. FILLED IN: the longer time here. */
  function withSpinner(ms) {
    return new Promise((resolve) => {
      const s = document.createElement('lightning-spinner');
      document.getElementById('spinner-host').appendChild(s);
      setTimeout(() => { s.remove(); resolve(); }, ms);
    });
  }

  // ---------------------------------------------------------------- list view
  const COLUMNS = [['Opportunity Name', 'name'], ['Account Name', 'account'], ['Stage', 'stage'], ['Close Date', 'closeDate']];

  /**
   * SEEN: th[role=columnheader] with the column as aria-label and no height; 1x1 range inputs "<column> column width" for
   * these four columns; 14 Stage cells, each a td[role=gridcell]. Nothing else on the org's page was labelled "Amount".
   * FILLED IN: the table's own role and name (role=grid was read on a related list, not here), that there are no other
   * columns and their order, where the range inputs stand and their limits, the role of the other cells, the link, and
   * the New button.
   */
  function listView() {
    app.innerHTML = `
      <div class="slds-page-header"><h1><span class="slds-page-header__title">Recently Viewed</span></h1>
        <a href="/lightning/o/Opportunity/new?count=1&amp;useRecordTypeCheck=1" data-nav role="button" title="New">New</a></div>
      <div class="width-inputs">${COLUMNS.map(([c]) => `<input type="range" min="50" max="1000" aria-label="${c} column width">`).join('')}</div>
      <table role="grid" aria-label="Recently Viewed"><thead><tr>${COLUMNS.map(([c]) => `<th role="columnheader" aria-label="${c}" scope="col"><span>${c}</span></th>`).join('')}</tr></thead>
      <tbody>${Object.entries(records).map(([id, r]) => `<tr>${COLUMNS.map(([, k]) => `<td role="gridcell">${k === 'name' ? `<a href="/lightning/r/Opportunity/${id}/view" data-nav>${esc(r.name)}</a>` : esc(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  // ---------------------------------------------------------------- form fields
  /** SEEN: the marker of a required field. lightning-input and the date field hide it, lightning-combobox does not. */
  const marker = (hidden) => `<abbr class="slds-required"${hidden ? ' aria-hidden="true"' : ''} title="required">*</abbr>`;

  /**
   * SEEN: the wrappers of one field in the New Opportunity dialog: records-record-layout-item with field-label, the
   * div[role=listitem] with data-target-selection-name (all 27 layout fields have one), and a span. Simplified: the org has
   * more hosts between them (records-record-layout-row, records-record-layout-base-input with data-input-element-id,
   * records-record-picklist, sfa-input-* and others), which are left out here.
   * FILLED IN: the span's class on every field but Opportunity Name and Stage (Stage: check B, 2026-12-18), and all of it
   * for Case.
   */
  const item = (object, api, label, inner) => `<records-record-layout-item field-label="${label}">
      <div role="listitem" data-target-selection-name="sfdc:RecordField.${object}.${api}"><span class="test-id__field-value">${inner}</span></div></records-record-layout-item>`;

  /**
   * SEEN: label and input of Opportunity Name and Amount. No aria-label; a required field has the native attribute, not
   * aria-required. FILLED IN: the two lightning- hosts around Amount (they were read for Opportunity Name).
   */
  function textField(object, api, label, { required = false, role = '', max = '' } = {}) {
    const n = nextId();
    return item(object, api, label, `<lightning-input><lightning-primitive-input-simple>
      <label class="slds-form-element__label slds-no-flex" for="input-${n}" part="label">${required ? marker(true) : ''}${label}</label>
      <div class="slds-form-element__control"><input class="slds-input" part="input" id="input-${n}" name="${api}" type="text"${max ? ` maxlength="${max}"` : ''}${role ? ` role="${role}" inputmode="decimal" step="any"` : ''}${required ? ' required' : ''} aria-describedby="help-message-${n}"></div>
      </lightning-primitive-input-simple></lightning-input>`);
  }

  /**
   * SEEN: Close Date with its label, input and button; no placeholder. The picker (.slds-datepicker) opens in
   * lightning-calendar. FILLED IN: the button's icon, the place of the calendar, the days and their roles.
   */
  function dateField(object, api, label) {
    const n = nextId();
    return item(object, api, label, `<lightning-input><lightning-datepicker><div role="group">
      <label class="slds-form-element__label" for="input-${n}" part="label">${marker(true)}${label}</label>
      <input class="slds-input" type="text" id="input-${n}" part="input" name="${api}" required autocomplete="off" aria-describedby="fmt-text-${n}">
      <button class="slds-button slds-button_icon" title="Select a date for ${label}" type="button">&#128197;</button>
      <lightning-calendar></lightning-calendar></div></lightning-datepicker></lightning-input>`);
  }

  /**
   * SEEN: Stage: its label and button, the field's name as the button's aria-label, and a hidden 0x0 listbox with the same
   * aria-label. Case Status and Case Origin: only that the marker is not hidden and that the button has such an aria-label.
   * SEEN on 2026-12-18 (check B, owner decision 127), for Stage: the closed list is inside the field's wrapper,
   * display:none, visibility:hidden, 0x0 (app.css); it holds no option before the list is first opened and keeps its
   * options after it is closed; the wrapper holds no input, select or textarea and one .test-id__field-value.
   * FILLED IN: everything else of the two Case fields, copied from Stage; the options' texts and their number (the org's
   * Stage list kept 11, this one has 6); the open list. Not imitated: on the org the wrapper's text grew from 15 to 42
   * characters after the list was opened and closed, from something that was not read.
   */
  const listValues = {}; // listbox id -> its options, put into the list when it is first opened
  function picklist(object, api, label, values, { required = false } = {}) {
    const n = nextId();
    listValues[`dropdown-element-${n}`] = values;
    return item(object, api, label, `<lightning-combobox>
      <label class="slds-form-element__label" part="label" for="combobox-button-${n}">${required ? marker(false) : ''}${label}</label>
      <lightning-base-combobox><button class="slds-combobox__input slds-input_faux" id="combobox-button-${n}" type="button" role="combobox" aria-expanded="false" aria-haspopup="listbox" aria-label="${label}"${required ? ' aria-required="true"' : ''} aria-disabled="false" data-value="--None--" aria-controls="dropdown-element-${n}" aria-describedby="help-text-${n}">--None--</button>
      <div id="dropdown-element-${n}" role="listbox" aria-label="${label}"></div></lightning-base-combobox></lightning-combobox>`);
  }

  /**
   * SEEN: Account Name: an input of role combobox, aria-label next to a label, placeholder, and a hidden 0x0 listbox with the
   * same aria-label; on 2026-12-18 (check C, decision 127) that closed list was display:none. FILLED IN: what the list
   * holds, and the rest of how it is closed (app.css, copied from Stage).
   */
  function lookup(object, api, label, placeholder) {
    const n = nextId();
    return item(object, api, label, `<lightning-lookup>
      <label class="slds-form-element__label" data-main-label="" for="combobox-input-${n}" id="input-${nextId()}">${label}</label>
      <lightning-base-combobox><input class="slds-combobox__input slds-input" id="combobox-input-${n}" type="text" role="combobox" aria-expanded="false" aria-haspopup="listbox" autocomplete="off" data-value="" placeholder="${placeholder}" maxlength="255" aria-disabled="false" aria-autocomplete="list" aria-label="${label}" part="input" aria-controls="dropdown-element-${n}">
      <div id="dropdown-element-${n}" role="listbox" aria-label="${label}"></div></lightning-base-combobox></lightning-lookup>`);
  }

  /**
   * SEEN: the New Opportunity dialog element and its attributes, an h2 with the same text, and div.slds-form[role=list].
   * FILLED IN: the same for New Case, the footer and its buttons, the place of the page errors, the order of the fields, and
   * that only five of the 27 are here.
   */
  function dialog(title, fields) {
    overlay.innerHTML = `<div class="panel slds-modal slds-fade-in-open" role="dialog" aria-label="${title}" aria-modal="true">
      <h2>${title}</h2><div class="page-errors"></div>
      <div class="slds-form" role="list">${fields.join('')}</div>
      <footer><button type="button" name="CancelEdit">Cancel</button><button type="button" name="SaveAndNew">Save &amp; New</button><button type="button" name="SaveEdit">Save</button></footer></div>`;
    const box = overlay.firstElementChild;
    const open = (control, list, yes) => { list.classList.toggle('open', yes); control.setAttribute('aria-expanded', String(yes)); };
    box.querySelectorAll('button[role=combobox]').forEach((b) => {
      const list = b.nextElementSibling;
      b.addEventListener('click', () => {
        // SEEN (check B): empty until it is first opened, then the options stay.
        if (!list.children.length) list.innerHTML = (listValues[list.id] || []).map((v) => `<div role="option" data-value="${v}"><span>${v}</span></div>`).join('');
        open(b, list, !list.classList.contains('open'));
      });
      list.addEventListener('click', (e) => {
        const o = e.target.closest('[role=option]');
        if (!o) return;
        b.textContent = o.dataset.value;
        b.dataset.value = o.dataset.value;
        open(b, list, false);
      });
    });
    box.querySelectorAll('input[role=combobox]').forEach((inp) => {
      const list = inp.nextElementSibling;
      inp.addEventListener('input', () => {
        const hits = inp.value ? ACCOUNTS.filter((a) => a.toLowerCase().includes(inp.value.toLowerCase())) : [];
        list.innerHTML = hits.map((a) => `<div role="option" data-value="${esc(a)}"><span title="${esc(a)}">${esc(a)}</span></div>`).join('');
        open(inp, list, hits.length > 0);
      });
      list.addEventListener('click', (e) => {
        const o = e.target.closest('[role=option]');
        if (!o) return;
        inp.value = o.dataset.value;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        open(inp, list, false);
      });
    });
    box.querySelectorAll('lightning-datepicker').forEach((dp) => {
      const input = dp.querySelector('input');
      const cal = dp.querySelector('lightning-calendar');
      dp.querySelector('button').addEventListener('click', () => {
        cal.innerHTML = cal.firstChild ? '' : `<div class="slds-datepicker" role="grid" aria-label="December 2026">${Array.from({ length: 31 }, (_, i) => `<button type="button" role="gridcell" data-day="${i + 1}">${i + 1}</button>`).join('')}</div>`;
      });
      cal.addEventListener('click', (e) => {
        const d = e.target.closest('[data-day]');
        if (!d) return;
        input.value = `12/${d.dataset.day.padStart(2, '0')}/2026`;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        cal.innerHTML = '';
      });
    });
    box.querySelector('[name=CancelEdit]').addEventListener('click', () => navigate('/lightning/o/Opportunity/list?filterName=Recent'));
    return box;
  }

  /**
   * SEEN: "Complete this field." in .slds-has-error .slds-form-element__help, and records-record-edit-error with "We hit a
   * snag". FILLED IN: role="alert", the second sentence, and where both stand.
   */
  function showErrors(box, input) {
    const el = input.closest('lightning-input');
    el.classList.add('slds-has-error');
    el.insertAdjacentHTML('beforeend', `<div class="slds-form-element__help" id="help-message-${nextId()}">Complete this field.</div>`);
    box.querySelector('.page-errors').innerHTML = '<records-record-edit-error role="alert">We hit a snag. Review the errors on this page.</records-record-edit-error>';
  }

  // ---------------------------------------------------------------- New Opportunity, over its list view
  function newOpportunity() {
    listView();
    const box = dialog('New Opportunity', [
      textField('Opportunity', 'Name', 'Opportunity Name', { required: true, max: '120' }),
      lookup('Opportunity', 'AccountId', 'Account Name', 'Search Accounts...'),
      dateField('Opportunity', 'CloseDate', 'Close Date'),
      picklist('Opportunity', 'StageName', 'Stage', STAGES, { required: true }),
      textField('Opportunity', 'Amount', 'Amount', { role: 'spinbutton' }),
    ]);
    const get = (name) => box.querySelector(`input[name="${name}"]`);
    box.querySelector('[name=SaveEdit]').addEventListener('click', async () => {
      box.querySelectorAll('.slds-has-error').forEach((e) => { e.classList.remove('slds-has-error'); e.querySelector('.slds-form-element__help').remove(); });
      box.querySelector('.page-errors').innerHTML = '';
      await withSpinner(500);
      const name = get('Name').value.trim();
      // FILLED IN: only an empty name is refused, so that a short journey can be saved. The org refuses the others too.
      if (!name) return showErrors(box, get('Name'));
      records[NEW_ID] = { name, account: box.querySelector('input[role=combobox]').value, closeDate: get('CloseDate').value, stage: box.querySelector('button[role=combobox]').dataset.value, amount: get('Amount').value };
      toast(`Opportunity "${name}" was created.`);
      navigate(`/lightning/r/Opportunity/${NEW_ID}/view`);
    });
  }

  /** SEEN: Status and Case Origin, as far as picklist() says. FILLED IN: the rest of this dialog. Saving does nothing. */
  function newCase() {
    app.innerHTML = '<div class="slds-page-header"><h1><span class="slds-page-header__title">Cases</span></h1></div>';
    dialog('New Case', [
      picklist('Case', 'Status', 'Status', ['New', 'Working', 'Closed'], { required: true }),
      picklist('Case', 'Origin', 'Case Origin', ['Phone', 'Email', 'Web'], { required: true }),
    ]);
  }

  // ---------------------------------------------------------------- record page
  /**
   * SEEN: the highlights title, the field rows with data-target-selection-name and field-label, their label, value and edit
   * button. FILLED IN: the choice and order of the fields, the h1, role=listitem, lightning-formatted-text, the tab list.
   */
  function recordView(id) {
    const r = records[id];
    if (!r) { app.innerHTML = '<p>Record not found.</p>'; return; }
    const row = (api, label, value) => `<records-record-layout-item field-label="${label}"><div role="listitem" data-target-selection-name="sfdc:RecordField.Opportunity.${api}">
      <span class="test-id__field-label">${label}</span> <span class="test-id__field-value"><lightning-formatted-text>${esc(value)}</lightning-formatted-text></span>
      <button class="inline-edit-trigger" title="Edit ${label}" type="button">&#9998;</button></div></records-record-layout-item>`;
    app.innerHTML = `
      <records-highlights2><div class="slds-page-header"><h1><span class="slds-page-header__title">${esc(r.name)}</span></h1></div></records-highlights2>
      <div role="tablist"><a role="tab" aria-selected="true" href="#details">Details</a></div>
      <div role="list">${row('Name', 'Opportunity Name', r.name)}${row('AccountId', 'Account Name', r.account)}${row('CloseDate', 'Close Date', r.closeDate)}${row('StageName', 'Stage', r.stage)}${row('Amount', 'Amount', r.amount)}</div>`;
  }

  function route() {
    overlay.innerHTML = '';
    const p = location.pathname;
    const m = /^\/lightning\/r\/Opportunity\/([A-Za-z0-9]{15,18})\/view/.exec(p);
    if (m) return recordView(m[1]);
    if (/^\/lightning\/o\/Opportunity\/new/.test(p)) return newOpportunity();
    if (/^\/lightning\/o\/Case\/new/.test(p)) return newCase();
    return listView();
  }
  route();
})();
