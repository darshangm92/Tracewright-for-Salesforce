// Every Salesforce selector, URL pattern and attribute name the product relies on.
// These are STARTING VALUES (SPEC section 16). Verify on a real org before relying on them.
// Users can override any key from Settings > Salesforce selector config (JSON, deep-merged).
// Keys marked "CONFIRMED 2026-12-12" were checked on a Developer Edition org with CPQ in the Sales Console app
// (the owner's private findings report of 2026-12-12); everything else is still a starting value.
//
// Console apps (Sales Console, CONFIRMED 2026-12-12): hidden workspace tabs stay in the DOM, so a selector also
// matches elements of tabs that are not shown. Every lookup must count visible matches only (the snapshot's
// firstText/allTexts and the recorder's locator counts do).
//
// Dual script: no import/export. Runs as a classic content script and as an ES module.
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  TW.sfConfig = {
    // SF-01 Salesforce hosts (suffix match on the top frame host). A6 / section 16.
    // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): no value change.
    hostSuffixes: ['.force.com', '.salesforce.com', '.salesforce-setup.com', '.visualforce.com', '.site.com', '.my.site.com'],
    // SF-01 org type markers, evaluated in order on the top frame host. Anything else on a Salesforce host: Production.
    // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): no value change. The host contains
    // '.develop.', which gives Developer (checked by host only; the panel badge was not checked).
    orgTypeMarkers: [
      { pattern: '\\.sandbox\\.', type: 'Sandbox' },
      { pattern: '\\.develop\\.', type: 'Developer' },
      { pattern: '\\.scratch\\.', type: 'Scratch' },
      { pattern: '\\.trailblaze\\.', type: 'Trailhead' },
      { pattern: '^cs\\d+\\.', type: 'Sandbox' },
    ],

    // SF-03 URL patterns (path only). Order matters: the first match wins.
    urlPatterns: [
      { pageType: 'related-list', pattern: '^/lightning/r/([^/]+)/([a-zA-Z0-9]{15,18})/related/([^/]+)/view' },
      { pageType: 'record-edit', pattern: '^/lightning/r/([^/]+)/([a-zA-Z0-9]{15,18})/edit' },
      { pageType: 'record-view', pattern: '^/lightning/r/([^/]+)/([a-zA-Z0-9]{15,18})/view' },
      { pageType: 'list-view', pattern: '^/lightning/o/([^/]+)/list' },
      { pageType: 'new-record', pattern: '^/lightning/o/([^/]+)/new' },
      { pageType: 'object-home', pattern: '^/lightning/o/([^/]+)/home' },
      { pageType: 'custom-tab', pattern: '^/lightning/n/([^/]+)' },
      { pageType: 'home', pattern: '^/lightning/page/home' },
      { pageType: 'setup', pattern: '^/lightning/setup/([^/]+)' },
      { pageType: 'visualforce', pattern: '^/apex/([^/?#]+)' },
    ],
    // SF-03 / SF-06: Visualforce page names that are the CPQ Quote Line Editor (case-insensitive).
    // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): /apex/SBQQ__sb redirects to
    // https://<org>--sbqq.<...>.vf.force.com/apex/sb#/quote/le..., so after the redirect the namespace is only in the
    // host: 'sb' added. cpqHostMarker '--sbqq.' matches that host (no value change).
    cpqLineEditorPages: ['sbqq__sb', 'sb'],
    cpqHostMarker: '--sbqq.',

    // REC-04 unstable values (regex source strings, case-insensitive). A2 / section 16.
    // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): no value change. Every edit-form id
    // was input-NNN, combobox-input-NNN, combobox-button-NNN or checkbox-NNN, and all are caught. Text inputs carry
    // `name` = the field API name; the Stage and Type comboboxes have no `name`.
    unstablePatterns: [
      '^\\d+:\\d+;a$',            // Aura global ids
      '-\\d+$',                   // input-123, combobox-button-45, help-message-12
      '^window-\\d+',
      '\\d{3,}',                  // any run of 3+ digits
      '(?=[0-9a-f]*\\d)[0-9a-f]{8,}', // hex hashes of 8+ characters
    ],
    // REC-04 attributes ignored entirely (prefix match).
    ignoredAttributePrefixes: ['lwc-', 'data-aura-', 'data-lwc'],
    // REC-03 test attributes, in priority order.
    testAttributes: ['data-testid', 'data-test', 'data-cy', 'data-id'],
    // Owner decision 7: stable attributes the app itself sets, used as locators. CPQ puts the SBQQ field API name in
    // `field` (not data-field) on Quote Line Editor cells; configurator items use `label`; text-less line actions use
    // `name` (already a candidate) or `tooltip`.
    stableAttributes: ['field', 'label', 'tooltip'],
    stableAncestorAttributes: ['field'],
    // Owner decision 7: containers used to scope a candidate that is not unique on the page ("scope first, then
    // match"). Nearest ancestor wins; it must itself be unique among visible containers (by its name or heading).
    // Lightning keeps a hidden #auraError dialog on every page; it is excluded.
    scopeContainers: [
      '[role="dialog"]:not(#auraError)',
      '.slds-modal:not(#auraError)',
      'runtime_platform_actions-actions-ribbon',
      'records-highlights2',
      '.slds-page-header',
      'lst-related-list-single-container',
      'article',
      '.slds-card',
      '.quoteFieldsContainer',
      '.groupFieldsContainer',
      '[role="toolbar"]',
      '[role="tabpanel"]',
      'fieldset',
      'form',
    ],
    // REC-03 custom element host tag prefixes recorded as ancestors.
    customElementPrefixes: ['lightning-', 'c-', 'sb-', 'force-', 'records-', 'runtime_', 'lst-', 'one-', 'forcegenerated-'],

    // SF-05 record page fields. A1 / section 16.
    // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): no value change.
    // selectionNameAttr with recordFieldPrefix gives rows like sfdc:RecordField.Opportunity.CloseDate, but only on the
    // Details tab: on the Activity tab Details is not rendered and the attribute holds component GUIDs only.
    selectionNameAttr: 'data-target-selection-name',
    recordFieldPrefix: 'sfdc:RecordField.',
    field: {
      // CONFIRMED 2026-12-12 (label, value, editButton): no value change.
      label: ['.test-id__field-label', '.slds-form-element__label', 'label'],
      value: ['.test-id__field-value', '.slds-form-element__static', 'lightning-formatted-text', 'lightning-formatted-number'],
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): abbr.slds-required. '.required'
      // matched nothing; kept as a fallback.
      required: ['abbr.slds-required', '.required', '[aria-required="true"]', '[required]'],
      editButton: ['button[title^="Edit"]', 'button.inline-edit-trigger'],
      // SEC-02 decision 124: the wrappers that tie the list of a picklist or lookup to its combobox when no aria-controls
      // or aria-owns does (the nearest one that holds a combobox). SEEN on a Developer Edition org on 2026-12-18 (check B):
      // the closed Stage list is inside the field's data-target-selection-name wrapper. The others were SEEN around the
      // control (2026-12-12 and 2026-12-17); whether a list is inside them is NOT YET CONFIRMED.
      wrappers: ['lightning-base-combobox', 'lightning-combobox', 'lightning-lookup', '.slds-form-element', 'records-record-layout-item', '[data-target-selection-name]'],
    },

    // SF-04 context selectors.
    context: {
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): no value change. The first selector
      // matches. Console caveat: the 'h1' fallback returns the app name ("Sales Console"), the first visible h1, not
      // the record name; it is only reached when the selectors above it find nothing.
      recordName: [
        'records-highlights2 .slds-page-header__title',
        '.slds-page-header__title',
        'h1 .uiOutputText',
        'h1',
      ],
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): no value change.
      appName: ['.appName span[title]', '.slds-context-bar__app-name span', '.appName'],
      // Console caveat (2026-12-12): two visible matches; the first is the workspace tab (the record), not the record
      // subtab ("Details" came second). Not changed: the snapshot reports the workspace tab in console apps.
      activeTab: ['[role="tablist"] [role="tab"][aria-selected="true"]'],
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): the first selector ("Prospecting").
      // The aria-selected variant matched nothing; kept as a fallback.
      pathCurrent: ['.slds-path__item.slds-is-current .slds-path__title', '.slds-path__item[aria-selected="true"] .slds-path__title'],
      pathStages: ['.slds-path__item .slds-path__title'],
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console), quickActions and relatedLists: every
      // selector matches; no value change.
      quickActions: [
        'records-highlights2 button',
        '.slds-page-header button',
        'runtime_platform_actions-actions-ribbon button',
        '.forceActionsContainer button',
      ],
      relatedLists: [
        'lst-related-list-single-container .slds-card__header-title',
        '.forceRelatedListSingleContainer .slds-card__header-title',
        'article.slds-card .slds-card__header-title',
      ],
    },

    // REC-06 starting selectors (used from Phase 2). A3 / section 16.
    // The first selector in a list that matches an observed element is the one reported (and given to generated
    // scripts), so confirmed selectors come first.
    observe: {
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): '.forceToastMessage' matches (now
      // first); '.slds-notify_toast' matched nothing (kept as a fallback). An inline-edit save shows no toast at all;
      // only a save from the Edit dialog does.
      toast: ['.forceToastMessage', '.slds-notify_toast'],
      // Owner decision 15: toast variant, matched on the toast element found by `toast` or inside it. A13, verify.
      toastSelectors: {
        // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): '.slds-theme--success' (double
        // dash, now first). '.slds-theme_success' was never seen (kept as a fallback). Other variants not yet seen.
        success: ['.slds-theme--success', '.slds-theme_success'],
        error: ['.slds-theme_error', '.slds-theme--error'],
        warning: ['.slds-theme_warning', '.slds-theme--warning'],
        info: ['.slds-theme_info', '.slds-theme--info'],
      },
      // REC-06 the message inside a toast (else the toast's whole text). A13.
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): both selectors; no value change.
      toastText: ['.toastMessage', '.slds-notify__content'],
      // Owner decision 97: a success message that says a record was created (regex sources, English UI). NOT YET
      // CONFIRMED; only used together with a click on the new record's name.
      recordCreatedText: ['\\bwas created\\b'],
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): both selectors, about 40 ms on save;
      // no value change. (Inside the CPQ line editor the spinner is sf-loading-spinner / sb-loading-spinner, not added.)
      spinner: ['lightning-spinner', '.slds-spinner_container'],
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): '[role="dialog"]' and '.slds-modal'
      // match; 'section[role="dialog"]' matched nothing (kept as a fallback). Lightning keeps a hidden #auraError
      // dialog on every page, so it is excluded as in scopeContainers.
      modal: ['[role="dialog"]:not(#auraError)', '.slds-modal', 'section[role="dialog"]'],
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): "Complete this field."; no value change.
      fieldError: ['.slds-has-error .slds-form-element__help'],
      // Owner decision 15: page-level error summaries (the banner above a record form). A13.
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): records-record-edit-error ("We hit a
      // snag", now first). '.pageLevelErrors' matched nothing; kept as a fallback (the fixture's banner uses it).
      errorSummarySelectors: ['records-record-edit-error', '.pageLevelErrors'],
    },

    // REC-13 date pickers (A15): clicks inside a container collapse into one `pickDate` step when the date input of the
    // same field changes. `fields` are the wrappers that tie a picker to its input (nearest one holding both).
    // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): no value change. .slds-datepicker opens
    // inside lightning-calendar; lightning-datepicker, lightning-input and .slds-form-element each hold both the picker
    // and input[name="CloseDate"]. lightning-calendar has a 0x0 box, so never test it for visibility.
    datePicker: {
      containers: ['.slds-datepicker', 'lightning-calendar'],
      fields: ['lightning-datepicker', 'lightning-input', '.slds-form-element'],
    },

    // REC-14 grid edits (A16). NOT YET CONFIRMED (owner decision 20). Inside a grid, clicks that open a cell editor and
    // the change that follows become one `gridEdit`. Row key: the first cell whose column header (or `field`) is in
    // `rowKeyColumns`, else `aria-rowindex`. The CPQ Quote Line Editor puts the SBQQ field API name in `field`.
    // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console), CPQ Quote Line Editor: no role=grid,
    // row or gridcell and no tr, td or th. Added 'sf-standard-table' (root), 'sf-le-table-row' (row, has data-index),
    // 'div.td[field]' (cell) and 'sf-le-table-header [field]' (header). Each sits in its own open shadow root; the
    // grid code walks them (content/interactions.js). columnFieldAttr 'field' is correct (cells look like
    // div.td[field="SBQQ__Quantity__c"]) and the row key via SBQQ__ProductCode__c works. Opportunity Products (an
    // Aura table[role=grid] with tr rows, no Product Code column and no inline edit) could not test A16.
    grid: {
      roots: ['[role="grid"]', '[role="treegrid"]', 'lightning-datatable', 'sf-standard-table'],
      rows: ['[role="row"]', 'tr', 'sf-le-table-row'],
      cells: ['[role="gridcell"]', '[role="cell"]', '[role="rowheader"]', 'td', 'th[scope="row"]', 'div.td[field]'],
      headers: ['[role="columnheader"]', 'th[scope="col"]', 'thead th', 'sf-le-table-header [field]'],
      columnFieldAttr: 'field',
      editTriggers: ['button.slds-cell-edit__button'],
      rowKeyColumns: ['Product Code', 'SBQQ__ProductCode__c', 'ProductCode'],
      rowLabelColumns: ['Product Name', 'Product', 'SBQQ__ProductName__c', 'SBQQ__Product__c', 'Name'],
    },

    // SF-06 CPQ Quote Line Editor (A4, A5, A17): labels can be customized per org. A click inside the line editor frame
    // that matches an action is recorded as that named step. A selector matches the clicked control or an element
    // around it, and a descendant combinator may cross open shadow roots ('sf-line-actions button[...]').
    // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console), checked on quote Q-03960 including the
    // Solar Controller Hub bundle: every toolbar button is paper-button#mainButton inside sb-custom-action[name=
    // "<label>"]; the line editor has no #pcSave or #pcCancel (those belong to Configure Products, sb-product-config,
    // and are kept). sb-custom-action[name="Separator"] is a separator, not an action: ignored. Each line has
    // sf-line-actions with its own shadow root holding button#actionButtonN[name="..."]: Add To Favorites, Clone Line,
    // Delete Line, View Rate Card (option lines show only View Rate Card). Amend was not checked: the amendment
    // quote's line editor threw a CPQ error (processQuoteLines) in this org.
    cpq: {
      actions: [
        { name: 'Add Products', labels: ['Add Products'], selectors: ['sb-custom-action[name="Add Products"]'] },
        { name: 'Save', labels: ['Save'], selectors: ['sb-custom-action[name="Save"]', 'paper-button#pcSave'] },
        { name: 'Quick Save', labels: ['Quick Save'], selectors: ['sb-custom-action[name="Quick Save"]'] },
        { name: 'Calculate', labels: ['Calculate'], selectors: ['sb-custom-action[name="Calculate"]'] },
        { name: 'Cancel', labels: ['Cancel'], selectors: ['sb-custom-action[name="Cancel"]', 'paper-button#pcCancel'] },
        { name: 'Add Group', labels: ['Add Group'], selectors: ['sb-custom-action[name="Add Group"]'] },
        { name: 'Ungroup', labels: ['Ungroup'], selectors: ['sb-custom-action[name="Ungroup"]'] },
        { name: 'Delete Lines', labels: ['Delete Lines', 'Delete lines', 'Delete Line'], selectors: ['sb-custom-action[name="Delete Lines"]', 'sf-line-actions button[name="Delete Line"]'] },
        { name: 'Clone Lines', labels: ['Clone Lines', 'Clone lines', 'Clone Line'], selectors: ['sf-line-actions button[name="Clone Line"]'] },
        // CONFIRMED 2026-12-12: on a bundle line, sf-line-actions holds button[name="Reconfigure Line"]. No change.
        { name: 'Reconfigure Line', labels: ['Reconfigure Line', 'Reconfigure line'], selectors: ['sf-line-actions button[name="Reconfigure Line"]'] },
        { name: 'Edit Lines', labels: ['Edit Lines'], selectors: [] },
        // CONFIRMED 2026-12-12: Product Selection (sb-product-lookup) has paper-button#plSelect "Select",
        // #plSelectMore "Select & Add More" and #plCancel "Cancel" (Cancel matches by label).
        { name: 'Select', labels: ['Select', 'Add to Quote', 'Select & Add More'], selectors: ['paper-button#plSelect'], screens: ['productSelection'] },
        // CONFIRMED 2026-12-12: on Configure Products, Apply Rules is paper-button#firstItem inside sb-custom-actions.
        // The id is positional, so the action is limited to that screen.
        { name: 'Apply Rules', labels: ['Apply Rules'], selectors: ['sb-custom-actions paper-button#firstItem'], screens: ['configureProducts'] },
      ],
      // A screen is current when one of its markers is visible in the line editor frame (first match wins). Visible
      // matches only: the line editor keeps a hidden input[placeholder="Search Products"] (CONFIRMED 2026-12-12).
      // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console), Configure Products (Solar Controller Hub
      // bundle): sb-attribute-item matches (attribute rows); sb-feature matched nothing (kept, the fixture uses it), so
      // 'sb-product-feature' was added (features carry name="Panels" etc.). Option rows are sb-table-row[name="<option
      // name>"] with sb-option-cell[item="record.SBQQ__...__c"] cells and a paper-checkbox#checkbox inside
      // sb-table-cell-select (not configured as a grid: the option table's root element was not captured).
      screens: {
        configureProducts: ['sb-attribute-item', 'sb-product-feature', 'sb-feature', '[data-cpq-screen="configure"]'],
        productSelection: ['[placeholder="Search Products"]', '[data-cpq-screen="product-selection"]'],
      },
      // SF-06 line editor snapshot columns (header text or `field` value, case-insensitive).
      quantityColumns: ['Quantity', 'SBQQ__Quantity__c'],
      priceColumns: [
        'List Unit Price', 'Special Price', 'Prorated List Price', 'Regular Unit Price', 'Customer Unit Price',
        'Partner Unit Price', 'Net Unit Price', 'Net Total', 'Additional Disc. (%)', 'Additional Discount',
        'SBQQ__ListPrice__c', 'SBQQ__SpecialPrice__c', 'SBQQ__ProratedListPrice__c', 'SBQQ__RegularPrice__c',
        'SBQQ__CustomerPrice__c', 'SBQQ__PartnerPrice__c', 'SBQQ__NetPrice__c', 'SBQQ__NetTotal__c',
        'SBQQ__AdditionalDiscount__c',
      ],
      maxLines: 50,
    },

    // SF-07 Revenue Cloud Advanced (A12). NOT YET CONFIRMED (owner decision 20): a line editor grid on a Quote, Order,
    // Contract or Asset page, outside related-list containers, tags the context `product: "revenue-cloud"`.
    revenueCloud: {
      objects: ['Quote', 'Order', 'Contract', 'Asset'],
      lineEditor: ['[role="grid"]', '[role="treegrid"]'],
      notInside: ['lst-related-list-single-container', '.forceRelatedListSingleContainer', 'article.slds-card'],
      // Not checked on 2026-12-12: Revenue Cloud is not available in that org.
    },

    // TOOL-01 / owner decision 45 data setup. NOT YET CONFIRMED (A18). `executableOrgTypes` are the SF-01 org types
    // whose recordings get run commands; any other type (Production, or a host that is not classified) gets artifacts
    // labeled "not executable through Tracewright". `apexGuard`: the generated setup and cleanup Apex stop unless the
    // org it runs in is a sandbox or scratch org (IsSandbox) or one of these Organization types.
    dataSetup: {
      executableOrgTypes: ['Sandbox', 'Developer', 'Scratch', 'Trailhead'],
      apexGuard: { allowedOrganizationTypes: ['Developer Edition'] },
    },

    // AUTO-05 login pages. Recorded steps on them are never replayed in generated code; the login strategy replaces
    // them. A14 / section 16, verify.
    login: {
      // Full-URL patterns (case-insensitive) of login pages.
      urlPatterns: ['^https://(login|test)\\.salesforce\\.com(/|$)', '/secur/frontdoor\\.jsp', '/login(\\.\\w+)?([?#]|$)'],
      // Paths where the standard login form also appears (a My Domain root before sign-in).
      formPaths: ['^/$'],
      // The standard login form controls; also given to the generated login helper.
      form: { username: '#username', password: '#password', submit: '#Login' },
    },
  };
})(globalThis);
