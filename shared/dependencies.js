// Owner decision 98: libraries a generated script needs that its framework setup does not bring. Read from the import
// lines only; pure, nothing is resolved, installed or run. A library the team's reference script uses is fine.
import { withoutComments } from './source-lexer.js';

const words = (s) => new Set(s.split(' '));
// Node 24 `module.builtinModules` and Python 3.14 `sys.stdlib_module_names`, checked 2026-12-16.
const NODE = words('assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib');
const PYTHON = words('__future__ abc annotationlib argparse array ast asyncio atexit base64 bdb binascii bisect builtins bz2 cProfile calendar cmath cmd code codecs codeop collections colorsys compileall compression concurrent configparser contextlib contextvars copy copyreg csv ctypes curses dataclasses datetime dbm decimal difflib dis doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib importlib inspect io ipaddress itertools json keyword linecache locale logging lzma mailbox marshal math mimetypes mmap modulefinder msvcrt multiprocessing netrc ntpath numbers opcode operator optparse os pathlib pdb pickle pickletools pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtplib socket socketserver sqlite3 ssl stat statistics string stringprep struct subprocess symtable sys sysconfig syslog tabnanny tarfile tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle types typing unicodedata unittest urllib uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo');

/** What each AUTO-01 pair brings with it, besides the language's own library. */
const BRINGS = {
  playwright: { js: ['@playwright/test', 'playwright', 'playwright-core'], Python: ['pytest', 'playwright'], Java: ['com.microsoft.playwright', 'org.junit.jupiter', 'com.google.gson'], 'C#': ['Microsoft.Playwright', 'NUnit'] },
  selenium: { js: ['selenium-webdriver', 'mocha'], Python: ['pytest', 'selenium'], Java: ['org.openqa.selenium', 'org.junit.jupiter'], 'C#': ['OpenQA.Selenium', 'NUnit'] },
};

const isJs = (l) => l === 'TypeScript' || l === 'JavaScript';
const PATTERNS = {
  js: [/\bimport\s+(?:[^'"`;()]*?\sfrom\s*)?['"]([^'"]+)['"]/g, /\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g, /\bexport\s+[^'"`;()]*?\sfrom\s*['"]([^'"]+)['"]/g],
  Python: [/^[ \t]*from[ \t]+([.\w]+)[ \t]+import\b/gm, /^[ \t]*import[ \t]+([\w., \t]+?)[ \t]*$/gm],
  Java: [/^[ \t]*import[ \t]+(?:static[ \t]+)?([\w.]+)(?:\.\*)?[ \t]*;/gm],
  'C#': [/^[ \t]*(?:global[ \t]+)?using[ \t]+(?:static[ \t]+)?(?:\w+[ \t]*=[ \t]*)?([\w.]+)[ \t]*;/gm],
};

/** Decision 98 The modules, packages or namespaces a source imports, with their lines. */
export function importsOf(source, language) {
  const list = PATTERNS[isJs(language) ? 'js' : language];
  if (!list) return [];
  const s = withoutComments(source, language);
  const out = [];
  for (const re of list) {
    for (const m of s.matchAll(re)) {
      const line = s.slice(0, m.index + m[0].length - m[0].trimStart().length).split('\n').length;
      for (const name of language === 'Python' ? m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean) : [m[1]]) if (!out.some((x) => x.name === name)) out.push({ name, line });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

const under = (name, prefix) => name === prefix || name.startsWith(`${prefix}.`);

/**
 * Decision 98 Imports that neither the language, the framework pair, the run's own files nor the reference script bring.
 * @param {{path?:string, name?:string, source:string, language:string}[]} files readable sources of one run
 * @param {{framework:string, language:string, reference?:string}} opts
 * @returns {{name:string, line:number}[][]} one list per file
 */
export function unsupportedDependencies(files, { framework, language, reference }) {
  const js = isJs(language);
  const brings = (BRINGS[framework] || {})[js ? 'js' : language] || [];
  const known = new Set(importsOf(reference || '', language).map((x) => x.name));
  // The run's own modules, packages and namespaces.
  const own = new Set();
  for (const f of files) {
    if (language === 'Python') for (const part of String(f.path || f.name || '').replace(/\.py$/, '').split(/[\\/]/)) own.add(part);
    for (const m of String(f.source).matchAll(language === 'Java' ? /^\s*package\s+([\w.]+)\s*;/gm : /^\s*namespace\s+([\w.]+)/gm)) own.add(m[1]);
  }
  const ok = (name) => {
    if (known.has(name)) return true;
    if (js) {
      if (/^[./]|^node:/.test(name)) return true;
      const pkg = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
      return NODE.has(pkg) || brings.includes(pkg) || known.has(pkg);
    }
    if (language === 'Python') { const top = name.split('.')[0]; return !top || PYTHON.has(top) || brings.includes(top) || own.has(top); }
    if (language === 'Java') return /^(?:java|javax)\./.test(name) || brings.some((p) => under(name, p)) || [...own].some((p) => under(name, p));
    return under(name, 'System') || name === 'Microsoft.CSharp' || brings.some((p) => name === p || name.startsWith(`${p}.`) || (p === 'NUnit' && name.startsWith('NUnit'))) || [...own].some((p) => under(name, p));
  };
  return files.map((f) => (f.language === language ? importsOf(f.source, language).filter((x) => !ok(x.name)) : []));
}
