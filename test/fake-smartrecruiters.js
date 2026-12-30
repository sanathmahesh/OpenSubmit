// A pretend SmartRecruiters form. The real one could not be seen while writing this, so the markup is a guess:
// every box is a web component with an open shadow root, inside one more shadow root for the whole form.
// It is a real <form>, and Enter in any box counts as a submit.
import http from 'node:http';

const page = (mode) => `<!doctype html><meta charset=utf-8><title>Fake Company - Test Engineer</title><style>body{font:14px sans-serif;margin:20px 60px}</style>
${mode === 'gone' ? '<h1>Sorry, this job has expired</h1>' : '<oc-form></oc-form>'}<script>
const MODE=${JSON.stringify(mode)};window.__submits=0;window.__trap='';window.__saved=0;
const css='<style>:host{display:block;margin:8px 0}.pop{position:absolute;z-index:9;background:#fff;border:1px solid;width:320px}.pop div{padding:6px}.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden}</style>';
const el=(h)=>{const t=document.createElement('template');t.innerHTML=h.trim();return document.importNode(t.content,true).firstElementChild};
const formOf=(e)=>{for(let p=e;p;p=p.parentElement||p.getRootNode().host)if(p.tagName==='FORM')return p};
const define=(tag,html,setup)=>customElements.define(tag,class extends HTMLElement{connectedCallback(){if(this.shadowRoot)return;const r=this.attachShadow({mode:'open'});r.innerHTML=css+html(this);setup?.(this,r,s=>r.querySelector(s))}});
const star=(h)=>h.hasAttribute('required')?'<span aria-hidden=true>*</span>':'';
const enter=(h,n)=>n.addEventListener('keydown',e=>{if(e.key==='Enter')formOf(h)?.requestSubmit()});
define('spl-input',h=>'<div class=wrap><label for=c>'+h.getAttribute('label')+star(h)+'</label><br><input id=c type="'+(h.getAttribute('type')||'text')+'" placeholder="'+(h.getAttribute('placeholder')||'')+'"></div>',(h,r,$)=>{enter(h,$('input'));if(h.id==='website')$('input').oninput=e=>window.__trap=e.target.value});
define('spl-textarea',h=>'<div class=wrap><slot name=label></slot>'+star(h)+'<br><textarea></textarea></div>');
define('spl-button',()=>'<button type=button><slot></slot></button>');
define('spl-checkbox',h=>'<label><input type=checkbox><slot></slot>'+star(h)+'</label>');
define('spl-radio',()=>'<label><input type=radio><slot></slot></label>',(h,r,$)=>$('input').onchange=()=>h.parentElement.querySelectorAll('spl-radio').forEach(x=>{if(x!==h)x.shadowRoot.querySelector('input').checked=false}));
define('spl-radio-group',h=>'<div class=q><slot name=label></slot>'+star(h)+'</div><div><slot></slot></div>');
const pop=(box,opts,choose)=>{box.innerHTML='';const l=el('<div class=pop role=listbox></div>');opts.forEach(o=>{const d=el('<div role=option></div>');d.textContent=o;d.onmousedown=e=>e.preventDefault();d.onclick=()=>{choose(o);box.innerHTML=''};l.append(d)});if(opts.length)box.append(l)};
define('spl-select',h=>'<div class=wrap><slot name=label></slot>'+star(h)+'<br><button type=button aria-haspopup=listbox>Select an option</button><div class=list></div></div>',(h,r,$)=>{const b=$('button');b.onclick=()=>pop($('.list'),h.getAttribute('options').split('|'),o=>{b.textContent=o});b.onblur=()=>$('.list').innerHTML=''});
const PLACES=['Pittsburgh, PA, United States','Pittsburg, KS, United States','Pittsburg, CA, United States'];
define('spl-autocomplete',h=>'<div class=wrap><slot name=label></slot>'+star(h)+'<br><input role=combobox aria-autocomplete=list><div class=list></div></div>',(h,r,$)=>{const n=$('input');let cur='';enter(h,n);n.oninput=()=>{cur='';$('.list').innerHTML='';setTimeout(()=>n.value&&pop($('.list'),PLACES.filter(p=>p.toLowerCase().startsWith(n.value.toLowerCase())),o=>{n.value=cur=o}),300)};n.onblur=()=>{n.value=cur;$('.list').innerHTML=''}});
// The upload box goes away once a file is in, and the resume then writes over the name.
define('spl-dropzone',()=>'<div class=zone><p>Drop your file here or choose one</p><input class=visually-hidden type=file></div>',(h,r,$)=>{$('input').onchange=e=>{const name=e.target.files[0].name;setTimeout(()=>{$('.zone').innerHTML='<p></p><button type=button>Remove</button>';$('.zone p').textContent=name},100);if(h.hasAttribute('reads'))setTimeout(()=>{h.getRootNode().querySelector('#first').shadowRoot.querySelector('input').value='ASHA'},200)}});
const S=(l,a='')=>'<spl-input label="'+l+'" '+a+'></spl-input>';
const rows=(title,fields)=>[()=>'<section><h3>'+title+'</h3><div class=rows></div><spl-button class=add>Add</spl-button></section>',(h,r,$)=>$('.add').onclick=()=>{const d=el('<div class=row>'+fields+'<spl-button class=save>Save</spl-button></div>');d.querySelector('.save').onclick=()=>{window.__saved++;d.innerHTML='<p>Saved</p>'};$('.rows').append(d)}];
define('oc-experience',...rows('Experience',S('Title','required')+S('Company','required')+S('Office location')+S('From','placeholder="MM/YYYY"')+S('To','placeholder="MM/YYYY"')+'<spl-checkbox>I currently work here</spl-checkbox><spl-textarea><span slot=label>Description</span></spl-textarea>'));
define('oc-education',...rows('Education',S('Institution','required')+S('Major')+S('Degree')+S('From','placeholder="MM/YYYY"')+S('To','placeholder="MM/YYYY"')));
const one='<h2>Personal information</h2>'+S('First name','id=first required')+S('Last name','required')+S('Email','type=email required')+S('Confirm your email','type=email required')+S('Phone number','type=tel')+'<spl-autocomplete required><span slot=label>City</span></spl-autocomplete><div style="opacity:0">'+S('Website','id=website')+'</div><oc-experience></oc-experience><oc-education></oc-education><h3>Resume *</h3><spl-dropzone reads></spl-dropzone><spl-checkbox class=consent required><span>I have read the <a href="#p">Privacy Policy</a> and agree to it</span></spl-checkbox><spl-button class=next>Next</spl-button>';
const radios=(q,o)=>'<spl-radio-group required><span slot=label>'+q+'</span>'+o.map(x=>'<spl-radio>'+x+'</spl-radio>').join('')+'</spl-radio-group>';
const two='<h2>Screening questions</h2>'+radios('Will you now or in the future require visa sponsorship?',['Yes','No'])+radios('Have you used our product?',['Yes','No'])+'<spl-select required options="Morning|Evening|Evening and weekends"><span slot=label>Which shift do you prefer?</span></spl-select><spl-textarea required><span slot=label>Why us?</span></spl-textarea>'+S('Desired salary')+'<spl-select options="Man|Woman|Decline to say"><span slot=label>Gender</span></spl-select><spl-button class=send>Submit</spl-button>';
define('oc-form',()=>'<h1>Test Engineer</h1><form></form>',(h,r,$)=>{const F=$('form');F.addEventListener('submit',e=>{e.preventDefault();window.__submits++});
 if(MODE==='code'){F.innerHTML='<h2>Check your email</h2>'+S('Verification code');return}
 F.innerHTML=one;$('.next').onclick=()=>{history.pushState({},'',location.pathname+'/screening');F.innerHTML=two;$('.send').onclick=()=>F.requestSubmit()}});
</script>`;
export const start = () => new Promise((r) => { const s = http.createServer((q, a) => { a.setHeader('content-type', 'text/html'); a.end(page(q.url.split('/')[1])); }).listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${s.address().port}`, stop: () => s.close() })); });
