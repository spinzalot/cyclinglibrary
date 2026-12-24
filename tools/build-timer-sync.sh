#!/bin/sh
# Minifies tools/timer-sync.js into timer-bookmark.js and tools/timer-sync-shortcut.txt (npx esbuild): the same code, the second to
# paste into the Apple Shortcut. A change to it means re-sharing the Shortcut (new link: SHORTCUT in timer.js). The same limits as
# build-library-sync.sh: no percent sign, no line break, under 5,000 characters.
set -e
cd "$(dirname "$0")/.."
code=$(npx --yes esbuild tools/timer-sync.js --minify --charset=ascii --log-level=warning)
node - "$code" <<'JS'
const { writeFileSync } = require('node:fs');
const mark = 'javascript:void(' + process.argv[2].trim().replace(/;$/, '') + ')';
const stop = m => { console.error(m); process.exit(1); };
if (mark.includes('%')) stop('the bookmark contains a percent sign');
if (/[\r\n]/.test(mark)) stop('the bookmark contains a line break');
if (mark.length >= 5000) stop(`the bookmark is ${mark.length} characters: Chrome on Android cuts at 5,000`);
writeFileSync('timer-bookmark.js', '// Built by tools/build-timer-sync.sh from tools/timer-sync.js: don\'t edit.\nexport const TIMER_SYNC = ' + JSON.stringify(mark) + ';\n');
writeFileSync('tools/timer-sync-shortcut.txt', process.argv[2].trim() + '\n');
console.log(`timer-bookmark.js: ${mark.length} characters`);
JS
