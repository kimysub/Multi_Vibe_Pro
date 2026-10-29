/** Fail closed before a native test can exercise any clipboard UI. */
export function isolateCompiledClipboard(source) {
  const nativeCall = /\b([\w$]+)\("plugin:clipboard-manager\|(write_text|read_text)"/g;
  const calls = [...source.matchAll(nativeCall)];
  if (calls.length !== 2 || new Set(calls.map(call => call[2])).size !== 2) {
    throw new Error("Expected exactly one native clipboard read and write call");
  }
  const rewritten = source.replace(nativeCall, 'window.__clipboardTestInvoke("plugin:clipboard-manager|$2"');
  const leftovers = rewritten.replace(/window\.__clipboardTestInvoke\("plugin:clipboard-manager\|(write_text|read_text)"/g, "");
  if (leftovers.includes("plugin:clipboard-manager|")) {
    throw new Error("Unrecognized clipboard reference; native test must not run");
  }
  return rewritten;
}
