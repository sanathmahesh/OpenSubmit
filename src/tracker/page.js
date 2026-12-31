// Everything from a job site is put on the page as plain text, never as HTML.
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.flat().filter((k) => k != null && k !== '')); return e; };
const NAMES = { unfinished: 'Not finished', ready: 'Ready to send', unclear: 'Maybe sent', refused: 'Not accepted', not_applied: 'Not applied', applied: 'Applied', responded: 'They replied', assessment: 'Assessment', interview: 'Interviewing', offer: 'Offer', hired: 'Hired', rejected: 'Rejected', timeout: 'No reply', discarded: 'Withdrawn' };
const GROUPS = [['All', null], ['Not sent', ['unfinished', 'ready', 'unclear', 'refused', 'not_applied']], ...['applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected', 'timeout', 'discarded'].map((s) => [NAMES[s], [s]])];
const date = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const when = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

let data = { applications: [], questions: [], runs: [], to_check: [], results: [], statuses: [] }; let seen = ''; let group = 'All'; let openId = null; let typing = false;

const notice = (text) => { $('#notice').textContent = text; $('#notice').hidden = !text; };
const lost = (text) => { $('#main').hidden = true; $('#add-open').hidden = true; notice(`${text} To open it again, run "opensubmit tracker" in a terminal, or ask your AI to show your applications.`); };
async function call(path, body, raw) {
  let r;
  try { r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'x-opensubmit-key': sessionStorage.key_ || '', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); } catch { lost('OpenSubmit has been closed.'); throw new Error('closed'); }
  if (raw && r.ok) return r.blob();
  const v = await r.json();
  if (r.status === 401) lost(v.message);
  if (!r.ok) throw new Error(v.message);
  return v;
}
const attempt = (run) => async (...a) => { try { notice(''); await run(...a); } catch (e) { if (!$('#main').hidden) notice(e.message); } };

async function refresh(force) {
  const v = await call('/api/list'); const now = JSON.stringify(v);
  if (now === seen && !force) return;
  data = v; seen = now; draw();
}

function draw() {
  const run = data.runs[0]; $('#run').hidden = !run;
  if (run) {
    const line = (r) => `${when(r.started)}: ${r.state === 'running' ? 'running now' : r.state}. ${r.found} new jobs, ${r.sent} sent, ${r.waiting} waiting for you.${r.message ? ` ${r.message}` : ''}`;
    $('#run').replaceChildren(el('h2', { textContent: 'Latest run' }), el('p', { textContent: line(run) }), ...(data.runs.length > 1 ? [el('details', {}, el('summary', { textContent: 'Earlier runs' }), data.runs.slice(1).map((r) => el('p', { className: 'soft', textContent: line(r) })))] : []));
  }
  const waiting = data.applications.filter((a) => a.waiting);
  $('#waiting').hidden = !waiting.length && !data.questions.length;
  $('#waiting ul').replaceChildren(
    ...data.questions.map((q) => el('li', {}, el('strong', { textContent: q.question }), q.options.length ? el('div', { textContent: `Choices: ${q.options.join(', ')}` }) : '', el('div', { className: 'soft', textContent: `${q.why ? `${q.why} ` : ''}${data.can_answer ? '' : 'Tell your AI the answer.'}${q.jobs.length ? ` Needed for ${q.jobs.join('; ')}.` : ''}`.trim() }), data.can_answer ? answerForm(q) : '')),
    ...waiting.map((a) => el('li', {}, el('strong', { textContent: name(a) }), el('div', { textContent: a.waiting }), a.url ? el('a', { href: a.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open the job' }) : '')));
  $('#check').hidden = !data.to_check.length; $('#check ul').replaceChildren(...data.to_check.map(checkForm));
  $('#results').hidden = !data.results.length; $('#results').replaceChildren(el('h2', { textContent: 'How it is going' }), ...data.results.map((t) => el('p', { textContent: t })));
  $('#filters').replaceChildren(...GROUPS.map(([label, of]) => [label, data.applications.filter((a) => !of || of.includes(a.status)).length]).filter(([label, n]) => n || label === 'All' || label === group)
    .map(([label, n]) => { const b = el('button', { type: 'button', textContent: `${label} ${n}`, onclick: () => { group = label; draw(); } }); b.setAttribute('aria-pressed', String(label === group)); return b; }));
  drawList();
}
function checkForm(c) {
  const box = el('textarea', { value: c.answer, rows: c.answer.length > 90 ? 4 : 1, maxLength: 5000, oninput: () => { typing = true; } }); box.setAttribute('aria-label', c.question);
  const send = (ok) => attempt(async () => { await call('/api/check', { id: c.id, ok, answer: box.value, was: c.answer }); typing = false; await refresh(true); });
  return el('li', {}, el('strong', { textContent: c.question }), c.job ? el('div', { className: 'soft', textContent: `Used for ${c.job}` }) : '', box,
    el('div', { className: 'row' }, el('button', { type: 'button', textContent: 'Right, use it again', onclick: send(true) }), el('button', { type: 'button', textContent: 'Never reuse', onclick: send(false) }), el('span', { className: 'soft', textContent: 'If it is wrong, fix it first.' })));
}
function answerForm(q) {
  const box = el(q.options.length ? 'select' : 'input', { required: true, name: 'value' }, q.options.map((o) => el('option', { value: o, textContent: o }))); box.setAttribute('aria-label', q.question); box.oninput = () => { typing = true; };
  const keep = el('input', { type: 'checkbox', oninput: () => { typing = true; } });
  return el('form', { className: 'row', onsubmit: (e) => { e.preventDefault(); attempt(async () => { await call('/api/answer', { id: q.id, value: box.value, keep: keep.checked }); typing = false; await refresh(true); })(); } }, box, q.keep_for ? el('label', {}, keep, ` Use this for later jobs in ${q.keep_for} too`) : '', el('button', { textContent: 'Save answer' }));
}
const name = (a) => [a.title, a.company].filter(Boolean).join(', ');

function drawList() {
  const of = GROUPS.find(([l]) => l === group)[1]; const words = $('#find').value.toLowerCase().split(/\s+/).filter(Boolean);
  const show = data.applications.filter((a) => (!of || of.includes(a.status)) && words.every((w) => `${name(a)} ${a.note || ''}`.toLowerCase().includes(w)));
  $('#list').replaceChildren(...show.map(row));
  $('#empty').hidden = !!show.length; $('#empty').textContent = data.applications.length ? 'Nothing matches.' : 'No applications yet. Ask your AI to apply to a job, and it shows up here.';
}

function row(a) {
  const li = el('li'); const box = el('div', { className: 'details', hidden: true });
  const toggle = el('button', { type: 'button', className: 'open', textContent: a.title }); toggle.setAttribute('aria-expanded', 'false');
  const open = async (on) => {
    openId = on ? a.id : openId === a.id ? null : openId; box.hidden = !on; toggle.setAttribute('aria-expanded', String(on));
    if (on) { const d = await call(`/api/application?id=${encodeURIComponent(a.id)}`); box.replaceChildren(...detail(d)); }
  };
  toggle.onclick = attempt(() => open(box.hidden));
  const pick = el('select', { className: a.status }); pick.setAttribute('aria-label', `Status of ${a.title}`);
  if (!data.statuses.includes(a.status)) pick.append(el('option', { value: '', textContent: NAMES[a.status] || a.status, disabled: true, selected: true }));
  pick.append(...data.statuses.map((s) => el('option', { value: s, textContent: NAMES[s], selected: s === a.status })));
  if (['you', 'your AI', 'an email'].includes(a.set_by)) pick.append(el('option', { value: 'undo', textContent: a.added_by_hand ? 'Remove from the list' : 'Undo, use the log' }));
  pick.onchange = attempt(async () => { try { await call('/api/status', { id: a.id, status: pick.value }); } finally { if (!$('#main').hidden) await refresh(true); } });
  li.append(el('div', { className: 'job' }, el('div', {}, toggle, el('div', { className: 'soft', textContent: [a.company, a.score != null ? `match ${a.score}` : '', a.note ? 'has a note' : ''].filter(Boolean).join(' · ') })), el('span', { className: 'soft', textContent: date(a.since) }), pick), box);
  if (openId === a.id) attempt(open)(true);
  return li;
}

function resumePart(d) {
  const r = d.resume; const why = el('p', { className: 'soft', textContent: r.by === 'best fit' ? `${r.using} was picked because ${r.why}.` : `${r.using} (${r.why}).` });
  if (!r.names || r.names.length < 2) return [why];
  const pick = el('select', {}, r.names.map((n) => el('option', { value: n, textContent: n, selected: n === r.using }))); pick.setAttribute('aria-label', 'Resume for this job');
  pick.onchange = attempt(async () => { await call('/api/resume', { id: d.id, name: pick.value }); why.textContent = `${pick.value} is used the next time this form is filled. If the form is open and already has a resume, remove it there first.`; });
  return [why, pick];
}
function detail(d) {
  const note = el('textarea', { value: d.note || '', maxLength: 2000, placeholder: 'Interview dates, who you spoke to ...', oninput: () => { typing = true; } }); note.setAttribute('aria-label', 'Note');
  const save = el('button', { type: 'button', textContent: 'Save note', onclick: attempt(async () => { await call('/api/status', { id: d.id, note: note.value }); typing = false; await refresh(true); }) });
  const docs = d.files.filter((f) => f.kind !== 'picture'); const pics = d.files.filter((f) => f.kind === 'picture');
  const get = (f) => call(`/api/file?id=${encodeURIComponent(d.id)}&name=${encodeURIComponent(f.name)}`, null, true);
  const head = (t) => el('h3', { textContent: t });
  return [
    el('p', { className: 'soft', textContent: `${NAMES[d.status] || d.status} since ${date(d.since)}${d.set_by ? `, from ${d.set_by}` : ''}.` }),
    ...(d.went.length ? [head('How it went'), ...d.went.map((t) => el('p', { textContent: t }))] : []),
    d.url ? el('p', {}, el('a', { href: d.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open the job' })) : '',
    head('Note'), note, save,
    ...(d.resume ? [head('Resume'), ...resumePart(d)] : []),
    ...(docs.length ? [head('Files made for this job'), ...docs.map((f) => el('p', {}, el('button', { type: 'button', textContent: `Download ${f.kind}: ${f.name}`, onclick: attempt(async () => { const u = URL.createObjectURL(await get(f)); el('a', { href: u, download: f.name }).click(); setTimeout(() => URL.revokeObjectURL(u), 10000); }) })))] : []),
    ...(d.pages.length ? [head('Questions and answers'), ...d.pages.map((p) => el('details', {}, el('summary', { textContent: `${p.name} (${p.fields.length})` }),
      el('table', {}, p.fields.map((f) => el('tr', {}, el('th', { scope: 'row', textContent: f.question }), el('td', { textContent: f.answer || (f.required ? 'Blank, but it was required' : 'Blank') }), el('td', { textContent: f.answer ? f.answered_by : '' }))))))] : []),
    ...(pics.length ? [head('Pictures'), ...pics.map((f) => { const b = el('details', {}, el('summary', { textContent: f.name === 'before-submit.png' ? 'Before Submit' : 'After Submit' })); b.addEventListener('toggle', attempt(async () => { if (b.open && !b.querySelector('img')) b.append(el('img', { alt: `The form ${f.name.split('-')[0]} Submit`, src: URL.createObjectURL(await get(f)) })); })); return b; })] : []),
    ...(d.history.length || d.events.length ? [head('History'), el('table', {}, d.history.map((h) => el('tr', {}, el('th', { scope: 'row', textContent: when(h.at) }), el('td', { textContent: h.status === 'undo' ? 'Status undone' : NAMES[h.status] || h.status }), el('td', { textContent: h.by }))),
      [...d.events].reverse().map((v) => el('tr', {}, el('th', { scope: 'row', textContent: when(v.at) }), el('td', { textContent: [v.what, v.detail].filter(Boolean).join(': ') }), el('td', { textContent: 'the log' }))))] : []),
    d.folder ? el('p', { className: 'soft', textContent: `Kept in ${d.folder}` }) : '',
  ].filter(Boolean);
}

$('#find').oninput = drawList;
$('#add-open').onclick = () => { $('#add').hidden = false; $('#add input').focus(); };
$('#add-close').onclick = () => { $('#add').hidden = true; };
$('#add').onsubmit = (e) => { e.preventDefault(); const f = e.target; attempt(async () => { await call('/api/add', Object.fromEntries([...new FormData(f)].filter(([, v]) => v))); f.reset(); f.hidden = true; await refresh(true); })(); };
const quiet = () => { if (!document.hidden && !$('#main').hidden && !openId && !typing && document.activeElement?.tagName !== 'SELECT') refresh().catch(() => {}); };
setInterval(quiet, 15000); document.addEventListener('visibilitychange', quiet);

const link = location.hash.slice(1); history.replaceState(null, '', '/');
try {
  if (link) sessionStorage.key_ = (await call('/api/start', { link })).key;
  await refresh(); $('#main').hidden = false;
} catch (e) { if (!$('#notice').textContent) lost(e.message); }
