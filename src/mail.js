// Reads one kind of email: the code or link a company sends to check an address. Off unless the person connects an inbox.
// - the person picks the inbox: a separate one for applications, or their normal one
// - the inbox is opened read-only. Only new mail is looked at, and only while a sign-in is waiting for it
// - a link counts only if it goes to the exact site being signed in to, a code only if the site itself, or the hiring system behind it, really sent it
// - no mail, code or link is returned to the AI, logged, saved or put in an error
import { loadConfig, saveConfig } from './store.js';
import { owner } from './safety.js';

const slot = (address) => `mailbox:${address.toLowerCase()}`;
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const gmail = async (address, password) => {
  const { ImapFlow } = await import('imapflow');
  const c = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: address, pass: password }, logger: false, disableAutoIdle: true });
  c.on('error', () => {}); // a dropped line is handled where it is used
  await c.connect();
  return c;
};

// Gmail writes its own check of the sender at the top. Only that first one counts, because a sender can add fakes below it.
export function realSender(headers) {
  const first = headers.find((h) => h.key === 'authentication-results')?.value || '';
  if (!/^\s*mx\.google\.com;/i.test(first)) return null;
  return first.match(/\bdmarc=pass\b[^;]*\bheader\.from=([a-z0-9.-]+)/i)?.[1].toLowerCase() || null;
}
const decode = (s) => s.replace(/&amp;/gi, '&').replace(/&#x3d;|&#61;/gi, '=');

// The one link in this email that confirms the address on this site, or null.
export function confirmLink(mail, site, accountSite) {
  const found = new Set();
  const consider = (url, words) => {
    let u; try { u = new URL(decode(url)); } catch { return; }
    if (accountSite(u.href) !== site) return;
    const all = `${u.pathname} ${words}`;
    if (/activat|verif|confirm/i.test(all) && !/reset|forgot|unsubscribe|delete|withdraw|opt.?out/i.test(all)) found.add(u.href);
  };
  for (const [, , url, words] of (mail.html || '').matchAll(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) consider(url, flat(words.replace(/<[^>]+>/g, ' ')));
  if (!found.size) for (const [url] of (mail.text || '').matchAll(/https:\/\/[^\s<>"')\]]+/g)) consider(url, '');
  return found.size === 1 ? [...found][0] : null; // two different ones: a person has to choose
}

// Who sends the mail for a site. Most send it from their own address.
const SENDERS = { 'myworkdayjobs.com': ['myworkday.com', 'workday.com'], 'myworkdaysite.com': ['myworkday.com', 'workday.com'], 'taleo.net': ['taleo.net', 'oracle.com'], 'oraclecloud.com': ['oraclecloud.com', 'oracle.com'], 'sapsf.com': ['sapsf.com', 'successfactors.com'], 'sapsf.eu': ['sapsf.eu', 'successfactors.eu', 'successfactors.com'] };
// The one code in this email, if that site really sent it, or null.
export function confirmCode(mail, site) {
  const host = site.split('/')[0]; const own = owner(host); const from = realSender(mail.headers || []);
  if (!from || !(SENDERS[own] || [own]).includes(owner(from))) return null;
  const words = flat(`${mail.subject || ''} . ${mail.text || (mail.html || '').replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')}`);
  // One system sends for many companies, so the email has to name this one.
  const company = SENDERS[own] ? plain(site.includes('/') ? site.split('/')[1] : site.split('.')[0]) : '';
  if (!plain(`${mail.from?.address} ${mail.from?.name} ${words}`).includes(company)) return null;
  const codes = new Set([...words.matchAll(/\bcode\b[^0-9]{0,80}?\b(\d{4,8})\b|\b(\d{4,8})\b[^0-9]{0,40}?\bcode\b/gi)].map((m) => m[1] || m[2]));
  return codes.size === 1 ? [...codes][0] : null;
}

export class Mailbox {
  constructor(vault, connect = gmail) { this.vault = vault; this.connect = connect; this.every = 4000; }
  address() { return loadConfig().mail?.address || null; }
  // Tries the password first, and says how much mail is in there so a main inbox can be spotted.
  async add(address, password) {
    let c;
    try { c = await this.connect(address, password); } catch { return { ok: false, why: 'Gmail did not accept that address and app password.' }; }
    let count = 0;
    try { count = (await c.mailboxOpen('INBOX', { readOnly: true })).exists; } catch { return { ok: false, why: 'The inbox could not be opened.' }; } finally { await c.logout().catch(() => {}); }
    return { ok: true, count };
  }
  async keep(address, password) {
    await this.vault.set(slot(address), password);
    if ((await this.vault.get(slot(address))) !== password) throw new Error('the keychain did not keep the password');
    saveConfig({ mail: { address } });
  }
  async off() { const a = this.address(); saveConfig({ mail: null }); if (a) await this.vault.remove(slot(a)); }

  // Waits for the email a site just sent. read(mail) picks out what is needed; the rest is dropped here.
  // Returns { got } or { why }.
  async wait({ email, since, read, ms = 90000 }) {
    const address = this.address();
    if (!address || address.toLowerCase() !== email.toLowerCase()) return { why: null };
    const password = await this.vault.get(slot(address));
    if (!password) return { why: 'the inbox password is no longer in the keychain' };
    let c;
    try { c = await this.connect(address, password); } catch { return { why: 'the inbox could not be opened. The user can connect it again with "opensubmit mail connect"' }; }
    const seen = new Set(); const until = Date.now() + ms;
    try {
      await c.mailboxOpen('INBOX', { readOnly: true });
      for (;;) {
        const uids = (await c.search({ since: new Date(since - 864e5) }, { uid: true })) || []; // IMAP only searches by day
        for (const uid of uids.slice(-20).reverse()) {
          if (seen.has(uid)) continue;
          seen.add(uid);
          const head = await c.fetchOne(String(uid), { internalDate: true, size: true }, { uid: true });
          if (!head || new Date(head.internalDate).getTime() < since - 30000 || head.size > 2e6) continue;
          const body = await c.fetchOne(String(uid), { source: true }, { uid: true });
          const { default: PostalMime } = await import('postal-mime');
          const got = body?.source && read(await PostalMime.parse(body.source));
          if (got) return { got };
        }
        if (Date.now() + this.every > until) return { why: 'no matching email arrived in time' };
        await new Promise((r) => setTimeout(r, this.every));
        await c.noop();
      }
    } catch { return { why: 'the inbox stopped answering' }; } finally { await c.logout().catch(() => {}); }
  }
}
