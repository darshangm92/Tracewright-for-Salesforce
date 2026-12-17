// Owner decision 86: a browser never tells a page where a chosen file is. The value of a file input is the fixed text
// "C:\fakepath\" plus the file name (HTML standard). That path does not exist, so it must never reach a model, which
// would copy it into a test as if it were real. The file name stays; SEC-02 masking applies to it as to any value.

const FAKE_PATH = /[A-Za-z]:[\\/]+fakepath[\\/]+/gi;

/** Decision 86 Does the text hold a browser's fake file path? */
export function hasFakePath(text) {
  return typeof text === 'string' && text.search(FAKE_PATH) >= 0;
}

/** Decision 86 The text with only the file names left; also inside JSON, where the backslashes are doubled. */
export function withoutFakePaths(text) {
  return typeof text === 'string' ? text.replace(FAKE_PATH, '') : text;
}
