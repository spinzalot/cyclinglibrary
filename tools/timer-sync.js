// The Library Timer bookmark (FEATURES 21l): tap it on members.onepeloton.com during a class and it opens the Cycling Library's
// timer for that class at the point you've reached: timer.html?class=<class id>#at=<seconds>. Made from redditpz's tools/timer-sync.js
// (Timer Sync for sourdoughrides.com, which it doesn't change); only the address it opens differs. Power Zone classes work too:
// the timer page passes them on to sourdoughrides.com. Built by tools/build-timer-sync.sh into timer-bookmark.js.
// The same code is the "Library Timer" Apple Shortcut (its one action: "Run JavaScript on Webpage").
//
// "Seconds" is your pedaling time from Peloton's performance graph (seconds_since_pedaling_start), which
// matched the bike's elapsed time within a second in testing, pauses included. LAG adds the seconds that pass
// between reading it and the timer page starting (about 2 on an iPhone, measured on staging, Dec 3).
// Dec 19: Jim's ride with the Shortcut on sourdoughrides.com, a few minutes in and after a 30 s pause: to the second.
//
// No percent signs and no line breaks inside strings: Safari decodes % in a javascript: bookmark, and
// bookmarks drop line breaks.
(() => {
  const PAGE = 'https://spinzalot.github.io/cyclinglibrary/timer.html';
  const LAG = 2;   // seconds: the lookup and the timer page loading
  // As an Apple Shortcut ("Run JavaScript on Webpage"), Shortcuts stops the script within seconds unless it calls
  // completion(): call it at once, then keep working in the page like the bookmark (as Rides Sync does).
  const SC = typeof completion === 'function';
  if (SC) completion();
  // A full-screen overlay with one big centered card. No percent signs here (see above), so the card is
  // centered with flexbox and rounded with pixel radii.
  const old = document.getElementById('rpzTimerSync'); if (old) old.remove();
  const wrap = document.createElement('div');
  wrap.id = 'rpzTimerSync';
  wrap.innerHTML = '<style>' +
    '#rpzTimerSync{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;' +
    'background:rgba(15,23,42,.45);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);font-family:-apple-system,system-ui,sans-serif}' +
    '#rpzTimerSync .c{width:calc(100vw - 48px);max-width:360px;box-sizing:border-box;padding:30px 24px 26px;border-radius:24px;text-align:center;color:#fff;' +
    'background:linear-gradient(135deg,#0d9488,#22c55e);box-shadow:0 18px 50px rgba(0,0,0,.35);animation:rpzIn .45s cubic-bezier(.2,1.5,.4,1)}' +
    '#rpzTimerSync .c.bad{background:linear-gradient(135deg,#b91c1c,#f97316)}' +
    '#rpzTimerSync .r{width:58px;height:58px;margin:0 auto 18px;border:6px solid rgba(255,255,255,.3);border-top-color:#fff;border-radius:999px;animation:rpzSpin .8s linear infinite}' +
    '#rpzTimerSync .e{font-size:58px;line-height:1;margin:0 0 14px}' +
    '#rpzTimerSync .t{font-size:26px;font-weight:800;line-height:1.2;letter-spacing:-.01em}' +
    '#rpzTimerSync .s{font-size:17px;line-height:1.4;margin-top:10px;opacity:.92}' +
    '#rpzTimerSync .k{font-size:19px;font-weight:700;line-height:1.3;margin-top:12px}' +
    '#rpzTimerSync .a{font-size:17px;margin-top:6px;font-variant-numeric:tabular-nums}' +
    '@keyframes rpzSpin{to{transform:rotate(360deg)}}@keyframes rpzIn{from{transform:scale(.7);opacity:0}}' +
    '</style><div class="c"></div>';
  document.body.appendChild(wrap);
  const card = wrap.querySelector('.c');
  const esc = t => String(t).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
  // icon: 'spin' for the ring, or an emoji. bad: red card that closes on a tap.
  const show = (icon, title, sub, bad) => {
    card.className = 'c' + (bad ? ' bad' : '');
    card.innerHTML = (icon === 'spin' ? '<div class="r"></div>' : '<div class="e">' + icon + '</div>') +
      '<div class="t">' + esc(title) + '</div>' + (sub ? '<div class="s">' + esc(sub) + '</div>' : '');
  };
  // While syncing the card stays put and only its lines fill in: the class name, then the start time.
  const progress = (klass, at) => {
    card.className = 'c';
    card.innerHTML = '<div class="r"></div><div class="t">Syncing timer to your ride</div>' +
      (klass ? '<div class="k">' + esc(klass) + '</div>' : '<div class="s">Finding your class…</div>') +
      '<div class="a">' + (at ? 'Starting at ' + at : '&nbsp;') + '</div>';   // the line is kept from the start so the card doesn't grow
  };
  // A tap anywhere closes it. And Safari keeps this page in memory when the timer opens, so Back would show the
  // card again: take it off as the page is left, and again if the page comes back from that memory.
  wrap.onclick = () => wrap.remove();
  addEventListener('pagehide', () => wrap.remove(), { once: true });
  addEventListener('pageshow', e => { if (e.persisted) wrap.remove(); }, { once: true });
  const fail = msg => show('\u{1F6B2}', 'Hmm, not yet', msg + ' (Tap to close.)', true);
  if (!/(^|\.)onepeloton\.com$/.test(location.hostname)) {
    fail('Open members.onepeloton.com during your class, then run this ' + (SC ? 'shortcut' : 'bookmark') + ' there.');
    return;
  }
  // Peloton keeps its sign-in token in this page's storage, sometimes more than one (an old one can linger next to
  // the current one, as on a Windows Chrome). Collect them all, unexpired and newest first, and use the first one
  // Peloton accepts. Tokens are only ever sent to Peloton.
  const expOf = (j, t) => {
    if (j && j.expiresAt) return Number(j.expiresAt);
    try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp || 0; } catch (e) { return 0; }
  };
  const found = [];
  [localStorage, sessionStorage].forEach(st => { for (let i = 0; i < st.length; i++) { try {
    const j = JSON.parse(st.getItem(st.key(i))), b = j && (j.body || j);
    const t = b && (b.access_token || (b.token && b.token.access_token));
    if (t && !found.some(f => f.t === t)) found.push({ t: t, exp: expOf(j, t) });
  } catch (e) {} } });
  const nowS = Date.now() / 1000;
  found.sort((a, b) => ((b.exp > nowS) - (a.exp > nowS)) || (b.exp - a.exp));
  let token = found.length ? found[0].t : '';
  const call = (p, t) => {
    const c = new AbortController(); setTimeout(() => c.abort(), 10000);
    return fetch('https://api.onepeloton.com' + p, { credentials: 'include', headers: t ? { Authorization: 'Bearer ' + t } : {}, signal: c.signal });
  };
  const api = async p => {
    let r = await call(p, token);
    for (let i = 1; r.status === 401 && i < found.length; i++) { token = found[i].t; r = await call(p, token); }   // try the next token
    if (!r.ok) throw new Error(r.status === 401 ? 'Peloton says you are signed out. Sign in on this page and try again.' : 'Peloton answered ' + r.status);
    return r.json();
  };
  const mmss = s => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60); return m + ':' + String(s - 60 * m).padStart(2, '0'); };
  (async () => {
    try {
      progress('', '');
      const me = await api('/api/me');
      const list = await api('/api/user/' + me.id + '/workouts?limit=1&joins=peloton.ride');
      const w = list.data && list.data[0];
      const ride = (w && (w.ride || (w.peloton && w.peloton.ride))) || {};
      if (!w || w.status !== 'IN_PROGRESS') throw new Error('No class in progress. Start your class, then tap this again.');
      // Just Ride's class id is all zeros.
      if (!/^[0-9a-f]{32}$/.test(ride.id || '') || /^0+$/.test(ride.id)) throw new Error('This workout isn\'t a class (Just Ride or a scenic ride?), so there is no timer for it.');
      progress(ride.title || 'Your class', '');
      const g = await api('/api/workout/' + w.id + '/performance_graph?every_n=1');
      const ped = g.seconds_since_pedaling_start || [];
      const ridden = ped.length ? ped[ped.length - 1] : 0;
      if (!ridden) throw new Error('Peloton has no ride time yet. Pedal for a few seconds, then tap again.');
      const at = Math.floor(ridden) + LAG;
      if (ride.duration && at >= ride.duration) throw new Error('This class is already over.');
      progress(ride.title || 'Your class', mmss(at));
      location.href = PAGE + '?class=' + ride.id + '#at=' + at;
    } catch (e) {
      fail(e.name === 'AbortError' ? 'Peloton didn\'t answer in time. Try again.' :
        e.name === 'SyntaxError' ? 'Peloton sent an answer Timer Sync couldn\'t read. Try again.' : e.message);
    }
  })();
})();
