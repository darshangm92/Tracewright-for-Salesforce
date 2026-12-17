// Owner decision 92: the gaps of the recording, followed into a script answer. The model may word a gap as it likes, so
// the link is made from what must survive: the missing thing (the element, the file, the reason) and the step it
// affects. A gap that no sentence of the answer covers is not lost: its own sentence becomes a TODO. Nothing is made up
// to complete the step. Pure: no DOM, no chrome.*.

const STOP = new Set('this that with from step steps were have been only must need needs there their which when where into than then them they will would could should does that\'s recorded recording captured known provide provided missing value values element elements locator locators script test tests code using used because cannot'.split(' '));
const words = (s) => [...new Set((String(s).toLowerCase().match(/[a-z][a-z0-9'.-]{3,}/g) || []).map((w) => w.replace(/[.'-]+$/, '')).filter((w) => !STOP.has(w)))];
const flat = (s) => String(s).toLowerCase().replace(/\s+/g, ' ');

/** "Step 5 (Attachment): File to upload not recorded (quote.pdf): ..." in its parts. */
export function parseRecordingGap(gap) {
  const m = /^Step (\d+) \((.*?)\): ([\s\S]*)$/.exec(String(gap));
  const text = m ? m[3] : String(gap);
  const label = m ? m[2].trim() : '';
  // What names the missing thing for sure: the element's own name, quoted texts and file names.
  const names = [...[...`${label} ${text}`.matchAll(/"([^"]{3,})"/g)].map((x) => x[1]), ...(text.match(/[\w-]+\.[a-z0-9]{2,5}\b/gi) || []), ...(label && !label.includes('"') ? [label] : [])].filter((x) => x.length > 2);
  return { step: m ? Number(m[1]) : null, label, text, names: [...new Set(names)] };
}

/** The step numbers a sentence names: "step 3", "Steps 10 and 11", "steps 2, 4". */
export function stepsNamed(sentence) {
  return [...String(sentence).matchAll(/\bsteps?\s+(\d+(?:\s*(?:,|and|&|to|-|–)\s*\d+)*)/gi)].flatMap((m) => {
    const range = /^(\d+)\s*(?:to|-|–)\s*(\d+)$/.exec(m[1]);
    if (range) { const [a, b] = [Number(range[1]), Number(range[2])]; return b >= a && b - a < 50 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a, b]; }
    return m[1].match(/\d+/g).map(Number);
  });
}

/** Is the name there by itself, not as a part of another one (`quote.pdf` in `newquote.pdf`)? Both already flat. */
function hasName(s, name) {
  for (let i = s.indexOf(name); i >= 0; i = s.indexOf(name, i + 1)) if (!/[\w.-]/.test(s[i - 1] || ' ') && !/[\w-]/.test(s[i + name.length] || ' ')) return true;
  return false;
}

const DENIED = /\b(?:no|not a) gap\b|\bnot (?:missing|needed|required)\b|\bis (?:available|recorded|known)\b/i;

/**
 * Decision 92 Does this sentence report the recording's gap? It names the missing thing and shares one more word with
 * the gap or its step, or it shares most of the gap's own words. A step number alone is not enough: the model also
 * numbers the steps of the test cases.
 */
export function reportsGap(sentence, gap) {
  const g = typeof gap === 'string' ? parseRecordingGap(gap) : gap;
  const s = flat(sentence);
  if (DENIED.test(s)) return false;
  // A file the gap does not know is another file's gap.
  const files = (t) => t.match(/[\w-]+\.(?:pdf|docx?|xlsx?|csv|txt|png|jpe?g|zip|pptx?|json|xml)\b/g) || [];
  const [mine, theirs] = [files(flat(g.text)), files(s)];
  if (mine.length && theirs.length && !theirs.some((f) => mine.includes(f))) return false;
  const own = words(g.text).filter((w) => !g.names.some((n) => flat(n).includes(w)));
  const shared = own.filter((w) => s.includes(w)).length;
  const named = g.names.some((n) => hasName(s, flat(n)));
  if (named) return shared > 0 || (g.step != null && stepsNamed(s).includes(g.step));
  return own.length > 0 && shared >= Math.max(2, Math.ceil(own.length / 2));
}

/**
 * Decision 92 Every gap of the recording with the answer's sentence that reports it, and whether a TODO in the code does.
 * @param {string[]} recordingGaps "Step n (element): what is missing" (buildAutomationPrompt stepGaps)
 * @param {string[]} gaps the answer's gaps
 * @param {string[]} todos the texts of the TODO comments in the code
 * @returns {{gap:string, step:number|null, reportedAs:string|null, namesStep:boolean, todo:boolean}[]}
 */
export function traceGaps(recordingGaps, gaps, todos) {
  return [...new Set(recordingGaps || [])].map((gap) => {
    const g = parseRecordingGap(gap);
    const hits = (gaps || []).filter((x) => reportsGap(x, g));
    const hit = hits.find((x) => stepsNamed(x).includes(g.step)) || hits[0] || null;
    return { gap, step: g.step, reportedAs: hit, namesStep: !!hit && g.step != null && stepsNamed(hit).includes(g.step), todo: (todos || []).some((t) => reportsGap(t, g)) };
  });
}
