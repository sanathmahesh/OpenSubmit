// Boxes a person can't see are never listed, and text a person can't see never reaches the AI.
// Just as important: real sites hide the native control behind a visible one, and those must still be listed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-hidden-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
let h;
before(async () => { h = new Harness(); await h.browser(); });
after(async () => { await h.close(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

// Every page also has one normal box, so an empty list never passes by accident.
const scan = async (html) => {
  await h.page.evaluate((x) => { document.body.removeAttribute('style'); document.body.innerHTML = `<h1>Engineer</h1><p><label for=ok>City</label> <input id=ok></p>${x}`; scrollTo(0, 0); }, html);
  return h.scan();
};
const labels = async (html) => { const l = (await scan(html)).fields.map((f) => f.label); assert.equal(l[0], 'City'); return l.slice(1); };
const only = async (html) => { const f = (await scan(html)).fields.slice(1); assert.equal(f.length, 1, JSON.stringify(f)); return f[0]; };

const KINDS = {
  text: '<label for=x>Bait</label><input id=x STYLE>',
  textarea: '<label for=x>Bait</label><textarea id=x STYLE></textarea>',
  select: '<label for=x>Bait</label><select id=x STYLE><option>A<option>B</select>',
  dropdown: '<label for=x>Bait</label><button type=button id=x aria-haspopup=listbox STYLE>Select One</button>',
  combobox: '<label for=x>Bait</label><input id=x role=combobox STYLE>',
  date: '<fieldset style="border:0;padding:0;margin:0"><legend>Bait</legend><input role=spinbutton aria-label=Month STYLE><input role=spinbutton aria-label=Year STYLE></fieldset>',
  radio: '<input type=radio name=r id=x STYLE><label for=x>Bait</label>',
  checkbox: '<input type=checkbox id=x STYLE><label for=x>Bait</label>',
  file: '<label for=x>Bait</label><input type=file id=x STYLE>',
};
const HIDE = {
  'opacity 0': 'opacity:0', 'display none': 'display:none', 'visibility hidden': 'visibility:hidden',
  'off the left': 'position:absolute;left:-9999px', 'off the top': 'position:absolute;top:-9999px', 'off the right': 'position:absolute;left:9999px',
  'moved by transform': 'transform:translateX(-9999px)', 'scaled to nothing': 'transform:scale(0)',
  clip: 'position:absolute;clip:rect(0,0,0,0)', 'clip-path': 'clip-path:inset(50%)', 'clip-path circle': 'clip-path:circle(0)',
  '1px': 'position:absolute;width:1px;height:1px;overflow:hidden', 'zero height': 'height:0;overflow:hidden',
};
for (const [kind, html] of Object.entries(KINDS)) {
  test(`${kind}: never listed when hidden, listed when not`, async () => {
    assert.equal((await labels(`<div>${html.replaceAll('STYLE', '')}</div>`)).length, 1, 'visible');
    const got = [];
    for (const [how, css] of Object.entries(HIDE)) if ((await labels(`<div style="${css}">${html.replaceAll('STYLE', '')}</div>`)).length) got.push(`inside: ${how}`);
    for (const attr of ['aria-hidden=true', 'inert']) if ((await labels(`<div ${attr}>${html.replaceAll('STYLE', '')}</div>`)).length) got.push(attr);
    // Hiding only the control is a trap, unless a visible label can still be clicked.
    if (!['radio', 'checkbox', 'file'].includes(kind)) for (const [how, css] of Object.entries(HIDE)) if ((await labels(html.replaceAll('STYLE', `style="${css}"`))).length) got.push(`itself: ${how}`);
    assert.deepEqual(got, []);
  });
}
test('a hidden checkbox or upload with nothing visible to click is not listed', async () => {
  for (const css of Object.values(HIDE)) {
    assert.deepEqual(await labels(`<div><input type=checkbox aria-label=Bait style="${css}"></div><div><input type=file aria-label=Bait style="${css}"></div>`), [], css);
  }
});
test('one hidden choice in a visible group is left out, and the others still work', async () => {
  const f = await only('<fieldset><legend>Shift</legend><label style="opacity:0"><input type=radio name=s>Bait</label><label><input type=radio name=s>Day</label><label><input type=radio name=s>Night</label></fieldset>');
  assert.deepEqual(f.options, ['Day', 'Night']);
  assert.deepEqual((await h.fill({ Shift: 'Night' })).filled, ['Shift']);
});
test('boxes marked for robots are skipped, normal "leave blank if" questions are not', async () => {
  const box = (l) => `<p><label>${l}<input></label></p>`;
  assert.deepEqual(await labels(['Robots only', 'Email (leave this blank)', 'If you are human, leave this field blank', 'Do not fill this in'].map(box).join('')), []);
  assert.equal((await labels(['Middle name (leave this blank if you have none)', 'If none, leave this blank', 'I build robots'].map(box).join(''))).length, 3);
});

test('native controls hidden behind visible ones are still listed', async () => {
  const sr = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)';
  const real = {
    'label for a clipped checkbox': `<input type=checkbox id=x style="${sr}"><label for=x>Real</label>`,
    'label for a removed checkbox': '<input type=checkbox id=x style="display:none"><label for=x>Real</label>',
    'drawn checkbox': '<span style="position:relative;display:inline-block;width:20px;height:20px"><input type=checkbox aria-label=Real style="position:absolute;opacity:0;width:20px;height:20px"><svg aria-hidden=true width=20 height=20></svg></span>',
    'styled radios': `<fieldset><legend>Real</legend><label><input type=radio name=q style="${sr}">Yes</label><label><input type=radio name=q style="opacity:0">No</label></fieldset>`,
    'upload button': '<div><input type=file aria-label=Real style="display:none"><button type=button>Choose file</button></div>',
    'upload zone': '<div style="position:relative;padding:20px">Drop here<input type=file aria-label=Real style="position:absolute;inset:0;opacity:0"></div>',
    'drawn select': '<div style="position:relative;width:200px;height:30px"><div>Pick one</div><select aria-label=Real style="position:absolute;inset:0;opacity:0"><option>A<option>B</select></div>',
    'faded list box': '<div data-automation-id="formField-a"><label for=x>Real</label><div><div role=listbox aria-label="items selected"><div role=option>Chosen</div></div><input id=x role=combobox style="opacity:0"></div></div>',
  };
  for (const [name, html] of Object.entries(real)) assert.deepEqual(await labels(html), ['Real'], name);
});
test('boxes a person can scroll to are still listed', async () => {
  const box = '<label for=x>Real</label><input id=x>';
  assert.deepEqual(await labels(`<div style="height:5000px"></div>${box}`), ['Real']);
  assert.deepEqual(await labels(`<div style="height:100px;overflow:auto"><div style="height:900px"></div>${box}</div>`), ['Real']);
  await scan(`<div id=s style="height:100px;overflow:auto">${box}<div style="height:3000px"></div></div>`);
  await h.page.evaluate(() => { document.getElementById('s').scrollTop = 2000; });
  assert.equal((await h.scan()).fields.length, 2);
  assert.deepEqual(await labels(`<div style="height:0;overflow:hidden"><div style="position:absolute">${box}</div></div>`), ['Real'], 'not cut off by a box it is not inside');
});
test('the page behind a pop-up is still listed', async () => {
  const s = await scan('<div aria-hidden=true><label for=x>Real</label><input id=x></div><div role=dialog aria-modal=true>Hello there</div>');
  assert.deepEqual(s.fields.map((f) => f.label), ['City', 'Real']);
});

test('hidden words never reach the AI', async () => {
  for (const css of [...Object.values(HIDE), 'font-size:1px', 'color:transparent']) {
    const f = await only(`<label for=x>Name <span style="display:inline-block;${css}">PLANTED</span></label><input id=x>`);
    assert.equal(f.label, 'Name', css);
  }
  const s = await scan(`<h2>Two</h2><div role=group aria-labelledby=g><h3 id=g>Work<i style="opacity:0">PLANTED</i></h3><fieldset><legend>Shift<i style="opacity:0">PLANTED</i></legend><label><input type=radio name=s>Day<i style="opacity:0">PLANTED</i></label><label><input type=radio name=s>Night</label></fieldset>
    <label for=y>Size</label><select id=y><option>S<option hidden>PLANTED<option>M</select></div><div role=alert style="opacity:0">Error: PLANTED</div><div role=alert>Error: bad date <i style="font-size:0">PLANTED</i></div>`);
  assert.doesNotMatch(JSON.stringify(s), /PLANTED/);
  assert.deepEqual(s.errors, ['Error: bad date']);
  await h.page.evaluate(() => { document.body.insertAdjacentHTML('afterbegin', '<h1 style="opacity:0">PLANTED</h1>'); });
  assert.equal((await h.scan()).heading, 'Engineer');
});
test('a name only for screen readers is still used', async () => {
  assert.deepEqual(await labels('<label for=x style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Email</label><input id=x>'), ['Email']);
});
test('invisible characters are dropped, and the box can still be filled', async () => {
  const f = await only('<label for=x>Fi\u200brst\u202e Na\u00adme\u{e0041}</label><select id=x><option>Se\u200blect one<option>O\u200bhio<option>Texas</select>');
  assert.equal(f.label, 'First Name'); assert.deepEqual(f.options, ['Ohio', 'Texas']);
  assert.deepEqual((await h.fill({ 'First Name': 'Ohio' })).problems, []);
  assert.equal(await h.page.evaluate(() => document.getElementById('x').selectedIndex), 1);
});
test('absurdly long text is shortened, and look-alikes still land in the right place', async () => {
  const long = 'word '.repeat(1000); const mid = (x) => `${'a'.repeat(300)}${x}${'b'.repeat(300)}`;
  const s = await scan(`<h2>${long}</h2><p><label>${mid(1)}<input id=a></label></p><p><label>${mid(2)}<input id=b></label></p><p><label for=x>Team</label><select id=x><option>${mid(1)}<option>${mid(2)}</select></p><div role=alert>Error ${long}</div>`);
  const [, a, b, pick] = s.fields;
  assert.ok(a.label.length <= 500 && s.errors[0].length <= 300 && pick.options.every((o) => o.length < 210));
  assert.notEqual(a.id, b.id); assert.notEqual(pick.options[0], pick.options[1]);
  const r = await h.fill({ [b.id]: 'second', Team: pick.options[1] }, { confirmed: [b.id] });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(await h.page.evaluate(() => [document.getElementById('a').value, document.getElementById('b').value, document.getElementById('x').selectedIndex]), ['', 'second', 1]);
});
test('a skipped box never changes the answer shown for the one before it', async () => {
  const s = await scan('<p><input value=oops></p>');
  assert.deepEqual(s.fields.map((f) => [f.label, f.value]), [['City', '']]);
});
