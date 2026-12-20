// Bulk IBAN checksum validator: one pass over the input bytes, line by line.
// Spaces are skipped and letters folded to upper case on the fly. The
// mod-97 check uses the rotation identity: for the first four characters
// (expanded prefix P of m digits) and the rest (suffix S), the rearranged
// number is S * 10^m + P. The suffix remainder is carried through a
// precomputed transition table TRANS[remainder * 36 + value], where value
// is 0..9 for a digit and 10..35 for a letter, so the hot loop is one
// table lookup per character: no division, no BigInt, no regex, and no
// per-line allocation. Output goes into one preallocated buffer that
// grows only if a file of mostly empty lines needs more room.
const fs = require('fs');
const path = require('path');

// Lookup tables are built once at module load, before main() runs.
function buildTables() {
  // VAL[c]: -1 invalid, 0..9 digit value, 10..35 letter value (either case).
  const VAL = new Int8Array(256).fill(-1);
  for (let c = 48; c <= 57; c++) VAL[c] = c - 48;
  for (let c = 65; c <= 90; c++) VAL[c] = c - 55;
  for (let c = 97; c <= 122; c++) VAL[c] = c - 87;
  // VAL2: 0..35 value, 36 invalid, 37 space. TRANS state 0..96 is the
  // suffix remainder, state 97 is "bad" and absorbs everything, so the
  // suffix loop needs no branches at all.
  const VAL2 = new Uint8Array(256).fill(36);
  for (let c = 48; c <= 57; c++) VAL2[c] = c - 48;
  for (let c = 65; c <= 90; c++) VAL2[c] = c - 55;
  for (let c = 97; c <= 122; c++) VAL2[c] = c - 87;
  VAL2[32] = 37;
  const SP = new Uint8Array(256);
  SP[32] = 1;
  const TRANS = new Uint8Array(98 * 38);
  for (let r = 0; r < 97; r++) {
    for (let v = 0; v < 36; v++) {
      TRANS[r * 38 + v] = (v > 9 ? r * 100 + v : r * 10 + v) % 97;
    }
    TRANS[r * 38 + 36] = 97;
    TRANS[r * 38 + 37] = r;
  }
  for (let v = 0; v < 38; v++) TRANS[97 * 38 + v] = 97;
  const POW10 = [1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000];
  return { VAL, VAL2, SP, TRANS, POW10 };
}

const { VAL, VAL2, SP, TRANS, POW10 } = buildTables();
const VALID_BYTES = Buffer.from(' VALID\n');
const INVALID_BYTES = Buffer.from(' INVALID\n');

function main() {
  const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const name = fs.readdirSync(inDir)[0];
  const buf = fs.readFileSync(path.join(inDir, name));
  const n = buf.length;

  let out = Buffer.allocUnsafe(n + 16384);
  let o = 0;
  let start = 0;
  while (start < n) {
    let end = buf.indexOf(10, start);
    if (end === -1) end = n;
    let pos = 0, cc0 = 0, cc1 = 0, bad = 0, prefix = 0, prefixLen = 0, r = 0, sp = 0;
    let i = start;
    // First four non-space characters: country code, check digits, prefix.
    while (i < end && pos < 4) {
      const c = buf[i++];
      if (c === 32) { sp++; continue; }
      const v = VAL[c];
      if (pos < 2) {
        if (v >= 10) {
          if (pos === 0) cc0 = c & ~32; else cc1 = c & ~32;
        } else bad = 1;
      } else if (v < 0 || v > 9) bad = 1;
      if (v >= 0) {
        if (v > 9) { prefix = prefix * 100 + v; prefixLen += 2; }
        else { prefix = prefix * 10 + v; prefixLen += 1; }
      }
      pos++;
    }
    // Suffix: branchless table-driven remainder (bad state absorbs).
    for (; i < end; i++) {
      const c = buf[i];
      sp += SP[c];
      r = TRANS[r * 38 + VAL2[c]];
    }
    pos = (end - start) - sp;
    let valid = 0;
    if (!bad && r < 97 && pos >= 15 && pos <= 34) {
      valid = (r * POW10[prefixLen] + prefix) % 97 === 1 ? 1 : 0;
    }
    if (o + 11 > out.length) {
      const bigger = Buffer.allocUnsafe(out.length * 2 + 16384);
      out.copy(bigger, 0, 0, o);
      out = bigger;
    }
    out[o++] = cc0 && cc1 ? cc0 : 88;
    out[o++] = cc0 && cc1 ? cc1 : 88;
    const verdict = valid ? VALID_BYTES : INVALID_BYTES;
    out.set(verdict, o);
    o += verdict.length;
    start = end + 1;
  }

  const outName = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name + '.out';
  const outPath = path.join(outDir, outName);
  try {
    fs.writeFileSync(outPath, out.subarray(0, o));
  } catch (e) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outPath, out.subarray(0, o));
  }
}

main();
