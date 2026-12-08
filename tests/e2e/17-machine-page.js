// 17-machine-page.js — เปลี่ยนเลขเครื่อง · Priority High/Medium/Low · วันที่ dd/mm/yy · หน้าเครื่อง (สรุป ข้อมูล เอกสาร WI / Cert) — run through tests/run-all.js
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
const H=e=>e?{'x-capd-user':e}:{};const U=n=>`user${String(n).padStart(2,'0')}@scg.com`;const admin=U(1),fs5=U(5);
const rpc=(t,args,e)=>q({op:'rpc',t,args,email:'',headers:H(e)});
const ins=(t,payload,e)=>q({op:'insert',t,payload,f:[],order:[],email:'',headers:H(e),ret:true});
const URL0=require('../lib/env.js').url;
const login=async(p,e)=>{await p.goto(URL0);await p.waitForTimeout(400);await p.fill('#trEmail',e);await p.click('#fTrial button');await p.waitForTimeout(1000);};

// ข้อมูลที่ผูกกับ M-01: ใบงาน เอกสาร ผลตรวจ อะไหล่ Vendor
ok((await one("select column_default d from information_schema.columns where table_name='machines' and column_name='priority'")).d.includes('Low'),'machine priority default is Low');
let r=await ins('requests',{machine_no:'M-01',symptom:'มีเสียงดัง',urgency:'High',status:'pending_fd'},U(14));ok(!r.error,'job opened on M-01');
await db.query("insert into documents(title,kind,machine_no,uploaded_by,valid_until) values ('WI เดินเครื่อง','SOP/WI','M-01','x',null),('ใบ Cert Load cell','Certificate','M-01','x',current_date + 20)");
await db.query("update machines set checklist_template='general' where machine_no='M-01'");
const KM=(await one("select key from machine_check_keys where machine_no='M-01'")).key;
r=await rpc('qr_check_submit',{p_key:KM,p_name:'ผู้ช่วย',p_answers:Array(5).fill({ok:true}),p_note:null},'');ok(!r.error,'daily check saved on M-01');
await db.query("insert into spare_parts(part_no,name,machines) values ('P-9','Bearing',array['M-01','T-01'])");
await db.query("insert into vendors(name,machines) values ('ร้าน A',array['M-01'])");

// 1. เปลี่ยนเลขเครื่อง: เฉพาะผู้ดูแลระบบ · ห้ามซ้ำ
r=await rpc('rename_machine',{p_old:'M-01',p_new:'M-001'},fs5);ok(!!r.error,'Foreman Shift cannot rename a machine');
r=await rpc('rename_machine',{p_old:'M-01',p_new:'T-01'},admin);ok(!!r.error&&/อยู่แล้ว/.test(r.error.message),'cannot rename to an existing number');
r=await rpc('rename_machine',{p_old:'M-01',p_new:'  '},admin);ok(!!r.error,'empty number refused');

// 2. หน้าเครื่อง (ผู้ดูแลระบบ)
const p=await page();await login(p,admin);
await p.goto(URL0+'?m=M-01');await p.waitForTimeout(1000);
ok(await p.locator('.msum .ms-c').count()===5,'machine page: summary strip with 5 cells');
const sum=await p.textContent('.msum');ok(sum.includes('ใช้ได้ มีงานค้าง')&&sum.includes('1 ใบ')&&sum.includes('ปกติทุกข้อ'),'summary: state, 1 open job, today check OK');
ok(/\d{2}\/\d{2}\/\d{2}/.test(sum),'summary: PM due date as dd/mm/yy');
const info=await p.textContent('#mInfo');ok(['Machine Type','Model','Serial Number','Priority','Maintenance Type','Vendor','แบบฟอร์มตรวจประจำวัน'].every(k=>info.includes(k)),'machine info lists every field');
ok(await p.locator('#mInfo [data-medit]').count()===1,'edit button in the machine info box');
const dt=await p.textContent('#mDocs');ok(dt.includes('WI / SOP')&&dt.includes('WI เดินเครื่อง')&&dt.includes('Certificate')&&dt.includes('ใบ Cert Load cell'),'documents grouped: WI and Certificate');
ok(await p.locator('#mDocs .pill.s-wait',{hasText:'อีก 20 วัน'}).count()===1,'certificate shows days until it expires');
ok(await p.locator('#mDocs [data-docadd]').count()>=3&&await p.locator('#mDocs [data-docedit]').count()===2,'add / edit buttons for documents');
await p.screenshot({path:'machine-page.png',fullPage:true});
// วันที่ทั้งหน้า dd/mm/yy · ไม่มีปี พ.ศ. 4 หลัก
const main=await p.textContent('#main');ok(!/\b25[6-7]\d\b/.test(main),'no Buddhist-year dates on the machine page');
// สรุป → แท็บใบงานค้าง
await p.click('.ms-c[data-tabgo="mach:open"]');await p.waitForTimeout(200);ok(await p.locator('[data-tabpane="mach:open"] .jobc, .tab-pane.on .jobc').count()>=1||await p.locator('.jobs .jobc').count()>=1,'open jobs tab uses job cards');
// แก้เอกสาร: ใส่วันหมดอายุ
await p.locator('#mDocs [data-docedit]').first().click();await p.waitForTimeout(300);
ok((await p.textContent('#modal h2')).includes('แก้ไขเอกสาร'),'document edit form');
const d0=await one("select id from documents where title='WI เดินเครื่อง'");
await p.fill('#dTitle','WI เดินเครื่อง rev.2');await p.fill('#dValid','2027-03-31');await p.click('#fDoc [type=submit]');await p.waitForTimeout(900);
let d=await one('select title,valid_until::text v from documents where id=$1',[d0.id]);ok(d.title==='WI เดินเครื่อง rev.2'&&d.v==='2027-03-31','document updated with valid-until date');
ok((await p.textContent('#mDocs')).includes('ใช้ได้ถึง 31/03/27'),'valid-until shown as dd/mm/yy');
// เพิ่มเอกสารให้เครื่องนี้ (ประเภทเลือกไว้แล้ว)
await p.locator('#mDocs [data-docadd="M-01|Certificate"]').click();await p.waitForTimeout(300);
ok(await p.inputValue('#dKind')==='Certificate'&&await p.inputValue('#dMachine')==='M-01','add from machine page: machine and kind pre-selected');
await p.click('#modal [data-close]');await p.waitForTimeout(200);

// 3. แก้ไขเครื่อง: Priority High/Medium/Low · เปลี่ยนเลขผ่านหน้าเว็บ
await p.click('#mInfo [data-medit]');await p.waitForTimeout(300);
const po=await p.$$eval('#mf-priority option',o=>o.map(x=>x.value).filter(Boolean));ok(JSON.stringify(po)===JSON.stringify(['High','Medium','Low']),'priority choices: High / Medium / Low');
ok(!(await p.locator('#mf-machine_no').getAttribute('readonly')),'machine number can be edited');
await p.selectOption('#mf-priority','High');await p.fill('#mf-machine_no','M-001');await p.click('#fMachine [type=submit]');await p.waitForTimeout(400);
ok((await p.textContent('#fMachine [type=submit]')).includes('M-01 → M-001')&&!!(await one("select 1 x from machines where machine_no='M-01'")),'first click asks to confirm the new number');
await p.click('#fMachine [type=submit]');await p.waitForTimeout(1300);
let m=await one("select priority,former_nos from machines where machine_no='M-001'");ok(!!m&&m.priority==='High'&&m.former_nos.join()==='M-01','renamed to M-001, priority High, old number kept');
ok((await one("select count(*)::int n from requests where machine_no='M-01'")).n===0&&(await one("select count(*)::int n from requests where machine_no='M-001'")).n>=1&&(await one("select count(*)::int n from documents where machine_no='M-001'")).n===2,'jobs and documents moved to the new number');
ok((await one("select count(*)::int n from checklist_runs where machine_no='M-001'")).n===1&&(await one("select key from machine_check_keys where machine_no='M-001'")).key===KM,'checks and QR key moved');
ok((await one("select machines from spare_parts where part_no='P-9'")).machines.join()==='M-001,T-01'&&(await one("select machines from vendors where name='ร้าน A'")).machines.join()==='M-001','spare part and vendor lists updated');
ok((await p.textContent('h1')).includes('M-001')&&(await p.textContent('#mInfo')).includes('เลขเดิม M-01'),'page shows new number and the old one');
// QR / ลิงก์เดิมยังเปิดเจอ
await p.goto(URL0+'?m=M-01');await p.waitForTimeout(1000);ok((await p.textContent('h1')).includes('M-001'),'old link ?m=M-01 opens M-001');
r=await rpc('qr_check_form',{p_key:KM},'');ok(!r.data.error&&r.data.machine_no==='M-001','old QR sticker still opens the check form');
// เปลี่ยนกลับเป็นเลขเดิมได้
r=await rpc('rename_machine',{p_old:'M-001',p_new:'M-01'},admin);m=await one("select former_nos from machines where machine_no='M-01'");ok(!r.error&&m.former_nos.join()==='M-001','rename back works, history kept');

// 4. วันที่ในหน้าอื่น
await p.evaluate(()=>document.querySelector('[data-nav="jobs"]')?.click());await p.waitForTimeout(500);
ok(/\d{2}\/\d{2}\/\d{2} \d{2}:\d{2}/.test(await p.textContent('#main')),'job list dates as dd/mm/yy HH:MM');

// 5. มือถือ
const ph=await page({width:390,height:844});await login(ph,admin);await ph.goto(URL0+'?m=M-01');await ph.waitForTimeout(1000);
ok(await ph.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'machine page fits phone width');
await ph.screenshot({path:'machine-page-phone.png',fullPage:true});
console.log('errors',errs);ok(errs.length===0,'no page errors');await b.close();await db.end();process.exit(0);})();
