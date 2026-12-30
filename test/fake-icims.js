// A pretend iCIMS portal. The real one could not be opened while this was written.
// From public descriptions: the "Apply for this job online" button, an email step first, then an account, a resume
//   upload, "Submit Profile" in the MIDDLE of the flow, then questions and a voluntary EEO page (applyd.app/ats/icims);
//   ?in_iframe=1 for the page without its frame (apify.com/ahmed_jasarevic/icims-scraper);
//   separate start and end month/year boxes (jobwizard.ai/blog/icims-autofill-guide-every-field-answered-faster).
// From memory or guessed: every class name, id and field name, the picture used as a required mark,
//   "— Make a Selection —", the link over a hidden select and its list, the hidden bait box and the closed-job wording.
import http from 'node:http';

const css = `<style>body{font:14px sans-serif;margin:20px 60px}.iCIMS_TableRow{display:flex;margin:8px 0}.iCIMS_TableCell{width:260px;position:relative}.gone{display:none}a.dropdown-container{display:block;border:1px solid;padding:5px;color:#000}.dropdown-drop{position:absolute;z-index:9;background:#fff;border:1px solid;width:240px}.dropdown-results{list-style:none;margin:0;padding:0;max-height:200px;overflow:auto}.dropdown-results li{padding:5px}.bait{position:absolute;left:-9999px}</style>`;
const star = '<img alt="Required" width=8 height=8 src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">';
const cell = (h, c = '') => `<div class="iCIMS_TableCell ${c}">${h}</div>`;
const row = (label, req, field) => `<div class=iCIMS_TableRow>${cell(label + (req ? star : ''), 'iCIMS_FieldLabel')}${cell(field)}</div>`;
const text = (label, name, req) => row(label, req, `<input type=text name="${name}">`);
const options = (list, first) => [`<option value="">${first}</option>`, ...list.map((o) => `<option value="${o}">${o}</option>`)].join('');
const list = (name, opts, first = '— Make a Selection —') => `<select class=gone id="${name}" name="${name}">${options(opts, first)}</select><a class=dropdown-container href="#" role=combobox id="${name}_icimsDropdown"><span class=dropdown-text>${first}</span></a>`;
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const years = ['2026', '2025', '2024', '2023', '2019'];
const date = (label, name, day) => row(label, false, list(`${name}_Month`, months) + (day ? list(`${name}_Date`, ['1', '2', '3']) : '') + list(`${name}_Year`, years));
const form = (inner, button) => `<h1>Test Engineer</h1><form method=post action="/submitted">${inner}<input type=submit value="${button}"></form>`;
const lists = `<script>document.querySelectorAll('a.dropdown-container').forEach(a=>{const s=a.previousElementSibling;a.onclick=e=>{e.preventDefault();if(document.querySelector('.dropdown-drop')){close();return}
const d=document.createElement('div');d.className='dropdown-drop';d.innerHTML='<input class=dropdown-search><ul class=dropdown-results role=listbox></ul>';const q=d.firstChild,u=d.lastChild;
const draw=()=>{u.innerHTML='';[...s.options].filter(o=>o.text.toLowerCase().includes(q.value.toLowerCase())).forEach(o=>{const l=document.createElement('li');l.setAttribute('role','option');l.textContent=o.text;l.onclick=()=>{s.value=o.value;a.firstChild.textContent=o.text;close()};u.append(l)})};q.oninput=draw;draw();a.after(d);q.focus()}});
function close(){document.querySelector('.dropdown-drop')?.remove()}
document.addEventListener('mousedown',e=>{if(!e.target.closest('.dropdown-drop, a.dropdown-container'))close()});</script>`;

const item = (inner) => `<div class=iCIMS_CollectionItem>${inner}</div>`;
const profile = form(
  row('Resume', true, '<input type=file name="PortalProfileFields.Resume" style="opacity:0;width:90px"><span>Upload</span>')
  + text('First Name', 'PersonProfileFields.FirstName', 1) + text('Last Name', 'PersonProfileFields.LastName', 1) + text('Email', 'PersonProfileFields.Email', 1) + text('City', 'rcf1001')
  + row('State', true, list('rcf1002', ['Ohio', 'Pennsylvania', 'West Virginia']))
  + row('Are you willing to relocate?', true, '<label><input type=radio name=rcf1003>Yes</label> <label><input type=radio name=rcf1003>No</label>')
  + date('Available Start Date', 'rcf1004', true)
  + '<div class=bait><input type=text name=website></div>'
  + `<div><h3>Work Experience</h3>${[1, 2].map((n) => item(text('Employer', `c${n}_Employer`, 1) + text('Job Title', `c${n}_Title`) + date('Start Date', `c${n}_Start`) + date('End Date', `c${n}_End`))).join('')}</div>`
  + `<div><h3>Education</h3>${item(text('School', 'e1_School') + row('Degree', false, list('e1_Degree', ['Associates', 'Bachelors', 'Masters'])))}</div>`, 'Submit Profile') + lists;
const questions = form(
  row('Will you now or in the future require visa sponsorship?', true, list('q1', ['Yes', 'No']))
  + row('What are your salary expectations?', false, '<input name=q2>')
  + row('How did you hear about us?', true, `<select name=q3>${options(['Friend', 'Job board', 'Job board (other)'], '— Make a Selection —')}</select>`)
  + row('Which tools have you used?', false, ['Git', 'Docker'].map((o) => `<label><input type=checkbox name=q4>${o}</label>`).join(' '))
  + row('Agreement', true, '<label><input type=checkbox name=q5>I consent to the processing of my data</label>')
  + row('Gender', false, list('q6', ['Male', 'Female', 'I choose not to disclose'])), 'Submit') + lists;
const email = `<h1>Enter Your Email</h1><form method=post action="/submitted">${row('Email', true, '<input type=email name=css_loginName>')}<input type=text name=url class=bait><input type=submit value=Next></form>`;
const account = `<h1>New candidate</h1><form method=post action="/submitted">${text('First Name', 'PersonProfileFields.FirstName', 1)}${text('Login', 'PersonProfileFields.Login', 1)}${row('Password', true, '<input type=password name="PersonProfileFields.Password">')}<input type=submit value="Submit Profile"></form>`;
const job = (n) => `<h1 class=iCIMS_Header>Test Engineer</h1><p class=iCIMS_InfoMsg>About the job.</p><a class="iCIMS_Anchor iCIMS_ApplyOnlineButton" href="/jobs/${n}/login?in_iframe=1"><span>Apply for this job online</span></a>`;
const pages = { job: job(1), login: email, account, profile, questions, closed: '<div class=iCIMS_ErrorMsg>The job you are looking for is no longer available.</div>' };

export const start = () => new Promise((r) => {
  let submits = 0;
  const s = http.createServer((q, a) => {
    a.setHeader('content-type', 'text/html');
    if (q.method === 'POST') submits++;
    const u = new URL(q.url, 'http://x');
    const body = pages[u.pathname.split('/').pop()] || '<h1>Thank you for applying</h1>';
    // Without in_iframe=1 there is only the company's own page around a frame.
    a.end(`<!doctype html><meta charset=utf-8><title>Test Engineer | Careers</title>${u.searchParams.has('in_iframe') ? css + body
      : `<h1>Fake Company careers</h1><iframe id=icims_content_iframe width=900 height=700 src="${u.pathname}?in_iframe=1"></iframe>`}`);
  }).listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${s.address().port}`, submits: () => submits, stop: () => s.close() }));
});
