#!/bin/sh
# Minifies tools/library-sync.js into bookmark.js and tools/library-sync-shortcut.txt (npx esbuild): the same code, the
# second to paste into the Apple Shortcut. A change to it means re-sharing the Shortcut (new link: SHORTCUT in rides.js). Refuses a percent sign (Safari decodes it in a
# javascript: bookmark), a line break (browsers drop them) and 5,000 characters or more (Chrome on Android cuts there).
set -e
cd "$(dirname "$0")/.."
code=$(npx --yes esbuild tools/library-sync.js --minify --charset=ascii --log-level=warning)
node - "$code" <<'JS'
const { writeFileSync } = require('node:fs');
const mark = 'javascript:void(' + process.argv[2].trim().replace(/;$/, '') + ')';
const stop = m => { console.error(m); process.exit(1); };
if (mark.includes('%')) stop('the bookmark contains a percent sign');
if (/[\r\n]/.test(mark)) stop('the bookmark contains a line break');
if (mark.length >= 5000) stop(`the bookmark is ${mark.length} characters: Chrome on Android cuts at 5,000`);
writeFileSync('bookmark.js', '// Built by tools/build-library-sync.sh from tools/library-sync.js: don\'t edit.\nexport const LIBRARY_SYNC = ' + JSON.stringify(mark) + ';\n');
writeFileSync('tools/library-sync-shortcut.txt', process.argv[2].trim() + '\n');
console.log(`bookmark.js: ${mark.length} characters`);
JS
