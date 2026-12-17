// Owner decisions 96 and 97: which parts of a source file are code, text and comments. A small scanner for the five
// languages (and JSON), not a parser: it decides where a "\n" is a line break that was escaped and where it belongs to a
// string, and it keeps comments out of the record ID check. It never evaluates anything. Pure: no DOM, no chrome.*.

/** Can a `/` here start a regular expression (JavaScript)? After a value it is a division. */
function regexAllowed(code) {
  const t = code.replace(/(?:\\[nrt]|\s)+$/, '');
  if (!t) return true;
  if (/(?:^|[^\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|await|yield)$/.test(t)) return true;
  return /[(,=:[!&|?{};+\-*%<>~^]$/.test(t);
}

/** The string that starts at `i`, or null: its delimiters and which rules its text follows. */
function stringStart(s, i, language) {
  const c = s[i];
  if (c !== '"' && c !== "'" && c !== '`') return null;
  if (language === 'JSON') return c === '"' ? { close: '"', escapes: true } : null;
  const before = s.slice(Math.max(0, i - 3), i);
  if (language === 'Python') {
    if (c === '`') return null;
    const raw = /(?<![\w])(?:[rR][bBfF]?|[bBfF][rR])$/.test(before);
    if (s.startsWith(c.repeat(3), i)) return { close: c.repeat(3), escapes: true, raw, multiline: true };
    return { close: c, escapes: true, raw };
  }
  if (language === 'C#') {
    if (c === '`') return null;
    if (c === '"' && s.startsWith('"""', i)) return { close: (/^"+/.exec(s.slice(i)))[0], escapes: false, raw: true, multiline: true };
    if (c === '"' && /(?:@\$?|\$@)$/.test(before)) return { close: '"', doubled: true, escapes: false, raw: true, multiline: true };
    return { close: c, escapes: true };
  }
  if (language === 'Java') {
    if (c === '`') return null;
    if (c === '"' && s.startsWith('"""', i)) return { close: '"""', escapes: true, block: true, multiline: true };
    return { close: c, escapes: true };
  }
  return c === '`' ? { close: '`', escapes: true, raw: /String\.raw$/.test(s.slice(Math.max(0, i - 10), i)), multiline: true, template: true } : { close: c, escapes: true };
}

/**
 * Decisions 96 and 97 The parts of a source file, in order and without holes.
 * @param {string} text
 * @param {string} language TypeScript, JavaScript, Python, Java, C# or JSON
 * @param {{escapedBreaks?:boolean}} [opts] read the two characters "\n" outside a string as a line break (it then ends a
 *   line comment too)
 * @returns {{type:'code'|'string'|'comment'|'regex', start:number, end:number, open?:boolean, raw?:boolean,
 *   multiline?:boolean, block?:boolean}[]} `open`: the string or comment never ends
 */
export function scanSource(text, language, opts = {}) {
  const s = String(text || '');
  const js = language === 'TypeScript' || language === 'JavaScript';
  const slashes = js || language === 'Java' || language === 'C#';
  const out = [];
  let from = 0;
  let i = 0;
  // Template literals hold code in ${...}: the brace depth at which each open one goes on.
  const templates = [];
  let depth = 0;
  const push = (type, start, end, more) => { if (end > start) out.push({ type, start, end, ...more }); };
  const isBreak = (k) => s[k] === '\n' || (opts.escapedBreaks && s[k] === '\\' && s[k + 1] === 'n');
  const readString = (start, st, at) => {
    let k = at;
    for (; k < s.length; k++) {
      if (st.escapes && s[k] === '\\') { k++; continue; }
      if (st.doubled && s[k] === '"' && s[k + 1] === '"') { k++; continue; }
      if (st.template && s[k] === '$' && s[k + 1] === '{') {
        push('string', start, k, { raw: !!st.raw, multiline: true });
        templates.push({ depth, st });
        depth++;
        i = k + 2;
        from = k;
        return;
      }
      if (s.startsWith(st.close, k)) {
        i = k + st.close.length;
        push('string', start, i, { raw: !!st.raw, ...(st.multiline ? { multiline: true } : {}), ...(st.block ? { block: true } : {}) });
        from = i;
        return;
      }
      if (s[k] === '\n' && !st.multiline) break;
    }
    i = Math.min(k, s.length);
    push('string', start, i, { open: true, raw: !!st.raw });
    from = i;
  };
  while (i < s.length) {
    const c = s[i];
    if ((language === 'Python' && c === '#') || (slashes && c === '/' && s[i + 1] === '/')) {
      push('code', from, i);
      let k = i;
      while (k < s.length && !isBreak(k)) k++;
      push('comment', i, k);
      from = i = k;
      if (k < s.length && s[k] === '\\') i = k + 2; // the break itself is code
      continue;
    }
    if (slashes && c === '/' && s[i + 1] === '*') {
      push('code', from, i);
      const e = s.indexOf('*/', i + 2);
      const k = e < 0 ? s.length : e + 2;
      push('comment', i, k, { multiline: true, ...(e < 0 ? { open: true } : {}) });
      from = i = k;
      continue;
    }
    if (js && c === '/' && regexAllowed(s.slice(Math.max(0, i - 40), i))) {
      let k = i + 1;
      let cls = false;
      for (; k < s.length && s[k] !== '\n'; k++) {
        if (s[k] === '\\') { k++; continue; }
        if (s[k] === '[') cls = true;
        else if (s[k] === ']') cls = false;
        else if (s[k] === '/' && !cls) break;
      }
      if (s[k] === '/') {
        push('code', from, i);
        push('regex', i, k + 1);
        from = i = k + 1;
        continue;
      }
    }
    const st = stringStart(s, i, language);
    if (st) {
      push('code', from, i);
      readString(i, st, i + st.close.length);
      continue;
    }
    if (js && c === '{') depth++;
    if (js && c === '}') {
      depth--;
      const t = templates[templates.length - 1];
      if (t && t.depth === depth) {
        templates.pop();
        push('code', from, i);
        readString(i, t.st, i + 1);
        continue;
      }
    }
    i += opts.escapedBreaks && c === '\\' ? 2 : 1;
  }
  push('code', from, s.length);
  return out;
}

/** Decision 97 The text with every comment blanked out (same length and lines), so positions stay right. */
export function withoutComments(text, language) {
  const s = String(text || '');
  return scanSource(s, language).map((p) => (p.type === 'comment' ? s.slice(p.start, p.end).replace(/[^\n]/g, ' ') : s.slice(p.start, p.end))).join('');
}
