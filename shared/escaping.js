// Owner decision 87: model output that was escaped twice. Detection, a readable view for diagnostics, and the one
// narrow change a locator may get (checked against the recording in grounding.js). Pure: no DOM, no chrome.*.

/**
 * Decision 87 A file whose line breaks are the two characters "\n": one long line that cannot compile. A "\n" inside
 * a string of a normal file does not count, because such a file has real line breaks too.
 */
export function isDoubleEscaped(content) {
  const text = String(content || '');
  return (text.match(/\\n/g) || []).length >= 5 && text.split('\n').length <= 3;
}

/**
 * Decision 87 One level of escaping removed from a file that was escaped twice; any other text is returned as it is.
 * For reading and diagnostics, and as the candidate a syntax parser must accept before it counts as recovered. It is
 * never applied to accepted code by the extension. `force` is for a file that was escaped twice before Tracewright
 * added its TODO lines.
 */
export function readableText(content, force = false) {
  const text = String(content || '');
  if (!force && !isDoubleEscaped(text)) return text;
  return text.replace(/\\(["'\\nrt])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' }[c] || c));
}

/**
 * Decision 87 Were the quotes of this selector or text escaped twice (`iframe[name=\"a\"]`)? Returns it without those
 * backslashes, or null. A string that also has a bare quote of the same kind is legitimate (`[title="5\" pipe"]`), and
 * no other escape (`\:`, `\31 `, `\\`) is ever touched.
 */
export function withoutEscapedQuotes(text) {
  if (typeof text !== 'string') return null;
  for (const quote of ['"', "'"]) {
    const escaped = text.split(`\\${quote}`).length - 1;
    const all = text.split(quote).length - 1;
    if (escaped >= 2 && escaped === all && !text.includes(`\\\\${quote}`)) return text.split(`\\${quote}`).join(quote);
  }
  return null;
}
