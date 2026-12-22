// The Library Sync bookmark (FEATURES 21f). Built by tools/build-library-sync.sh into bookmark.js. Made from redditpz's
// tools/peloton-sync.js (Rides Sync, which it doesn't change or touch) without saved power, and sending class ids.
//
// Run on members.onepeloton.com while signed in. It reads your cycling workouts through Peloton's own API with the
// sign-in token Peloton keeps on that page (sent only to Peloton), and opens the Cycling Library with each class's id and
// your first and last ride of it packed into the link's #fragment, which browsers never send to any server.
//
// Only what's new: it remembers the newest ride it handed over (librarySyncedTo, in Peloton's own storage in this
// browser; Rides Sync keeps its own) and next time reads back to a week before that. It reads everything the first
// time, or when the page address has #libfull ("Read all my rides" on the library page).
//
// The same code is the "Library Sync" Apple Shortcut (its one action: "Run JavaScript on Webpage", from Safari's Share
// menu). There iOS defines completion() and stops a script that hasn't called it within a few seconds, so it's called at
// once and the work carries on in the page, as Rides Sync does.
//
// Must stay under 5,000 characters built: Chrome on Android cuts a bookmark there. No percent signs: Safari decodes
// them in a javascript: bookmark.
(() => {
  const SC = typeof completion == 'function', L = localStorage, box = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;inset:12px 12px auto;margin:auto;max-width:440px;padding:14px;background:#fff;color:#111;' +
    'font:16px/1.4 sans-serif;border:2px solid #0e6e7e;border-radius:12px';
  box.onclick = () => box.remove();
  document.body.appendChild(box);
  const say = t => { box.textContent = 'Cycling Library: ' + t; };
  if (SC) completion();
  if (!/(^|\.)onepeloton\.com$/.test(location.hostname)) return say('Open members.onepeloton.com, sign in, then ' + (SC ? 'run this shortcut' : 'tap this bookmark') + ' there.');
  // Every sign-in token in the page's storage (an old one can linger): unexpired and newest first; a 401 tries the next.
  const found = [];
  [L, sessionStorage].forEach(st => { for (let i = 0; i < st.length; i++) try {
    const j = JSON.parse(st.getItem(st.key(i))), b = j.body || j, t = b.access_token || b.token.access_token;
    if (!t || found.some(f => f.t == t)) continue;
    let x = +j.expiresAt || 0;
    try { x = x || JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp || 0; } catch (e) {}
    found.push({ t, x });
  } catch (e) {} });
  found.sort((a, b) => b.x - a.x);
  let at = 0, doing = 'your account';
  const call = p => fetch('https://api.onepeloton.com' + p, { credentials: 'include', signal: AbortSignal.timeout(15e3),
    headers: found[at] ? { Authorization: 'Bearer ' + found[at].t } : {} });
  // Peloton's 5xx and 429 get two more tries (after 1 s, then 3 s) unless quick.
  const api = async (p, quick) => {
    let r;
    for (let n = 0; ; n++) {
      r = await call(p);
      while (r.status == 401 && found[at + 1]) { at++; r = await call(p); }
      if ((r.status < 500 && r.status != 429) || n > 1 || quick) break;
      await new Promise(ok => setTimeout(ok, n ? 3e3 : 1e3));
    }
    if (r.status == 401) throw Error('Peloton says you are signed out. Sign in on this page and try again.');
    if (!r.ok) throw Error('Peloton answered ' + r.status + ' while reading ' + doing + '. Try again in a few minutes.');
    return r.json();
  };
  const pack = async text => {
    const cs = new CompressionStream('deflate-raw'), w = cs.writable.getWriter();
    w.write(new TextEncoder().encode(text)); w.close();
    let s = ''; for (const c of new Uint8Array(await new Response(cs.readable).arrayBuffer())) s += String.fromCharCode(c);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  (async () => {
    try {
      say('Reading your Peloton account…');
      const me = await api('/api/me'), KEY = 'librarySyncedTo:' + me.id;
      let saved = 0, skipped = 0;
      try { saved = +L.getItem(KEY) || 0; } catch (e) {}
      const full = /libfull/.test(location.hash) || !saved, cutoff = full ? 0 : saved - 604800;
      const url = (limit, p) => '/api/user/' + me.id + '/workouts?joins=peloton.ride&limit=' + limit + '&sort_by=-created&page=' + p;
      // A page Peloton can't return (one broken workout in it): its 100 workouts one at a time, skipping the broken ones.
      const page = async p => { try { return await api(url(100, p)); } catch (e) {
        if (!/answered 5/.test(e.message)) throw e;
        let data = [];
        for (let i = 0; i < 100; i++) try { data = data.concat((await api(url(1, p * 100 + i), 1)).data || []); }
          catch (x) { if (!/answered 5/.test(x.message) || ++skipped > 20) throw x; }
        return { data };
      } };
      doing = 'your rides';
      const first = await page(0), pages = Math.min(first.page_count || 1, 200);
      let all = first.data || [];
      for (let p = 1, d = all; p < pages && (full || (d.length && d[d.length - 1].start_time >= cutoff)); p += full ? 4 : 1) {
        say('Reading your rides… page ' + (p + 1) + ' of ' + (full ? pages : 'the newest'));
        const some = await Promise.all([0, 1, 2, 3].slice(0, full ? Math.min(4, pages - p) : 1).map(i => page(p + i)));
        some.forEach(r => { all = all.concat(d = r.data || []); });
      }
      const rides = {};
      let newest = saved;
      all.forEach(w => {
        const id = (w.ride || (w.peloton && w.peloton.ride) || {}).id, t = w.start_time;
        if (w.fitness_discipline != 'cycling' || !(t >= cutoff && t > 0)) return;
        newest = Math.max(newest, t);
        if (!/^[0-9a-f]{32}$/.test(id) || /^0+$/.test(id)) return;   // Just Ride has no class
        const r = rides[id] = rides[id] || [id, t, t];
        r[1] = Math.min(r[1], t); r[2] = Math.max(r[2], t);
      });
      const list = Object.values(rides);
      if (full && !list.length) throw Error('No cycling classes found in your Peloton workouts.');
      const data = await pack(JSON.stringify(list));
      say(list.length + ' classes. Opening the Cycling Library…');
      try { L.setItem(KEY, newest); } catch (e) {}
      location.href = 'https://spinzalot.github.io/cyclinglibrary/#ls=' + data + '&f=' + (full ? 1 : 0) + '&u=' + encodeURIComponent(me.username || '') +
        '&k=' + skipped + '&v=1';
    } catch (e) {
      say((e.name == 'TimeoutError' ? 'Peloton didn\'t answer in time. Try again.' : e.message) + ' (Tap to close.)');
    }
  })();
})();
