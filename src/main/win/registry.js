'use strict';

/**
 * Minimal Windows registry reader built on top of `reg.exe export`.
 *
 * Why export instead of `reg query`? `reg query` writes to stdout using the OEM
 * code page, which mangles non-ASCII names (Turkish folder names, localised
 * browser descriptions). `reg export` always writes UTF-16LE, so parsing is safe.
 */

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const KEY_RE = /^\[(.+)\]$/;
const NAME_RE = /^("(?:[^"\\]|\\.)*"|@)=(.*)$/;

/** `reg export` always writes long hive names; callers use the short aliases. */
const HIVE_ALIASES = [
  ['HKEY_LOCAL_MACHINE', 'HKLM'],
  ['HKEY_CURRENT_USER', 'HKCU'],
  ['HKEY_CLASSES_ROOT', 'HKCR'],
  ['HKEY_USERS', 'HKU'],
  ['HKEY_CURRENT_CONFIG', 'HKCC'],
];

function normalizeKey(keyPath) {
  let key = keyPath.toUpperCase();
  for (const [long, short] of HIVE_ALIASES) {
    if (key.startsWith(long)) {
      key = short + key.slice(long.length);
      break;
    }
  }
  return key.replace(/\\+/g, '\\').replace(/\\$/, '');
}

function runReg(args) {
  return new Promise((resolve) => {
    execFile(
      'reg.exe',
      args,
      { windowsHide: true, encoding: 'buffer', timeout: 15000 },
      (err, stdout, stderr) => {
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: stdout ? stdout.toString('utf8') : '',
          stderr: stderr ? stderr.toString('utf8') : '',
        });
      },
    );
  });
}

/** Turn `"a\"b"` / escaped hex payloads into a plain string. */
function unquoteRegStringLiteral(literal) {
  let out = '';
  for (let i = 0; i < literal.length; i += 1) {
    const ch = literal[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = literal[i + 1];
    if (next === '"') out += '"';
    else if (next === '\\') out += '\\';
    else out += next ?? '';
    i += 1;
  }
  return out;
}

function decodeHex(payload) {
  const bytes = payload
    .split(',')
    .map((part) => part.trim().replace(/\\\s*$/, ''))
    .filter((part) => /^[0-9a-fA-F]{1,2}$/.test(part))
    .map((part) => Number.parseInt(part, 16));
  const buf = Buffer.from(bytes);
  // A UTF-16 BOM means the payload is UTF-16LE, otherwise .reg hex payloads are UTF-8.
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  return buf.toString('utf8');
}

function parseRegValue(raw) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    const end = findClosingQuote(value);
    return unquoteRegStringLiteral(value.slice(1, end));
  }
  if (value.startsWith('hex')) {
    const separator = value.indexOf(':');
    if (separator === -1) return '';
    const kind = value.slice(0, separator);
    const payload = value.slice(separator + 1);
    // REG_SZ / REG_EXPAND_SZ payloads are UTF-16LE hex; REG_BINARY stays raw bytes.
    if (/^hex\((1|2)\)$/i.test(kind)) return decodeHexUtf16(payload);
    return decodeHex(payload);
  }
  if (value.startsWith('dword')) {
    return Number.parseInt(value.split(':')[1] ?? '0', 16) || 0;
  }
  return value.replace(/^"|"$/g, '');
}

function hexBytes(payload) {
  return Buffer.from(
    payload
      .split(',')
      .map((part) => part.trim().replace(/\\\s*$/, ''))
      .filter((part) => /^[0-9a-fA-F]{1,2}$/.test(part))
      .map((part) => Number.parseInt(part, 16)),
  );
}

/** `hex(1)` / `hex(2)` values: UTF-16LE bytes with an optional trailing NUL. */
function decodeHexUtf16(payload) {
  let buf = hexBytes(payload);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) buf = buf.subarray(2);
  if (buf.length % 2 !== 0) buf = buf.subarray(0, buf.length - 1);
  return buf.toString('utf16le').replace(/\0+$/, '');
}

function findClosingQuote(text) {
  for (let i = 1; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text[i] === '"') return i;
  }
  return text.length;
}

/**
 * Parse the textual body of a .reg file.
 * @returns {Map<string, Record<string, string>>} key path (uppercased) -> values
 */
function parseRegText(text) {
  const tree = new Map();
  let current = null;

  const ensure = (key) => {
    const normalized = normalizeKey(key);
    if (!tree.has(normalized)) tree.set(normalized, {});
    return normalized;
  };

  // A trailing backslash means the logical line continues on the next physical line.
  const logical = [];
  let buffer = '';
  for (const physical of text.split(/\r?\n/)) {
    const line = physical.trim();
    if (!line || line.startsWith(';')) continue;
    if (!buffer && KEY_RE.test(line)) {
      logical.push(line);
      continue;
    }
    if (line.endsWith('\\')) {
      buffer += line.slice(0, -1);
      continue;
    }
    buffer += line;
    logical.push(buffer);
    buffer = '';
  }
  if (buffer) logical.push(buffer);

  for (const line of logical) {
    const keyMatch = KEY_RE.exec(line);
    if (keyMatch) {
      const rawKey = keyMatch[1];
      // "[-HKEY_...]" marks a key slated for deletion; the path is still readable.
      current = ensure(rawKey.startsWith('-') ? rawKey.slice(1) : rawKey);
      continue;
    }
    if (!current) continue;
    const valueMatch = NAME_RE.exec(line);
    if (!valueMatch) continue;
    const name = valueMatch[1] === '@' ? '@' : parseRegValue(valueMatch[1]);
    tree.get(current)[name] = parseRegValue(valueMatch[2]);
  }

  return tree;
}

/**
 * Recursively read a key and everything below it.
 * @param {string} key e.g. "HKLM\\SOFTWARE\\Clients\\StartMenuInternet"
 * @returns {Promise<Map<string, Record<string, string>>>}
 */
async function queryTree(key) {
  if (process.platform !== 'win32') return new Map();
  const file = path.join(
    os.tmpdir(),
    `novus-reg-${process.pid}-${Math.random().toString(36).slice(2)}.reg`,
  );
  try {
    const res = await runReg(['export', key, file, '/y']);
    if (res.code !== 0) return new Map();
    const buf = fs.readFileSync(file);
    let text;
    if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.subarray(2).toString('utf16le');
    else if (buf[0] === 0xfe && buf[1] === 0xff) text = buf.subarray(2).swap16().toString('utf16le');
    else text = buf.toString('utf8');
    return parseRegText(text);
  } catch {
    return new Map();
  } finally {
    fs.promises.rm(file, { force: true }).catch(() => {});
  }
}

/** Read a single value. `name` defaults to the unnamed ("@") value. */
async function queryValue(key, name = '@') {
  const tree = await queryTree(key);
  const values = tree.get(normalizeKey(key));
  return values ? values[name] : undefined;
}

function childKeys(tree, parentKey) {
  const prefix = `${normalizeKey(parentKey)}\\`;
  const out = [];
  for (const key of tree.keys()) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    if (rest && !rest.includes('\\')) out.push(key);
  }
  return out;
}

module.exports = { queryTree, queryValue, childKeys, parseRegText, normalizeKey };
