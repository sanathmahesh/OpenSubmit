// Spots sign-in, sign-up and code pages. It looks at labels and never reads what is typed in a box.
// While one of these is showing, the normal page reader does not run at all, so a password can't reach the AI or the log.
export const SECRET = /pass ?(word|code|phrase|wd)|\bpwd\b|\botp\b|one.?time.?(pin|code)|(verification|authentication|security|access|2fa|mfa|digit) ?code|^(enter |your )*pin$/i;

// Runs inside the page, so it must stay self-contained.
function look(secretSource) {
  const secret = new RegExp(secretSource, 'i');
  const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (el) => flat(el.labels?.[0]?.innerText || (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((i) => document.getElementById(i)?.innerText || '').join(' ') || el.getAttribute('aria-label') || el.placeholder);
  const inputs = [...document.querySelectorAll('input')].filter((el) => !/^(hidden|submit|button|image|reset)$/.test(el.type) && !el.disabled && shown(el));
  const typed = inputs.filter((el) => !/^(checkbox|radio|file)$/.test(el.type));
  // "Show password" turns the box into an ordinary text box, so the type alone is not enough.
  const isPassword = (el) => el.type === 'password' || /(current|new)-password/.test(el.autocomplete) || /passw(or)?d|passcode/i.test([el.name, el.id, el.getAttribute('data-automation-id')].join(' '));
  const isCode = (el) => el.autocomplete === 'one-time-code' || (label(el).length < 60 && secret.test(label(el)));
  const passwords = typed.filter(isPassword);
  const codes = typed.filter((el) => !isPassword(el) && isCode(el));
  const digits = typed.filter((el) => el.maxLength === 1 && el.getAttribute('role') !== 'spinbutton');
  const buttons = [...document.querySelectorAll('button, a, [role="button"], input[type="submit"]')].filter(shown).map((b) => flat(b.innerText || b.value || b.getAttribute('aria-label')));
  const has = (re) => buttons.some((b) => re.test(b));
  const body = flat(document.body?.innerText);
  const headings = [...document.querySelectorAll('h1, h2, h3, title')].map((h) => flat(h.innerText || h.textContent)).join(' | ');
  const panel = [...document.querySelectorAll('[data-automation-id="signInContent"]')].some(shown);
  const loginUrl = /(^|[/.])(log-?in|sign-?in|sign-?up|register|sso|oauth2?|authorize)([/.?]|$)/i.test(location.hostname + location.pathname);
  const others = typed.length + document.querySelectorAll('textarea, select, input[type="file"]').length;

  let step = null;
  if (passwords.length) step = passwords.length > 1 || passwords.some((p) => p.autocomplete === 'new-password') || /create (an |your )?account|sign up|register/i.test(headings) ? 'sign_up' : 'sign_in';
  else if (codes.length || digits.length >= 4) step = 'code';
  else if (!typed.length && !has(/^apply manually$/i) && has(/^(sign in|log in|continue|sign up) with (email|google|apple|linkedin|microsoft)/i)) step = 'choose';
  else if (!typed.length && /verify your (account|email)|verification (email|link)|(sent|emailed) you (a|an) (link|email)/i.test(body) && !has(/^(next|submit|save and continue)$/i)) step = 'verify_email';
  // Two-step sign-ins ask for the email first and the password on the next page.
  else if (typed.length === 1 && others === 1 && /e-?mail|user ?name|phone/i.test(`${label(typed[0])} ${typed[0].type} ${typed[0].name}`) && has(/^(next|continue|sign in|log in)$/i) && (loginUrl || /\b(sign|log) ?in\b/i.test(headings))) step = 'sign_in';
  else if (panel) step = 'other';
  if (!step) return null;

  // A finished, closed or repeated application can still offer "make an account to follow it".
  let over = null;
  if (!panel && !loginUrl) {
    if (/no longer accepting|job is no longer|position has been filled/i.test(body)) over = 'closed';
    else if (/you(.ve| have)? (already|previously) applied/i.test(body)) over = 'already_applied';
    else if (/your application (was |has been )?(submitted|received)|thank(s| you) for (applying|your application)/i.test(body)) over = 'submitted';
  }
  const captcha = [...document.querySelectorAll('iframe')].some((f) => /captcha|turnstile/i.test(`${f.src} ${f.title}`) && !/size=invisible/i.test(f.src) && shown(f) && f.getBoundingClientRect().height > 40);
  const says = [...document.querySelectorAll('[data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [role="alert"], .error')].filter(shown).map((e) => flat(e.innerText)).join(' ');
  // Only the kind of error leaves the page, never its words, in case a site repeats what was typed.
  const problem = !says ? null : /already (exists|registered|in use|have an account)|existing account|account exists/i.test(says) ? 'exists'
    : /verify|verification|activate|confirm your/i.test(says) ? 'unverified' : /lock|disabled|too many/i.test(says) ? 'locked'
      : /wrong|incorrect|invalid|not (match|recogni|valid)|error|fail/i.test(says) ? 'rejected' : null;
  return { step, over, captcha, problem, heading: flat(document.querySelector('h1, h2, h3')?.innerText), title: flat(document.title) };
}

// Looks in frames too, because some sites put their sign-in inside one.
const soon = (work) => { let t; work.catch(() => {}); return Promise.race([work, new Promise((r) => { t = setTimeout(r, 800); })]).finally(() => clearTimeout(t)); };
export async function findSignIn(page) {
  for (const frame of page.frames()) {
    try {
      const inside = frame !== page.mainFrame();
      if (inside) { // an empty or stuck frame may never answer, so it only gets a moment
        if (/^about:blank|captcha|turnstile/i.test(frame.url() || 'about:blank')) continue;
        const b = await soon(frame.frameElement().then((e) => e.boundingBox()));
        if (!b || b.width < 100 || b.height < 60) continue;
      }
      const ask = frame.evaluate(look, SECRET.source);
      const got = await (inside ? soon(ask) : ask);
      if (got) return { ...got, main: frame === page.mainFrame(), site: new URL(frame.url().startsWith('http') ? frame.url() : page.url()).hostname };
    } catch (e) { if (frame === page.mainFrame()) throw e; } // a small frame that went away is fine; the page itself is not
  }
  return null;
}
