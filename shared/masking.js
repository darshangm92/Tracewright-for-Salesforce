// SEC-02 Masking: sensitive field detection and value detectors with consistent placeholders.
// Dual script: no import/export. Pure: no chrome.* and no DOM.
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  const ALL_DETECTORS = ['SESSION', 'SID', 'EMAIL', 'IBAN', 'CARD', 'SSN', 'PHONE'];
  const DEFAULT_SENSITIVE_FIELD_PATTERN = 'pass|secret|token|otp|cvv|card|ssn|iban|account.?number';
  const MASKED = '<MASKED>';

  /**
   * SEC-02 Detector definitions, applied in order. Each has a placeholder kind.
   * Record ids (15/18 alphanumerics) are never matched: every detector needs separators, '@', '!' or digits-only runs.
   */
  const DETECTORS = [
    // Salesforce session id: 00D + 12 or 15 characters + '!' followed by the rest of the token.
    { kind: 'SESSION', re: /\b00D[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?![A-Za-z0-9._\-]+/g },
    { kind: 'EMAIL', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
    { kind: 'IBAN', re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g },
    { kind: 'CARD', re: /\b(?:\d[ -]?){12,18}\d\b/g, check: luhn },
    { kind: 'SSN', re: /\b\d{3}-\d{2}-\d{4}\b/g },
    // Not inside a longer run of digit groups (for example a card number that failed the Luhn check).
    { kind: 'PHONE', re: /(?<![\w-]|\d[\s.])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{3,4}[\s.-]\d{3,4}(?:[\s.-]\d{2,4})?(?![\w-]|[\s.]\d)/g, check: phoneLike },
  ];

  function luhn(s) {
    const digits = s.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    let dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let d = digits.charCodeAt(i) - 48;
      if (dbl) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
      dbl = !dbl;
    }
    return sum % 10 === 0;
  }

  function phoneLike(s) {
    const digits = s.replace(/\D/g, '');
    // Avoid dates like 2026-12-03 and short numbers.
    if (/^\d{4}-\d{2}-\d{2}$/.test(s.trim())) return false;
    return digits.length >= 7 && digits.length <= 15;
  }

  /**
   * Is a field sensitive by its name, id, label, aria-label, placeholder or Salesforce API name (`apiName`, decision 124)?
   * Password inputs are always sensitive.
   */
  function isSensitiveField(info, pattern) {
    if (!info) return false;
    if ((info.inputType || '').toLowerCase() === 'password') return true;
    let re;
    try { re = new RegExp(pattern || DEFAULT_SENSITIVE_FIELD_PATTERN, 'i'); } catch { re = new RegExp(DEFAULT_SENSITIVE_FIELD_PATTERN, 'i'); }
    return [info.name, info.id, info.label, info.ariaLabel, info.placeholder, info.apiName].some((v) => v && re.test(String(v)));
  }

  /**
   * A masker keeps one placeholder per distinct value for the whole run (<EMAIL_1>, <PHONE_2>...).
   * `seed` (owner decision 16) continues an earlier run's mapping, so a value keeps the placeholder it already has in
   * generated test cases and new values get the next free number.
   * @param {{detectors?:string[], seed?:{placeholder:string, value:string}[]}} [opts] kinds to enable (default all)
   */
  function createMasker(opts) {
    const enabled = new Set((opts && opts.detectors) || ALL_DETECTORS);
    const map = new Map(); // original -> placeholder
    const counters = {};
    for (const { placeholder: ph, value } of (opts && opts.seed) || []) {
      const m = /^<([A-Z]+)_(\d+)>$/.exec(String(ph));
      if (!m) continue;
      map.set(m[1] + '\u0000' + value, ph);
      counters[m[1]] = Math.max(counters[m[1]] || 0, Number(m[2]));
    }
    function placeholder(kind, value) {
      const key = kind + '\u0000' + value;
      if (!map.has(key)) {
        counters[kind] = (counters[kind] || 0) + 1;
        map.set(key, `<${kind}_${counters[kind]}>`);
      }
      return map.get(key);
    }
    /** Mask a free text (values, snapshot text, error messages, URLs). */
    function maskText(text) {
      if (text == null) return text;
      let s = String(text);
      if (enabled.has('SID')) {
        s = s.replace(/([?&;]sid=)([^&#\s"']+)/gi, (_m, p, v) => p + placeholder('SID', v));
      }
      for (const d of DETECTORS) {
        if (!enabled.has(d.kind)) continue;
        s = s.replace(d.re, (m) => (d.check && !d.check(m) ? m : placeholder(d.kind, m)));
      }
      return s;
    }
    /** Mask every string inside a JSON-like value. */
    function maskDeep(value) {
      if (typeof value === 'string') return maskText(value);
      if (Array.isArray(value)) return value.map(maskDeep);
      if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = maskDeep(v);
        return out;
      }
      return value;
    }
    /** Placeholder to original value, kept locally so results can show real values (never sent anywhere). */
    function mapping() {
      return Array.from(map.entries()).map(([key, placeholder]) => ({ placeholder, value: key.slice(key.indexOf('\u0000') + 1) }));
    }
    return { maskText, maskDeep, entries: () => Array.from(map.entries()), mapping };
  }

  /**
   * Owner decision 11: restore masked values for local display or export. `<MASKED>` (sensitive fields, typed values
   * under "Mask all typed values") has no original and stays masked.
   * @param {string} text
   * @param {{placeholder:string, value:string}[]} mapping
   */
  function unmaskText(text, mapping) {
    if (text == null || !mapping || !mapping.length) return text;
    let s = String(text);
    for (const { placeholder, value } of mapping) s = s.split(placeholder).join(value);
    return s;
  }

  /** unmaskText over every string in a JSON-like value. */
  function unmaskDeep(value, mapping) {
    if (!mapping || !mapping.length) return value;
    if (typeof value === 'string') return unmaskText(value, mapping);
    if (Array.isArray(value)) return value.map((v) => unmaskDeep(v, mapping));
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = unmaskDeep(v, mapping);
      return out;
    }
    return value;
  }

  TW.masking = { DEFAULT_SENSITIVE_FIELD_PATTERN, MASKED, ALL_DETECTORS, isSensitiveField, createMasker, unmaskText, unmaskDeep, luhn };
})(globalThis);
