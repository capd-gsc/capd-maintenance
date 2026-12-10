// 18-check-frequency.js — หัวข้อตรวจสัปดาห์ละครั้ง / เดือนละครั้ง (ขึ้นเฉพาะครั้งแรกของรอบ) — run through tests/run-all.js
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(require('../lib/env.js').pg);await db.connect();
const row=async(s,a)=>(await db.query(s,a)).rows;const one=async(s,a)=>(await row(s,a))[0];
const b=await chromium.launch();const errs=[];
const page=async(vp)=>{const p=await b.newPage({viewport:vp||{width:1280,height:900},timezoneId:'Asia/Bangkok'});require('../lib/reveal.js')(p);p.on('pageerror',e=>errs.push(e.message));
  await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));if(res.error)console.log('   [db refused]',res.error.message);r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
  await p.route('**/supabase.js',r=>r.fulfill({body:fs.readFileSync(require('../lib/env.js').client,'utf8'),contentType:'application/javascript'}));
  await p.route('**/xlsx.full.min.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));
  await p.route('**/qrcode.js',r=>r.fulfill({body:fs.readFileSync(require.resolve('qrcode-generator/qrcode.js'),'utf8'),contentType:'application/javascript'}));
  await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));return p};
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l);
const H=e=>e?{'x-capd-user':e}:{};const U=n=>`user${String(n).padStart(2,'0')}@scg.com`;const admin=U(1);
const rpc=(t,args,e)=>q({op:'rpc',t,args,email:'',headers:H(e)});
const URL0=require('../lib/env.js').url;
const items=[{t:'ทุกครั้ง A',k:'ok'},{t:'เดือนละครั้ง B',k:'ok',f:'m'},{t:'สัปดาห์ละครั้ง C',k:'num',u:'bar',min:1,max:2,f:'w'}];
await db.query("insert into checklist_templates(id,name,items) values ('freq','ทดสอบความถี่',$1)",[JSON.stringify(items)]);
await db.query("update machines set checklist_template='freq' where machine_no in ('M-01','T-01')");
const D=await one("select (now() at time zone 'Asia/Bangkok')::date::text d, date_trunc('month',(now() at time zone 'Asia/Bangkok')::date)::date::text ms, date_trunc('week',(now() at time zone 'Asia/Bangkok')::date)::date::text ws");
// ผลตรวจย้อนหลัง (ปิด trigger ชั่วคราวเพื่อกำหนดวันที่เอง)
const past=async(no,date,ts)=>{await db.query('alter table checklist_runs disable trigger checklist_guard');await db.query("insert into checklist_runs(machine_no,run_date,template_id,template_name,results,actor) values ($1,$2,'freq','x',$3,'x')",[no,date,JSON.stringify(ts.map(t=>({t,k:'ok',ok:true})))]);await db.query('alter table checklist_runs enable trigger checklist_guard');};
const due=async(no,i)=>(await one('select ck_due($1,$2) d',[no,JSON.stringify(items[i])])).d;

// 1. ฐานข้อมูลคิดว่าหัวข้อไหนต้องตรวจรอบนี้
await past('M-01',"2020-01-06",['ทุกครั้ง A','เดือนละครั้ง B','สัปดาห์ละครั้ง C']);
ok(await due('M-01',0)&&await due('M-01',1)&&await due('M-01',2),'old results (other month) → every item due');
await past('T-01',D.ms,['เดือนละครั้ง B']);ok(await due('M-01',1),'result on another machine does not count');
await db.query("delete from checklist_runs");
await past('M-01',D.ms,['เดือนละครั้ง B']);
ok(!(await due('M-01',1)),'monthly item done this month → not due');ok(await due('M-01',0),'every-time item always due');
ok((await due('M-01',2))===(D.ms<D.ws),'weekly item: only results from this week (Monday) count');
await db.query("delete from checklist_runs");

// 2. ตรวจผ่าน QR: ข้อสัปดาห์ / เดือน ขึ้นเฉพาะรอบแรก
const KEY=(await one("select key from machine_check_keys where machine_no='T-01'")).key;
let r=await rpc('qr_check_form',{p_key:KEY},'');ok(!r.error&&r.data.template.items.every(i=>i.due===true),'QR form: first time this month → all 3 items due');
r=await rpc('qr_check_submit',{p_key:KEY,p_name:'ผู้ช่วย',p_answers:[{ok:true},{ok:true},{v:1.5}],p_note:null},'');ok(!r.error,'QR saved all 3');
let c=await one("select results from checklist_runs where machine_no='T-01'");ok(c.results.length===3&&c.results[1].f==='m'&&c.results[2].f==='w','results keep the frequency');
r=await rpc('qr_check_form',{p_key:KEY},'');ok(r.data.template.items[1].due===false&&r.data.template.items[2].due===false&&r.data.template.items[0].due===true,'after saving: monthly + weekly items not due');
// รอบถัดไปของเดือน (ย้ายผลตรวจวันนี้ไปเป็นต้นเดือน / ต้นสัปดาห์ ถ้าวันนี้ไม่ใช่วันแรกของรอบ)
const move=D.ms<D.d?D.ms:null;
if(move){await db.query("update checklist_runs set run_date=$1 where machine_no='T-01'",[move]);
  r=await rpc('qr_check_form',{p_key:KEY},'');ok(!r.data.done&&r.data.template.items[1].due===false,'later in the month: monthly item hidden');
  const n=r.data.template.items.filter(i=>i.due).length;
  r=await rpc('qr_check_submit',{p_key:KEY,p_name:'ผู้ช่วย',p_answers:r.data.template.items.map(i=>i.due?(i.k==='num'?{v:1}:{ok:true}):null),p_note:null},'');
  c=await one("select results from checklist_runs where machine_no='T-01' and run_date=$1",[D.d]);ok(!r.error&&c.results.length===n&&!c.results.some(x=>x.t==='เดือนละครั้ง B'),'saved without the monthly item ('+n+' items)');
  // หน้าตรวจบนมือถือ
  await db.query("delete from checklist_runs where machine_no='T-01' and run_date=$1",[D.d]);
  const p=await page({width:390,height:844});await p.goto(URL0+'?m=T-01&c='+KEY);await p.waitForTimeout(900);
  ok(await p.locator('.ck-it').count()===n&&(await p.textContent('.qc')).includes('ตรวจแล้วในรอบสัปดาห์ / เดือนนี้'),'QR page shows only due items and says why');
  await p.click('#ckAllOk');if(n===2)await p.fill('#ckv1','1.2');await p.fill('#qcName','ผู้ช่วย');await p.click('#ckGo');await p.waitForTimeout(800);
  ok(await p.locator('.qc-done').count()===1,'QR page saves with hidden items');
}else console.log('PASS (skipped: today is the 1st of the month)');

// 3. ในระบบ: ฟอร์มตรวจ + ตัวแก้แบบฟอร์ม
await db.query("delete from checklist_runs");await past('M-01',D.ms<D.d?D.ms:'2020-01-06',['เดือนละครั้ง B']);
const s=await page();await s.goto(URL0);await s.waitForTimeout(400);await s.fill('#trEmail',admin);await s.click('#fTrial button');await s.waitForTimeout(1000);
await s.evaluate(()=>document.querySelector('[data-nav="checks"]')?.click());await s.waitForTimeout(500);
await s.locator('[data-ck="M-01"]').click();await s.waitForTimeout(300);
const exp=D.ms<D.d?2:3;ok(await s.locator('#modal .ck-it').count()===exp,'logged-in form shows '+exp+' due items');
ok(await s.locator('#modal .ck-f').count()===exp-1,'frequency badge on weekly / monthly items');
await s.click('#modal [data-close]');await s.waitForTimeout(200);
await s.evaluate(()=>document.querySelector('[data-tabbtn="ck:forms"]')?.click());await s.waitForTimeout(300);
await s.locator('[data-cktpl="freq"]').first().click();await s.waitForTimeout(300);
ok(await s.locator('.ckt-f').count()===3&&await s.inputValue('.ckt-f >> nth=1')==='m'&&await s.inputValue('.ckt-f >> nth=2')==='w','editor shows frequency per item');
await s.selectOption('.ckt-f >> nth=0','w');await s.click('#cktSave');await s.waitForTimeout(300);
ok((await s.textContent('body')).includes('ต้องมีหัวข้อที่ตรวจทุกครั้ง'),'cannot make every item weekly / monthly');
await s.selectOption('.ckt-f >> nth=0','');await s.selectOption('.ckt-f >> nth=2','m');await s.click('#cktSave');await s.waitForTimeout(800);
const t=await one("select items from checklist_templates where id='freq'");ok(!t.items[0].f&&t.items[1].f==='m'&&t.items[2].f==='m','frequency saved');
console.log('errors',errs);ok(errs.length===0,'no page errors');await b.close();await db.end();process.exit(0);})();
