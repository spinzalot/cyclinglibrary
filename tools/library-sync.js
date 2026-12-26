// The Library Sync bookmark (FEATURES 21f). Built by tools/build-library-sync.sh into bookmark.js. Made from redditpz's
// tools/peloton-sync.js (Rides Sync, which it doesn't change or touch), sending class ids.
//
// Run on members.onepeloton.com while signed in. It reads your cycling workouts through Peloton's own API with the
// sign-in token Peloton keeps on that page (sent only to Peloton), and opens the Cycling Library with each class's id and
// your first and last ride of it packed into the link's #fragment, which browsers never send to any server.
//
// Only what's new: it remembers the newest ride it handed over (librarySyncedTo, in Peloton's own storage in this
// browser; Rides Sync keeps its own) and next time reads back to a week before that. It reads everything the first
// time, or when the page address has #libfull ("Read all my rides" on the library page).
//
// Power (21g, &v=2): every run also reads the watts, cadence and heart rate of your newest 5 finished classes and adds them as &pw=,
// with the max heart rate Peloton uses for you as &mhr=. It can't see whether you save power in the library, so the page decides:
// while that's off, it drops them unsent. The newest 5 come every time, so nothing here has to remember what was saved.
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
  // One ride: 5 s averages of Peloton's one-second readings (its own every_n=5 isn't an average), second 1 being the first of pedalling.
  const power = async w => {
    const u = '/api/workout/' + w.id, [g, d] = await Promise.all([api(u + '/performance_graph?every_n=1'), api(u).catch(() => ({}))]);
    const of = slug => {
      const v = ((g.metrics || []).find(m => m.slug == slug) || {}).values || [], a = [];
      if (v.length) g.seconds_since_pedaling_start.forEach((t, i) => {
        const x = t > 0 && (a[(t - 1) / 5 | 0] = a[(t - 1) / 5 | 0] || [0, 0]);
        if (x && v[i] != null) { x[0] += v[i]; x[1]++; }
      });
      return Array.from(a, x => x && x[1] ? Math.round(x[0] / x[1]) : 0);
    };
    return { w: w.id, c: idOf(w), at: w.start_time, ftp: (d.ftp_info || {}).ftp || 0, s: 5, p: of('output'), h: of('heart_rate'), r: of('cadence') };
  };
  // The class's id; '' for Just Ride, which has none.
  const idOf = w => { const id = (w.ride || (w.peloton && w.peloton.ride) || {}).id; return /^[0-9a-f]{32}$/.test(id) && !/^0+$/.test(id) ? id : ''; };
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
        const id = idOf(w), t = w.start_time;
        if (w.fitness_discipline != 'cycling' || !(t >= cutoff && t > 0)) return;
        newest = Math.max(newest, t);
        if (!id) return;
        const r = rides[id] = rides[id] || [id, t, t];
        r[1] = Math.min(r[1], t); r[2] = Math.max(r[2], t);
      });
      const list = Object.values(rides);
      if (full && !list.length) throw Error('No cycling classes found in your Peloton workouts.');
      const data = await pack(JSON.stringify(list));
      say('Reading the power of your newest rides…');
      const seen = {}, got = (await Promise.all(all.filter(w => w.fitness_discipline == 'cycling' && w.status == 'COMPLETE' && w.total_work > 0 && idOf(w) &&
        !seen[w.id] && (seen[w.id] = 1)).slice(0, 5).map(w => power(w).catch(() => 0)))).filter(x => x);
      got.forEach(x => { x.ftp = x.ftp || me.cycling_ftp || me.cycling_workout_ftp || 0; });
      const pw = got.length ? '&pw=' + await pack(JSON.stringify(got)) : '';
      say(list.length + ' classes. Opening the Cycling Library…');
      try { L.setItem(KEY, newest); } catch (e) {}
      location.href = 'https://spinzalot.github.io/cyclinglibrary/#ls=' + data + '&f=' + (full ? 1 : 0) + '&u=' + encodeURIComponent(me.username || '') +
        '&k=' + skipped + pw + '&mhr=' + (me.customized_max_heart_rate || me.default_max_heart_rate || 0) + '&v=2';
    } catch (e) {
      say((e.name == 'TimeoutError' ? 'Peloton didn\'t answer in time. Try again.' : e.message) + ' (Tap to close.)');
    }
  })();
})();
