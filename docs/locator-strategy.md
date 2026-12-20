# Locator strategy (owner decision 7, 2026-12-04)

Owner guidance for choosing locators. It drives REC-04 ranking (already implemented in `content/locators.js`) and
must drive AUTO-06 prompt rules, AUTO-08 verification and the sample reference scripts (Phase 2 onward).
These rules also win over a team's reference script (owner decision 13): a reference sets the flow, structure and
style, never how elements are located or waited for. Each departure is reported in `deviations[]`.
File references such as `QuoteLineEditorPage.js:138` point to the owner's existing CPQ Playwright suite. They are
examples only and are not part of this repo.

## Playwright: order of preference

1. **Role + accessible name, with `exact: true`.** This is the default wherever the element has a real accessible
   name: Lightning record pages, the Visualforce Amend screen, modal buttons.
   - `exact: true` is mandatory. Without it, `'Edit'` also matches "Edit Close Date" and `'Save'` also matches
     "Quick Save".
   - Use an anchored regex when a label varies by package version: `/^(Select|Add to Quote)$/`.
   - Find form fields by the label the modal shows (that is what getByRole sees), not by the API name.
   - Check the role: "Renewal Term" is a `spinbutton`, not a `textbox`.
   - The exact name is what the browser computes, which can differ from the label a person reads. If the marker of a
     required field is inside its label and not hidden from the accessibility tree, it is part of the name
     (`*Opportunity Name`); with `aria-hidden`, an `aria-label` or no marker it is not. Read the name on the page
     (DevTools > Elements > Accessibility, or `getAccessibleName($0)` in the console); do not assume either form.
     **Verify locators** compares this name.
   - `getByLabel` is different: it reads the label's whole text, a marker with `aria-hidden` included, and it also finds
     other elements with the same `aria-label` (column headers, hidden lists). For required fields and picklists use the
     role and name.
2. **A stable attribute the app itself sets**, when role and name are unreliable (most of the CPQ Polymer app):
   - `field` holding the SBQQ API name on Quote Line Editor cells. It is `field`, not `data-field`. This beats
     counting columns, because column order varies per org.
   - CPQ's own ids, such as `paper-button#pcSave`. The label sits in `<sb-i18n>`, so the accessible name is
     unreliable, and the editor behind it has its own Save button.
   - `name`, `label` or `tooltip` attributes: `sf-line-actions button[name="Reconfigure Line"]` (no text and no
     aria-label), `sb-attribute-item[label=…]`, `paper-tab[label=…]`.
3. **Text, placeholder or label lookups**, where those are the only handle: `placeholder="Search Products"`, drawer
   fields by label text.
4. **Structural CSS or XPath, as a last resort**, with the reason written beside it. Examples:
   - The iframe picked by `scrolling="yes"`, because two iframes share the name pattern and title and neither has a
     `src`.
   - A drawer reached with `xpath=./following-sibling::*[1]`.
   - Checkboxes paired with rows by position.

## Checks every candidate must pass, in order

1. **Exactly one match in every state the test reaches.** A candidate unique only today, or only in one state,
   loses. Known traps:
   - "Activate" is both the page action and the confirmation button.
   - "Amend" appears on the Contract page and on the screen it opens.
   - "Start Date" appears three times in the Quote Line Editor.
2. **Scoped to the nearest meaningful container: scope first, then match.** Examples:
   - The actions ribbon.
   - A group section or the editor frame.
   - The element's own `sb-attribute-item` (`input#myinput` collides with the quantity cell editor).
   - `div.quoteFieldsContainer` vs `div.groupFieldsContainer`.
3. **Filter on visibility, never `.first()`.** CPQ renders a hidden mobile copy of its screens, and Lightning keeps a
   hidden `#auraError` dialog on every page. Use `.filter({ visible: true })` and
   `div[role="dialog"]:not(#auraError)`.
4. **Survives shadow DOM.** Inside one CSS selector, simple selectors pierce open shadow roots but descendant chains
   do not. Chained `.locator()` calls do cross the boundary. Prefer one flat selector or chained steps.
5. **It is a real control**, and its state is read the right way:

   | Checkbox | How to read its state |
   |---|---|
   | Polymer `paper-checkbox` | `aria-checked` (`isChecked()` throws) |
   | Native `<input type="checkbox">` | `isChecked()` |
   | Div-built control with no role or aria | The `hidden` class on `#checkmark`, found through the `tooltip` attribute |

6. **A wrong match fails loudly.** When two candidates both work, pick the one that fails loudly. A broad "Start
   Date" match once saved the value onto the wrong record silently, which is worse than a timeout.

## Process for a new locator (generated page classes and reference scripts)

1. Find candidates with `npx playwright codegen <instance-url>` or DevTools. Prefer role-based suggestions.
2. Run each candidate through the checks above.
3. Confirm it against a real page load in the org.
4. Add it as a named constant in the page class with a dated **CONFIRMED** note: what was observed, the date, and why
   the obvious alternative was rejected.
5. If an org's markup differs, fix the page class and add a new dated note. Keep the old note, because it may still
   hold for another org or package version.

## Selenium (Java)

**Carries over unchanged** (facts about the markup):
- The `field` attribute.
- CPQ ids such as `pcSave` and `pcCancel`.
- `scrolling="yes"` as the iframe discriminator.
- The hidden `#auraError` dialog.
- The desktop and mobile copies of each CPQ screen.
- The three checkbox kinds.
- Selectors only in page classes, each with a dated CONFIRMED note.

Notes about Playwright's own behavior do not carry over: CSS piercing, chained locators crossing shadow roots, and
substring matching by getByRole.

**What changes:**
1. **Shadow DOM is crossed one host at a time:** find the host, call `getShadowRoot()`, search inside. Only CSS
   works inside a shadow root; text matching there means `findElements` followed by filtering on `getText()`. Every
   Quote Line Editor and configurator locator becomes a path of hosts. Lightning pages may still be synthetic shadow,
   so check per org.
2. **Nothing checks uniqueness.** `findElement` silently returns the first match, so every lookup must go through a
   helper that enforces uniqueness.
3. **Visibility needs a helper.** Filter with `isDisplayed()`; the first match is usually the hidden mobile copy.
4. **Store `By` locators, not `WebElement`s.** Find the element again for each action, or expect
   `StaleElementReferenceException`. Avoid PageFactory `@FindBy` on CPQ screens: it cannot cross shadow roots.
5. **Waiting is explicit.** Wrap each lookup in `WebDriverWait`, and never mix implicit and explicit waits. Wait for
   the outcome (the spinner, the save result), never a fixed delay.
6. **Checkbox state:** `isSelected()` returns false on custom elements. Read `getDomAttribute("aria-checked")`, or
   the `#checkmark` class for the div-built control.
7. **Frames are switched explicitly.** The page class owns switching in and out. After a Save that navigates,
   switch to the frame again.

**Selenium order of preference:**
1. A stable CPQ or Salesforce attribute or id, by CSS.
2. Exact text with XPath `normalize-space(.)='Save'`, light DOM only. Never `contains()`: that is the substring trap.
3. `role`, `title` and `aria-label` attributes in CSS, for example `div[role='dialog']:not(#auraError)`.
4. Structural CSS, plus an explicit chain of shadow hosts.

`getAccessibleName()` and `getAriaRole()` can't find elements, but they can confirm one: after finding a button by
id, assert that its accessible name is "Save".

**Two helpers every page class goes through:**

```java
// Crosses shadow roots one host at a time; each hop is CSS only.
SearchContext shadowPath(SearchContext start, String... hostCss) {
    SearchContext ctx = start;
    for (String css : hostCss) ctx = ctx.findElement(By.cssSelector(css)).getShadowRoot();
    return ctx;
}

// Replaces Playwright's strict mode and .filter({ visible: true }). Java 16+ for toList().
WebElement visibleUnique(SearchContext ctx, By by) {
    return wait.until(d -> {
        List<WebElement> hits = ctx.findElements(by).stream().filter(WebElement::isDisplayed).toList();
        if (hits.size() > 1) throw new IllegalStateException(by + " matched " + hits.size() + " visible elements");
        return hits.isEmpty() ? null : hits.get(0);
    });
}
```

When there are more than one hit, the exception stops the wait at once. That is deliberate: two matches means the
locator is wrong, and waiting will not fix it.

**Discovery and verification for Selenium:**
- Discovery records the chain of shadow hosts, not just the target. Use DevTools "Copy JS path".
- Verification proves exactly one visible match.

None of this has been tried with Selenium against the owner's org yet.

## What the recorder already does (Phase 1, after the decision)

- **Visible-only counts:** `matchCount` counts visible matches and `totalCount` counts all matches. When hidden
  copies exist, the step list shows "(visible only)".
- **Exact names:** role, label, placeholder, title and text candidates are exact (`exact: true`).
- **Order:** uniqueness first, then role + name 95 > test id 90 > `data-target-selection-name` 88 > stable id 86 >
  `name` 85 > `field`/`label`/`tooltip` attribute 84 > label 75 > placeholder 70 > title 65 > text 60 > CSS 20.
- **Scoping:** a candidate that is not unique on the page is re-counted inside its nearest unique container
  (`scopeContainers` in `shared/sf-config.js`) and scores 3 less than the unscoped strategy.
- **`rankFor(candidates, 'selenium')`** returns the Selenium order, for Phase 2.
- **Element descriptors** record `checkState` (`checked`, `aria-checked` or `unknown`), `visible`, and the shadow
  host chain with one CSS selector per hop.
- **Not done yet:** detecting the div-built checkbox, and the "fails loudly" judgment. Both need Phase 2 generation
  rules.

## Visibility: the verifier, Playwright and Selenium (owner decision 129, 2026-12-18)

**Verify locators** follows the script's engine, Playwright, and Playwright's own end-to-end tests compare the two on the
same pages:

- A match counts as **visible** only when CSS shows it (`display`, `visibility`, `content-visibility`; opacity does not
  matter) **and** its own box has a width and a height. A zero-height column header that carries a field's
  `aria-label` is therefore not a visible match, as for Playwright.
- `display: contents` has no box: it is visible when something it holds is drawn. SVG elements follow the box rule too.
- A component host without a size of its own (for example a calendar host whose picker is drawn) is not visible, but
  the controls inside it are: a host's missing size never hides its content. The result says when a match is such a
  host, so the locator can point at the control inside.
- A **role** locator never counts an element that is left out of the accessibility tree (`display: none`,
  `aria-hidden`), not even in the total, as `getByRole` does not. CSS, XPath, test id, label, placeholder and text
  locators count every match in the total and only drawn ones as visible.
- Total and visible matches are reported apart. **Exactly one match** is unique. **One visible match among several**
  passes "only with a visibility filter": in Playwright an action on the unfiltered locator fails in strict mode, so the
  code needs `.filter({ visible: true })`; `.first()`, `.last()` and positions are never proposed.
- When a dialog is open and several visible matches remain, the result says how many are in the open (last) dialog and
  how many are on the page behind it. Playwright counts both.
- **Highlight** outlines every match, solid for the ones the count calls visible and dashed for the others, and scrolls
  to the visible one. The outlines stay on their elements when the page, a dialog's body or a scroll container inside an
  open shadow root scrolls, and when the window or a matched element is resized; Clear removes them and stops following.

The recorder's own counts (`matchCount`, `totalCount`) and its candidate order are **not** changed by this: they still
count an element without a size as visible. That needs a separate decision.

**Selenium differences (inferred from Selenium's published `isDisplayed` rules, not tested here):** Selenium has no role
or label strategy, so these differences matter for CSS, XPath, id and name locators found through `visibleUnique`.
`isDisplayed()` can return true for an element without a width or a height when it has a text child or a child with a
size and its `overflow` is not `hidden` (for example a zero-height column header with text in it), where Playwright
says not visible. It treats `opacity: 0` as not displayed, where Playwright counts the element. So the same locator can
be unique for Playwright and match two displayed elements for Selenium, or the reverse. Verify locators reports
Playwright's view; the Selenium view still has to be checked by running the Selenium script.
