// Spots sign-in, sign-up and code pages. It looks at labels and never reads what is typed in a box.
// While one of these is showing, the normal page reader does not run at all, so a password can't reach the AI or the log.
export const SECRET = /pass ?(word|code|phrase|wd)|\bpwd\b|\botp\b|one.?time.?(pin|code)|(verification|authentication|security|access|2fa|mfa|digit) ?code|^(enter |your )*pin$/i;

// Runs inside the page, so it must stay self-contained. Called in two ways:
// with nothing extra it says what kind of page this is, in words that are safe to pass on;
// with want ("in", "up" or "email") it returns the boxes and the button themselves, for accounts.js to use.
function look({ secret: secretSource, want }) {
  const secret = new RegExp(secretSource, 'i');
  const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (el) => flat(el.labels?.[0]?.innerText || (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((i) => document.getElementById(i)?.innerText || '').join(' ') || el.getAttribute('aria-label') || el.placeholder);
  // Bait for robots: off the page, see-through, or hidden from screen readers.
  const bait = (el) => { const r = el.getBoundingClientRect(); if (r.right + scrollX <= 0 || r.bottom + scrollY <= 0 || el.closest('[aria-hidden="true"]')) return true; let o = 1; for (let p = el; p; p = p.parentElement) o *= Number(getComputedStyle(p).opacity); return o < 0.1; };
  const inputs = [...document.querySelectorAll('input')].filter((el) => !/^(hidden|submit|button|image|reset)$/.test(el.type) && !el.disabled && shown(el));
  const typed = inputs.filter((el) => !/^(checkbox|radio|file)$/.test(el.type));
  // "Show password" turns the box into an ordinary text box, so the type alone is not enough.
  const isPassword = (el) => el.type === 'password' || /(current|new)-password/.test(el.autocomplete) || /passw(or)?d|passcode/i.test([el.name, el.id, el.getAttribute('data-automation-id')].join(' '));
  // "Password for your portfolio, if it has one" on a long form is a question, not a sign-in.
  const portfolio = (el) => /portfolio|website|work samples?|case stud/i.test(label(el)) && typed.length > 3;
  const isCode = (el) => el.autocomplete === 'one-time-code' || (label(el).length < 60 && secret.test(label(el)) && !portfolio(el));
  const passwords = typed.filter(isPassword);
  // A password box inside a web component can be seen but is never filled. Knowing it is there keeps pictures and the page reader away.
  const inside = (root) => [...root.querySelectorAll('*')].some((el) => el.shadowRoot && ([...el.shadowRoot.querySelectorAll('input')].some((x) => (x.type === 'password' || x.autocomplete === 'one-time-code') && shown(x)) || inside(el.shadowRoot)));
  const sealed = !passwords.length && inside(document);
  const codes = typed.filter((el) => !isPassword(el) && isCode(el));
  const digits = typed.filter((el) => el.maxLength === 1 && el.getAttribute('role') !== 'spinbutton');
  const buttons = [...document.querySelectorAll('button, a, [role="button"], input[type="submit"]')].filter(shown).map((b) => flat(b.innerText || b.value || b.getAttribute('aria-label')));
  const has = (re) => buttons.some((b) => re.test(b));
  const body = flat(document.body?.innerText);
  const headings = [...document.querySelectorAll('h1, h2, h3, title')].map((h) => flat(h.innerText || h.textContent)).join(' | ');
  const panel = [...document.querySelectorAll('[data-automation-id="signInContent"]')].some(shown);
  const loginUrl = /(^|[/.])(log-?in|sign-?in|sign-?up|register|sso|oauth2?|authorize)([/.?]|$)/i.test(location.hostname + location.pathname);
  const others = typed.length + document.querySelectorAll('textarea, select, input[type="file"]').length;

  const words = (b) => flat(b.innerText || b.value || b.getAttribute('aria-label'));
  const GO = {
    in: /^(sign ?in|log ?in|continue|next|submit)( to (your )?(account|profile))?$/i,
    up: /^((create|open|make)( my| an| a| your)?( new| free| candidate)?( account| profile)?|sign ?(me )?up|register( now)?|join( now)?|continue|next|submit)$/i,
  };
  const press = 'button, input[type="submit"], input[type="button"], [role="button"], a';
  // The part of the page one sign-in or sign-up lives in: its form, or the smallest box that also holds the button.
  const around = (el) => {
    if (el.form) return el.form;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if ([...p.querySelectorAll(press)].some((b) => shown(b) && (GO.in.test(words(b)) || GO.up.test(words(b))))) return p;
    return document.body;
  };
  const groups = [...new Set(passwords.map(around))].map((el) => {
    const own = passwords.filter((p) => el.contains(p));
    const says = [...el.querySelectorAll('h1, h2, h3, h4, legend')].map((h) => flat(h.innerText)).join(' | ');
    const go = [...el.querySelectorAll(press)].filter(shown).map(words).filter((w) => GO.in.test(w) || GO.up.test(w));
    const make = /\b(create|register|sign ?up|join)\b/i;
    const up = own.length > 1 || own.some((p) => p.autocomplete === 'new-password') || make.test(says) && !/\b(sign|log) ?in\b/i.test(says) || (go.some((w) => make.test(w)) && !go.some((w) => /^(sign|log) ?in/i.test(w)));
    return { el, own, up };
  });
  if (groups.length === 1 && !groups[0].up && /create (an |your )?account|sign up|register/i.test(headings) && !/\b(sign|log) ?in\b/i.test(headings) && groups[0].own[0].autocomplete !== 'current-password') groups[0].up = true;
  const can = { in: groups.some((g) => !g.up), up: groups.some((g) => g.up) };

  let step = null; let emailOnly = false;
  if (sealed) step = 'sign_in';
  else if (passwords.length) step = can.up ? 'sign_up' : 'sign_in';
  else if (codes.length || digits.length >= 4) step = 'code';
  else if (!typed.length && !has(/^apply manually$/i) && has(/^(sign in|log in|continue|sign up) with (email|google|apple|linkedin|microsoft)/i)) step = 'choose';
  else if (!typed.length && /verify your (account|email)|verification (email|link)|(sent|emailed) you (a|an) (link|email)/i.test(body) && !has(/^(next|submit|save and continue)$/i)) step = 'verify_email';
  // Two-step sign-ins ask for the email first and the password on the next page.
  else if (typed.length === 1 && others === 1 && /e-?mail|user ?name|phone/i.test(`${label(typed[0])} ${typed[0].type} ${typed[0].name}`) && has(/^(next|continue|sign in|log in)$/i) && (loginUrl || /\b(sign|log) ?in\b/i.test(headings))) { step = 'sign_in'; emailOnly = true; }
  else if (panel) step = 'other';
  if (!step) return null;

  if (want) {
    const group = want === 'email' ? { el: around(typed[0] || document.body), own: [] } : groups.find((g) => g.up === (want === 'up'));
    const out = { email: [], user: [], pass: [], first: null, last: null, phone: null, ticks: [], missing: [], button: null, link: null, byEmail: null, max: 0, form: null, big: false };
    const links = [...document.querySelectorAll(press)].filter((b) => shown(b) && !b.disabled && !/\b(with|via|using)\b/i.test(words(b)));
    const go = { up: /^((create|open)( an| a| your| my)?( new)?( candidate)?( account| profile)|sign ?up( now| here)?|register( now| here)?|join( now)?|new (user|candidate|here)\b.{0,40}|not (yet )?(registered|a member)\b.{0,40}|(don't|do not) have an account\b.{0,40}|i('m| am) (a )?new\b.{0,30}|first[- ]time (user|here|applicant)\b.{0,30})$/i, in: /^((sign|log) ?in( here| now)?|(already|i) (have|registered)\b.{0,40}|(existing|returning) (user|candidate|applicant)\b.{0,30}|back to (sign|log) ?in)$/i };
    const near = (re, from) => { for (let p = from; p; p = p.parentElement) { const b = links.find((x) => p.contains(x) && re.test(words(x)) && (!x.href || !/^https?:/.test(x.href) || new URL(x.href).protocol === 'https:')); if (b) return b; } return null; };
    const other = groups[0]?.el || document.body;
    // Links to the other kind sit next to the form, but a form's own button ("Sign in") is not one of them.
    out.link = want === 'email' ? null : near(go[want], other.parentElement || other);
    out.byEmail = [...document.querySelectorAll(press)].find((b) => shown(b) && /^(sign in|log in|continue|sign up|register|create (an )?account) with (my |your |an )?e-?mail( address)?$/i.test(words(b))) || null;
    if (!group) return out;
    const { el } = group;
    out.form = el; out.pass = group.own;
    out.big = Boolean(el.querySelector('textarea, input[type="file"]'));
    const needed = (x) => x.required || x.getAttribute('aria-required') === 'true' || /\*\s*$/.test(x.labels?.[0]?.innerText || '');
    const about = (x) => `${label(x)} | ${x.name} | ${x.id} | ${x.autocomplete} | ${x.type}`;
    for (const x of typed) {
      if (!el.contains(x) || group.own.includes(x) || bait(x)) continue;
      const a = about(x);
      if (want === 'email' || /e-?mail/i.test(a)) out.email.push(x);
      else if (/user.?name|log.?in|user.?id/i.test(a)) out.user.push(x);
      else if (/first.?name|given.?name|\bfname\b/i.test(a)) out.first = x;
      else if (/last.?name|sur.?name|family.?name|\blname\b/i.test(a)) out.last = x;
      else if (/phone|mobile|\btel\b/i.test(a)) { if (needed(x) && !x.value) out.phone = x; } else if (needed(x) && !x.value) out.missing.push(label(x).slice(0, 60) || 'something without a label');
    }
    for (const x of el.querySelectorAll('select')) if (shown(x) && needed(x) && !x.value) out.missing.push(label(x).slice(0, 60) || 'a list');
    const radios = [...el.querySelectorAll('input[type="radio"]')].filter((x) => shown(x) && needed(x));
    for (const n of new Set(radios.map((x) => x.name))) if (!radios.some((x) => x.name === n && x.checked)) out.missing.push('a choice');
    // Drawn checkboxes often hide the real one, so what counts is whether its words show.
    for (const x of el.querySelectorAll('input[type="checkbox"]')) {
      const l = x.labels?.[0] || x.closest('label') || x.parentElement;
      if (!x.disabled && (shown(x) || shown(l)) && !x.closest('[aria-hidden="true"]')) out.ticks.push({ el: x, text: label(x) || flat(l.innerText), needed: needed(x), on: x.checked });
    }
    // A plain "Submit" could send an application, so it only counts on a page that is clearly about the account.
    const about2 = `${headings} | ${[...el.querySelectorAll('legend, h4')].map((x) => flat(x.innerText)).join(' | ')}`;
    const clear = /\b(account|regist(er|ration)|sign ?(in|up)|log ?in)\b/i.test(about2) && !/\bappl(y|ication)\b/i.test(about2);
    const fits = [...el.querySelectorAll(press)].filter((b) => shown(b) && !b.disabled && (clear || !/^submit/i.test(words(b))) && GO[want === 'up' ? 'up' : 'in'].test(words(b)));
    out.button = fits.find((b) => b.type === 'submit') || fits.at(-1) || null;
    const rules = flat(el.innerText);
    const most = [...rules.matchAll(/\b\d+\s*(?:-|\u2013|to|and)\s*(\d+)\s*(?:characters|chars)|\b(?:max(?:imum)?(?: of)?|no more than|at most|up to)\s*(\d+)\s*(?:characters|chars)/gi)].map((m) => Number(m[1] || m[2]));
    out.max = Math.min(...[...group.own.map((p) => p.maxLength), ...most].filter((n) => n > 0), 24);
    return out;
  }

  // A finished, closed or repeated application can still offer "make an account to follow it".
  let over = null;
  if (!panel && !loginUrl) {
    if (/no longer accepting|job is no longer|position has been filled/i.test(body)) over = 'closed';
    else if (/(?<!\b(have|if|whether|unless|had|when|did) )\byou(.ve| have)? (already|previously) applied\b(?![^.!?]*\?)/i.test(body)) over = 'already_applied';
    else if (/your application (was |has been )?(submitted|received)|thank(s| you) for (applying|your application)/i.test(body)) over = 'submitted';
  }
  const captcha = [...document.querySelectorAll('iframe')].some((f) => /captcha|turnstile/i.test(`${f.src} ${f.title}`) && !/size=invisible/i.test(f.src) && shown(f) && f.getBoundingClientRect().height > 40);
  const says = [...document.querySelectorAll('[data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [role="alert"], [aria-live="assertive"], [class*="error" i], .alert, .invalid-feedback, .help-block')].filter(shown).map((e) => flat(e.innerText)).filter((t) => t.length < 300).join(' ');
  // Only the kind of error leaves the page, never its words, in case a site repeats what was typed.
  const problem = !says ? null : /already (exists|registered|in use|have an account)|existing account|account exists/i.test(says) ? 'exists'
    : /verify|verification|activate|confirm your/i.test(says) ? 'unverified' : /\b(locked|lock(ed)? out|disabled|suspended)\b|too many/i.test(says) ? 'locked'
      : /wrong|incorrect|invalid|not (match|recogni|valid)|error|fail/i.test(says) ? 'rejected' : null;
  // A code from a phone or an app is not in any email.
  const byPhone = step === 'code' && /authenticator|\b(text|sms)\b|to your phone|phone (number )?ending/i.test(body) && !/e-?mail/i.test(body);
  return { step, over, captcha, problem, can, emailOnly, byPhone, sealed, born: performance.timeOrigin, heading: flat(document.querySelector('h1, h2, h3')?.innerText), title: flat(document.title) };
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
      const ask = frame.evaluate(look, { secret: SECRET.source });
      const got = await (inside ? soon(ask) : ask);
      if (got) return { ...got, frame, main: frame === page.mainFrame(), site: new URL(frame.url().startsWith('http') ? frame.url() : page.url()).hostname };
    } catch (e) { if (frame === page.mainFrame()) throw e; } // a small frame that went away is fine; the page itself is not
  }
  return null;
}

// The boxes and the button of one kind of sign-in, as handles that stop working if the page moves.
export async function signInParts(frame, want) {
  const h = await frame.evaluateHandle(look, { secret: SECRET.source, want });
  const one = async (key) => (await h.evaluateHandle((o, k) => o?.[k] || null, key)).asElement();
  const all = async (key) => [...(await (await h.evaluateHandle((o, k) => o?.[k] || [], key)).getProperties()).values()].map((x) => x.asElement()).filter(Boolean);
  const plain = await h.evaluate((o) => (o ? { big: o.big, max: o.max, missing: o.missing, ticks: o.ticks.map(({ text, needed, on }) => ({ text, needed, on })) } : { big: false, max: 24, missing: [], ticks: [] }));
  const tick = async (i) => (await h.evaluateHandle((o, n) => o.ticks[n].el, i)).asElement();
  return { ...plain, tick, email: await all('email'), user: await all('user'), pass: await all('pass'), first: await one('first'), last: await one('last'), phone: await one('phone'), button: await one('button'), link: await one('link'), byEmail: await one('byEmail') };
}
