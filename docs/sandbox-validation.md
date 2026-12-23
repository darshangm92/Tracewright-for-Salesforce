# Real-org validation pass (Phases 1 to 5)

One runbook for everything that is still unverified on a real Salesforce org, with a real Groq key, a scratch org and
a real Xray Cloud tenant. Phases 1 to 3 are functionally accepted on the fixtures, Phase 4 is complete on fixtures, and
Phase 5 is built on fixtures; **release acceptance waits for this pass** (owner, 2026-12-04 and 2026-12-05). It merges
the manual checklists of the Phase 1 to Phase 5 reports (section 7 of each; the owner's private working documents) into one ordered session, so
the org is set up once.

### Minimum coverage (owner, Phase 4 review)

The pass must cover at least the following. Each item points to the lines that check it.

| Area | Lines |
|---|---|
| Groq connectivity, streaming, usage reporting, prices and budget behavior with a real key | A (Test key, A9), F, H1 to H3 |
| Review and regeneration with the configured generating and reviewing models | H4, H5 |
| Salesforce login handling and Frontdoor execution | B, G |
| CPQ and Revenue Cloud selectors, including A15 to A17 | C, D, E |
| Locator verification and Fix with AI on actual recorded pages | H9 |
| Execution of representative generated scripts | G, H7 |
| Data files with negative, formula-like, quoted, comma-containing and multiline values | H8 |
| Phase 5: screenshots, errors and tabs on real Lightning pages; a bug report from them | I1 to I4 |
| Phase 5 Done-when: a data tree plan imports into a scratch org without errors; cleanup removes only those records | I5, I6 |
| Phase 5: one real Xray Cloud import with the recorded mapping (decision 43) | I7 |
| One real Zephyr Scale Cloud import with the preset as exported (decision 139) | I9 (passed 2026-12-22) |

Results go back into the phase reports (pass or fail per line). Every failed selector is fixed in
`shared/sf-config.js` (or, without a code change, in **Settings > Salesforce selector config**), then marked with a
dated CONFIRMED note.

### Results so far

**2026-12-12, Developer Edition org with CPQ, Sales Console app** (host `*.develop.lightning.force.com`; test
opportunity and its primary quote Q-03960). Method: the live DOM was read in Chrome with the browser's native
`querySelectorAll`, the way a content script sees it. The Tracewright side panel was not used, so these are
selector-level results: the checkbox lines below stay open until the same steps are recorded with Tracewright. Details
and markup notes: the owner's private findings report of 2026-12-12 (Developer Edition org with CPQ). Config changes: `shared/sf-config.js`, notes marked
"CONFIRMED 2026-12-12".

| Assumption / area | Result |
|---|---|
| A1 record fields and context | **Pass.** `sfdc:RecordField.` rows (Details tab only), field label, value, edit button, `abbr.slds-required`, record name, app name, Path stage (first selector), quick actions, related lists. |
| A2 unstable ids | **Pass.** Every edit-form id (`input-NNN`, `combobox-input-NNN`, `combobox-button-NNN`, `checkbox-NNN`) is caught. |
| A6 org type | **Pass, by host only** (`.develop.` gives Developer). The panel badge was not checked. |
| A13 errors | **Pass.** Field error "Complete this field."; page error `records-record-edit-error` ("We hit a snag"). `.pageLevelErrors` matched nothing (kept as a fallback). |
| A13 toasts | Partial: `.forceToastMessage` and `.slds-theme--success` match; `.slds-notify_toast` and `.slds-theme_success` do not (config reordered). An inline-edit save shows no toast; the Edit dialog save does. |
| A3 spinner | **Pass.** Both selectors, about 40 ms on save. |
| A15 date picker | **Pass.** `.slds-datepicker` inside `lightning-calendar`; each field wrapper holds the picker and `input[name="CloseDate"]`. |
| A16 on Opportunity Products | **Not testable** in this org: an Aura `table[role=grid]` with no inline edit (no pencil, double-click does nothing) and no Product Code column. |
| A4, A5, A16, A17 CPQ line editor | Checked on Q-03960, including the Solar Controller Hub bundle (Configure Products) and Reconfigure Line. The editor runs at `/apex/sb` on the `--sbqq.` Visualforce host and uses **native shadow DOM** (about 312 shadow roots). Toolbar, line actions, grid, Product Selection and Configure Products selectors were updated in config, and the recorder now walks open shadow roots (`content/interactions.js`). |
| Amend (section D) | **Not captured:** the amendment quote's line editor throws a CPQ error (`processQuoteLines`) in this org. |
| E Revenue Cloud (A12) | **Not available** in this org. |

Console caveats (Sales Console): hidden workspace tabs stay in the DOM, so selectors must count visible matches only;
`context.activeTab`'s first visible match is the workspace tab, not the record subtab; the `h1` fallback of
`context.recordName` returns the app name. Noted in `shared/sf-config.js`.

Still open: B, F to L, and every line above that needs the side panel (recording the same steps with Tracewright).

## What you need

- A **CPQ-enabled** sandbox or Developer Edition org, with at least one opportunity, one CPQ quote with two or more
  lines, one bundle product, and one contract you can amend. A Revenue Cloud Advanced org, if you have one.
- A real Groq API key.
- The Salesforce CLI, logged in to the org (`sf org login web --alias <alias>`).
- For scripts: Node 20 or later with `npx playwright install chromium`; Java 17 or later with Maven for Selenium Java.
- About two hours.

## When something fails: what to capture

For a wrong or missing step, a wrong row key, or a missed CPQ action:

1. Right-click the element, **Inspect**, then in DevTools right-click the node, **Copy > Copy outerHTML**. For the
   Quote Line Editor, copy the row (`role=row` or `tr`, or the custom element that holds one line) and the toolbar.
2. Replace customer data (names, amounts, emails) with placeholders. Keep tag names, attributes and classes.
3. Paste it into the phase report under the failed line, with the step text Tracewright showed.
4. For frames: note the iframe's `src` host and path. For shadow DOM: note the host element names.

## Session

### A. Setup and org detection (Phase 1: A6, A9)

- [ ] Load unpacked; the side panel opens from the toolbar icon.
- [ ] Settings: save the key; **Test key** shows "Key works (N models)"; **Refresh model list** lists the default
      models (A9). Check the prices on Groq's pricing page and mark them verified in Settings.
- [ ] The badge shows Sandbox or Developer; a production host shows "Production (blocked)" (A6).

### B. Login path (Phase 2: A14, AUTO-05)

- [ ] Sign out, start recording on the org's My Domain login page, sign in, then open an opportunity. The Record tab
      tags the login steps "login, not sent" (A14). Then repeat on `test.salesforce.com`.
- [ ] Run `sf org open --url-only --target-org <alias>` and keep the URL for `SF_FRONTDOOR_URL` (scripts, step F).

### C. Lightning record pages (Phase 1: A1, A2; Phase 2: A3, A13; Phase 3: A15, A16)

- [ ] Record an Opportunity edit: Edit, change Stage, Amount and Close Date (use the calendar), Save. No locator uses
      an `input-123` or `12:34;a` style id (A2); record it twice and compare. The Close Date is one "Pick date" step,
      with no separate calendar-icon click (A15, decision 28).
- [ ] The Context tab shows object, record id, record name, app and Path stage; the snapshot lists fields with API
      names (A1).
- [ ] Save shows a spinner duration and the success toast with its variant (A3, A13). A validation error shows a page
      error and a field error. Turn on assert mode, Alt+click the Stage value, add "Text equals".
- [ ] Inline-edit a quantity in an Opportunity Products related list (the pencil): one grid edit with the product code
      as row key; Escape on a second edit records nothing (A16).

### D. CPQ Quote Line Editor (Phase 1: A4; Phase 3: A4, A5, A16, A17)

- [ ] Open Edit Lines: the page type is `cpq-line-editor` (A4); the Context tab shows "Detected: CPQ".
- [ ] Change a quantity and an additional discount, then Calculate and Quick Save. Each edit is one
      `Edit "<column>" of line "<product code>" from ... to ...` step; the buttons show as "CPQ: Calculate" and
      "CPQ: Quick Save" (A5, A16). If a line shows "row N" instead of a product code, capture a row (see above).
- [ ] Add Products: search, tick a product, Select. These steps carry the Product Selection screen (A17).
- [ ] Add a bundle: on Configure Products, tick an option, change an attribute, Save (A17).
- [ ] Amend a contract and change a quantity on the amendment quote (delta line).
- [ ] Reconfigure a line from its line actions: the step shows "CPQ: Reconfigure Line" (A5).

### E. Revenue Cloud Advanced (Phase 3: A12), if available

- [ ] Open a quote in the Transaction Line Editor and change a quantity: one grid edit; the Context tab shows
      "Detected: Revenue Cloud" (A12). If not, set the product by hand and capture the grid's markup.

### F. Generation with a real Groq key (Phases 1 to 3)

- [ ] Import `sf sobject describe --sobject Opportunity --target-org <alias> --json` on the Context tab (A8). The
      fields you edited are marked "observed" (decision 27). Add a user story with two criteria and the running user.
- [ ] Generate 15 cases with the default model: valid cases or warnings that explain why not; boundary cases use the
      metadata values (for example the name length); the RTM shows coverage; "Generate cases for uncovered criteria"
      fills a gap. Repeat once with `openai/gpt-oss-20b` and once with the qwen model.
- [ ] Download CSV, TXT, MD, Gherkin and RTM. The CSV opens in Excel with multi-line cells; a value starting with `=`
      is text. Import one `.feature` file into your BDD tool.
- [ ] Save the CPQ recording to the library, export `.json`, clear, import, open: the story and running user come
      back.

### G. Scripts run against the org (Phase 2; Phase 3 grid steps)

- [ ] Select 2 cases and generate a script for each of the 9 framework and language pairs: gaps listed, each gap a
      TODO, native filenames.
- [ ] Run the Playwright TypeScript and Selenium Java scripts with `SF_FRONTDOOR_URL` set. Record pass or fail and
      every locator that failed (A7).
- [ ] From the CPQ recording, generate Playwright TypeScript and Selenium Java: the row-scoped locators find the right
      line and cell in the Quote Line Editor.
- [ ] Load the matching sample from `e2e/reference-scripts/` as a reference and generate again: same structure, and
      "Deviations from reference" lists differences. Run each sample; add a dated CONFIRMED note to each locator that
      works.
- [ ] Switch "Generate scripts with" to "Original values (local only)": placeholders become the real values.

### H. Quality features with a real key and org (Phase 4: A9, A10; AUTO-08 on real markup)

Lines are numbered H1 to H9 for the table above.

- [ ] **H1** Generate 25 cases: three batches, one after the other, with live progress (characters, cases). Note whether the
      answer streamed (Results > calls) and whether the usage looks real (A10: `usage` or `x_groq.usage`). If a model
      refuses streaming with JSON mode, the run still succeeds and later runs do not stream for that model.
- [ ] **H2** Prices (A9): compare each row of Settings > Pricing with Groq's pricing page for the models you use, and
      compare the cost the Results tab shows for one run with the Groq console's usage for that call.
- [ ] **H3** Budget (decisions 34 and 37): set a per-run cap of $0.001 and generate: the "Over budget" dialog appears.
      Switch to "Block": the run is blocked. Remove the price row of the model: "Cost cannot be checked" appears once
      for a 25-case (batched) run, not once per batch, and the cost shows "unknown". Clear the caps: the same model
      runs without a question, the estimate says "Cost unknown (price unavailable for this model)", and the history
      entry shows the model, the call count, tokens and "cost unknown".
- [ ] **H4** Review the suite: the reviewer is gpt-oss-20b for a gpt-oss-120b run (and gpt-oss-120b for a run made
      with another model). Scores and findings make sense; Apply fix on the lowest case; accept the diff. Edit a case
      by hand; its score shows "before your edit".
- [ ] **H5** Regenerate one case with a note, using the run's generating model: the diff shows the change; accept it,
      then regenerate another and reject it.
- [ ] **H6** Open an older run from Run history, compare two runs, rename one.
- [ ] **H7** Generate page-object scripts and a data-driven script (Playwright TypeScript) for cases with the same
      steps; run them against the org.
- [ ] **H8** Data file values (decision 35): write cases whose test data hold `-5 discount`, `=SUM(A1)`, a value with
      double quotes, `Acme, Inc.` and a two-line description, all with the same steps. Generate a data-driven script
      (Playwright TypeScript, and Selenium Java for the CSV form). The data file holds each value exactly, with no `'`
      prefix, and the test types exactly that value. The data file card says "test data" and "Not protected for
      spreadsheet apps". The test case CSV export of the same cases still prefixes `=SUM(A1)` and `-5 discount`.
- [ ] **H9** On the recorded page, **Verify locators**: record each result. Highlight one in the Quote Line Editor
      frame. Break one locator by hand in a test copy, Fix with AI, and accept only if it passes. Run Verify from a
      different page: the locators report "Wrong page" and the panel says to open the recorded page (decision 36).
      Note any locator that the verifier and Playwright judge differently (A1, A3, A7).

### I. Evidence and tools (Phase 5: decisions 38 to 43)

You also need: a **scratch org** (`sf org create scratch --definition-file config/project-scratch-def.json --alias tw-scratch`,
or any scratch org with Accounts and Opportunities), and a **Jira Cloud** project with **Xray Cloud** where you may
import tests (I9: Zephyr Scale Cloud). Lines are numbered I1 to I9 for the table above.

- [ ] **I1** Screenshots (decisions 38, 39): turn **Screenshots** on. The panel explains why it needs access to all
      sites before Chrome asks. Allow it. Record a Lightning record edit with a password-like or sensitive field
      (or "Mask all typed values" on): each step gets a thumbnail; the masked field is black in the full image; the
      toast and page are visible. Note how many steps say "no screenshot" and why (rate, hidden tab).
- [ ] **I2** Permission removed: in `chrome://extensions` > Tracewright > Site access, switch to "On specific sites"
      (or remove "all sites") while recording. The Record tab shows "Screenshots are paused"; recording continues;
      no new screenshots appear until you turn Screenshots on again.
- [ ] **I3** Errors: with **Capture errors** on, trigger a validation error and, if you can, a failing request (for
      example a Visualforce page or an Apex action that throws). The console and network errors appear as steps;
      their URLs have no query string. Note any Lightning console noise that should be filtered.
- [ ] **I4** Bug report: pick the steps around the failure, keep two screenshots and the errors, describe what went
      wrong, Draft bug report. The steps match the step list word for word; the expected result is marked "needs
      confirmation" when your description did not say it. Edit, review, download `.md`, `.txt` and a screenshot.
- [ ] **I5** Data setup (decision 40): import `sf sobject describe` for Account and Opportunity on the Context tab
      (from the scratch org), generate cases, then **Plan test data** with "Original values" chosen. Save every file
      in one folder and run `sf data import tree --plan plan.json --target-org tw-scratch`. It imports without errors
      (the phase's Done-when). Record any field the checks let through that Salesforce rejected.
- [ ] **I6** Cleanup: run `sf apex run --file cleanup.apex --target-org tw-scratch`; only the records named with the
      run alias are deleted (query them before and after). Then run `setup.apex` instead of the tree import and clean
      up again. For a CPQ recording, check the CPQ note is in the files.
      **Org check (decision 45, A18):** run `sf data query --query "SELECT IsSandbox, OrganizationType FROM Organization"`
      in the scratch org, a sandbox, a Developer Edition org and, read-only, a production org; record the values. In a
      Developer Edition org, `setup.apex` runs; if you have a production org you may test against, run only
      `cleanup.apex` there (it deletes nothing that matches) and confirm it stops with "Tracewright data setup refused".
      With an allowlisted Production recording, Plan test data produces files labeled "not executable through
      Tracewright" with no run commands, and the Data setup log shows the refusal.
- [ ] **I7** Xray Cloud (decisions 43, 44): give one case test data and a step that start with `=`, `+`, `-` and `@`, one
      with double quotes, one with a comma and one with two lines. Results > Download for > **Xray Cloud (Test Case
      Importer)**; the warning appears first. In Xray, Test Case Importer > CSV, map the columns as the mapping guide
      says (Issue Id, Summary, Test Type are required) and import. Every value arrives exactly as written (no `'`
      prefix, nothing evaluated). Each case becomes one Manual test with its steps. Record the mapping that worked (and any column that
      had to change, such as Priority values or the Labels delimiter) in the owner's private Phase 5 report, section 7; the
      profile is then marked tenant-confirmed.
- [ ] **I8** Model comparison with a real key: compare gpt-oss-120b and gpt-oss-20b; the judge is qwen (or the model you
      choose); the costs and the judge scores look plausible.
- [x] **I9** Zephyr Scale Cloud (decision 139): with the same kinds of values as I7, Results > Download for > **Zephyr
      Scale**. In Zephyr Scale, Test Cases > More > Import from File > Excel CSV; keep the headers as exported. Every
      column maps by itself; each case becomes one test case with its steps (a row with an empty Name is a further
      step); the folders are created; labels split on the comma; every value arrives exactly as written. In the Data
      Mapping step, Medium has no match in the default priorities and maps to Normal.
      **Passed 2026-12-22** on Jira Cloud: three cases (3, 4 and 1 steps) imported with no mapping changed, values
      starting with `=`, `+`, `-` and `@`, quotes, a comma and two-line cells exact, Medium mapped to Normal. Zephyr
      Scale Data Center and Zephyr Squad were not checked.

### J. Phase 6: zip export and local model (decisions 48 to 50; A20)

You also need: [Ollama](https://ollama.com) installed on the test computer, and one small chat model
(`ollama pull llama3.2:3b`, or any model you prefer). Ollama listens on `http://127.0.0.1:11434` by default.

- [ ] **J1** Origin, default Ollama (A20): Settings > Local model (Ollama) > turn on, keep `http://localhost:11434/v1`,
      **Refresh local models**: your model is listed (embedding models are not). **Test local model**: the error says
      Ollama refused the request (HTTP 403) and shows `OLLAMA_ORIGINS=chrome-extension://<id>` with this extension's
      id (compare with `chrome://extensions`). Confirm from a terminal that the server, not the extension, refuses:
      `curl -i -X POST -H "Origin: chrome-extension://<id>" -H "Content-Type: application/json" -d "{}" http://127.0.0.1:11434/v1/chat/completions`
      gives `403`.
- [ ] **J2** Allow exactly this extension: set `OLLAMA_ORIGINS` to the value shown (the Settings section says how per
      system), restart Ollama, **Test local model**: "Ollama answered". The same curl with another id
      (`chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`) still gives `403`.
- [ ] **J3** Generate with the local model on a sandbox recording (Generate > Model > `<model> (local, Ollama)`), 5 cases,
      with a per-run budget cap set: no budget question, the estimate reads "$0.00 (local model)", no Groq key needed
      (remove it first if you can). Note how many cases pass validation and any JSON repair warnings for that model.
      Settings > Usage this month shows "Local model calls" apart from Groq. If you start Ollama with `OLLAMA_DEBUG=1`,
      its log shows placeholders such as `<EMAIL_1>`, never the real values.
- [ ] **J4** Every other operation once with the local model: Review suite (choose another local model or keep Automatic,
      which picks a Groq model; the generating model itself is refused, owner decision 55), Regenerate, Generate scripts, Fix with AI, Draft bug report, Plan test
      data, and a comparison of the local model against a Groq model with a Groq judge. Record which ones a small local
      model fails (usually JSON shape) and the message shown.
- [ ] **J5** Fail closed: type `http://<your LAN IP>:11434/v1` and Save URL: refused, not saved. Optional: type
      `http://[::1]:11434/v1`; Chrome asks for access to `[::1]` first. Default Ollama listens on IPv4 only, so the test
      then says it could not reach Ollama unless you started Ollama with `OLLAMA_HOST=[::1]:11434`.
- [ ] **J6** Zip export: generate page-object scripts with data-driven on, **Download all as .zip**, and open the archive
      with your system's own tool (Windows Explorer, macOS Archive Utility). The folders match the paths, the files
      match the cards, `README.txt` lists the gaps, and the data file opened in a code editor keeps values such as
      `-5 discount` exactly. Run the spec from the extracted folder as in line G.

### K. Phase 7, Release 7.1: first run and workflow clarity (decisions 55, 58 to 64)

Use a **new Chrome profile** for K1 to K4, then your usual profile for K5.

- [ ] **K1** Ready line (UX-01, decision 58): with no recording, on a sandbox or Developer record page the Record tab
      reads "Ready to record · Sandbox org · <host>" (or Developer); on a production page it shows the blocked message
      and no ready line; on a non-Salesforce site (for example a news site) it shows the "not on a Salesforce host"
      message, never "Ready". No empty bordered band above Start recording in any of them.
- [ ] **K2** Getting started (UX-02, decisions 59, 60), new profile: the card shows; step 1 ticks on the sandbox page;
      step 2 after a stopped recording of 3 steps or more; step 3 after saving the key (or with only a local model
      ready); step 4 after one generation. Clear the recording: step 2 stays ticked. Dismiss, close and reopen the side
      panel, restart Chrome: the card stays hidden; Settings > Help > Show getting started brings it back with the ticks.
- [ ] **K3** Existing user (decision 60): load this version over a profile that already has recordings or runs (reload
      the unpacked extension): the card does not appear by itself; Settings > Help shows it, with no step ticked that
      you did not do since.
- [ ] **K4** Key rejected (UX-04, decision 62) with a real Groq account: save a revoked or mistyped key, **Test key**:
      the pill turns red, "Key rejected". Save the right key: "Groq key: saved". If you meet a rate limit or a network
      failure (for example offline), the pill does not change.
- [ ] **K5** Width (UX-05, decision 63): narrow Chrome's real side panel to its minimum (or 360 px) with the card
      dismissed: the status, Start or Stop recording and the first two recorded steps show without scrolling; after Stop
      the Next step bar does not cover a focused control when you Tab through the tab; nothing scrolls sideways.
- [ ] **K6** Library from the empty state (UX-06, decision 64): with a saved recording and no current one, open it from
      the "No steps yet" box; import a `.json` exported from another profile: it is added to the library and opened.
- [ ] **K7** Reviewer independence (decision 55) with real models: generate with `openai/gpt-oss-20b`, set Settings >
      Advanced > Review model to `openai/gpt-oss-20b`: the Results tab refuses with the reason and offers only other
      models. With Ollama (section J), generate with `local:<model>` and choose the same model with or without its
      `:latest` tag: refused.

### L. More model providers (decision 65, LLM-13; A21)

You need a real key for each provider you test; each line is independent, so test only the providers you use. Never
paste a key into a test file, screenshot or report.

- [ ] **L1** Permission (SEC-05): Settings > API keys, choose Anthropic (Claude), paste the key, **Save key**: Chrome
      asks for access to `api.anthropic.com` only. Deny: the key is not saved and the message says why. Allow: "Key
      saved. Key works (N models)." and, with no Groq key, the default model becomes a Claude model. Repeat for OpenAI
      (`api.openai.com`), Google Gemini (`generativelanguage.googleapis.com`) and OpenRouter (`openrouter.ai`).
      `chrome://extensions` > Details > Site access lists exactly the hosts you allowed.
- [ ] **L2** Generation (A21) with each provider: on a sandbox recording, generate 10 cases with one model of each
      provider (for example `claude-sonnet-5-5`, a GPT model, a Gemini Flash model, and one OpenRouter model). Each
      run finishes, the live counter rises while streaming, and Settings > Usage counts the calls. Note any provider
      that fails and its exact message (no key in it).
- [ ] **L3** Truncation and limits: set Max output tokens to 600 and generate 15 cases with a Claude model: the
      truncation message appears and complete cases are kept. Reset the value.
- [ ] **L4** Rejected key (decision 62): save a mistyped key for one provider, **Test key**: the pill reads "Key
      rejected" and Settings names that provider; Groq's state does not change. For Gemini this is an HTTP 400 from
      Google, not 401.
- [ ] **L5** Reviewer (decisions 55, 65): generate with a Claude model, then **Review** with Review model on Automatic:
      another Claude model reviews; choosing the generating model is refused.
- [ ] **L6** Remove a key: **Remove key** for one provider: its models leave the pickers and Chrome no longer lists its
      host under Site access.
- [ ] **L7** Encryption: encrypt one provider's key with a passphrase, restart Chrome: the pill reads "<Provider> key:
      locked"; generation with that provider asks to unlock; other providers' keys still work.

### M. Names of required fields (AUTO-08; A22)

About five minutes, read only: nothing is typed or saved. It decides which name generated Playwright scripts need, so
please note exactly what the browser shows, also when there is no asterisk.

**Result 2026-12-17** (Developer Edition org with CPQ, standard navigation, English; markup read by a browser agent, nothing
saved): the marker of Opportunity Name and Close Date has `aria-hidden="true"`; the marker of Stage has not, but the
button has `aria-label="Stage"`; Account Name and Amount have no marker. By the rules for accessible names that gives names
**without** an asterisk. Later the same day the names Chrome itself computes were read in DevTools for these five fields:
no asterisk in any of them, and the extension's own names and roles were the same (M1 and M4).

This covers **five fields of one dialog on one Developer Edition org**, three of them required. It does not show that no
required field anywhere has an asterisk in its name; on another org or dialog, run the lines again. M2 was answered from
the markup only, M3 is open.

- [x] **M1** (five fields, one org) Names the browser computes. On an Opportunity list, click **New**. For each field below, right-click the
      input > **Inspect**, then run `getAccessibleName($0)` and `getAccessibleRole($0)` in the DevTools **Console** and copy
      both, character for character (the **Accessibility** tab shows the same). On another org also copy the field's
      `<label>` markup (right-click the label in the Elements panel > Copy > Copy outerHTML).

      | Field | Why | Name | Role |
      |---|---|---|---|
      | Opportunity Name | required text field | `Opportunity Name` | `textbox` |
      | Close Date | required, date picker | `Close Date` | `textbox` |
      | Stage | required combobox (a button) | `Stage` | `combobox` |
      | Account Name | optional lookup, for comparison | `Account Name` | `combobox` |
      | Amount | optional number, for comparison | `Amount` | `spinbutton` |

- [ ] **M2** The same for a list view cell (a plain text column such as Stage): Name and Role, `cell` or `gridcell`.
      From the markup (2026-12-17): all 14 Stage cells are `td` with their own `role="gridcell"`. The names and roles
      Chrome computes for them were not read.
- [ ] **M3** With CPQ: the same for one required field on the Edit Quote page, and for a Quantity cell in the line editor.
- [x] **M4** (five fields, one org: names and roles compared in the console; the **Verify locators** button itself was not
      used there) Verify locators on that page agrees: a role locator with the name from M1 gives one visible match; with the
      label text alone it gives a match only when M1 showed that text as the name.

## After the pass

1. Record each result in its phase report.
2. Send the captured markup for every failure; the selectors are fixed in `shared/sf-config.js` with dated notes, the
   fixtures are updated to match, and the tests are re-run.
3. Release acceptance for Phases 1 to 5 follows when every line passes or has an accepted workaround.
