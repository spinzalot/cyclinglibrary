// Library Sync on an iPhone or iPad: the three-page set-up tour (#tour in index.html), and opening Peloton in Safari
// rather than the Peloton app.
const $ = id => document.getElementById(id);
const PELOTON = 'members.onepeloton.com/home/', STEP = 'cyclingLibraryTour';

// iPadOS Safari calls itself a Mac; no real Mac has a touch screen.
export const IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const IN_SAFARI = !navigator.standalone && /Version\/.*Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPT\/|GSA\//.test(navigator.userAgent);

/** Opens Peloton's website in Safari; all: with #libfull, so Library Sync reads every ride.
 *  The Home page, because iOS hands the Peloton app any link to a page the app claims, /profile/workouts among them;
 *  /home/ isn't claimed (list: members.onepeloton.com/.well-known/apple-app-site-association, read Dec 23, 2026), and
 *  Library Sync works from any page there. Other browsers and the home-screen app aren't Safari, which the shortcut
 *  needs: x-safari-https: sends the address there. */
export function openPeloton(all) {
  location.href = (IN_SAFARI ? 'https://' : 'x-safari-https://') + PELOTON + (all ? '#libfull' : '');
}
export const pelotonAddress = all => 'https://' + PELOTON + (all ? '#libfull' : '');

/** page: { shortcut: the iCloud link, open(all), copy() } ; returns { show(), say(text) } */
export function makeTour(page) {
  const pages = [...$('tour').querySelectorAll('.tstep')];
  let at = 0;
  function show(n) {
    at = Math.max(0, Math.min(pages.length - 1, n));
    pages.forEach((p, i) => { p.hidden = i !== at; });
    $('tOf').textContent = `Step ${at + 1} of ${pages.length}`;
    $('tBack').disabled = !at;
    $('tNext').textContent = at === pages.length - 1 ? 'Done' : 'Next';
    $('tNote').textContent = '';
    $('tour').scrollTop = 0;
    // Steps 1 and 2 leave for another app, and Safari may reload the page meanwhile: come back to the same step.
    try { localStorage.setItem(STEP, at); } catch (e) {}
  }
  $('tShortcut').href = page.shortcut;
  $('tBack').onclick = () => show(at - 1);
  $('tNext').onclick = () => { if (at < pages.length - 1) return show(at + 1); show(0); $('tour').close(); };
  $('tClose').onclick = () => $('tour').close();
  $('tOpen').onclick = () => page.open(false);
  $('tCopy').onclick = () => page.copy();
  return {
    show() { let n = 0; try { n = +localStorage.getItem(STEP) || 0; } catch (e) {} show(n); if (!$('tour').open) $('tour').showModal(); },
    say(text) { $('tNote').textContent = text; },
  };
}
