// 26-qr-report.js — แจ้งซ่อมจาก QR โดยไม่ Login → Foreman เปิดใบงาน / ไม่เปิด · สิทธิ์ — run through tests/run-all.js
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');const env=require('../lib/env.js');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(env.pg);await db.connect();
const row=async(s,a)=>(await db.query(s,a)).rows;const one=async(s,a)=>(await row(s,a))[0];
const b=await chromium.launch();const errs=[];
const page=async vp=>{const p=await b.newPage({viewport:vp||{width:1280,height:900},timezoneId:'Asia/Bangkok'});require('../lib/reveal.js')(p);p.on('pageerror',e=>errs.push(e.message));
  await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));if(res.error)console.log('   [db refused]',res.error.message);r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
  await p.route('**/supabase.js',r=>r.fulfill({body:fs.readFileSync(env.client,'utf8'),contentType:'application/javascript'}));
  await p.route('**/xlsx.full.min.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));
  await p.route('**/qrcode.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));
  await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));p.setDefaultTimeout(5000);return p};
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l);
const U=n=>`user${String(n).padStart(2,'0')}@scg.com`;const H=e=>e?{'x-capd-user':e}:{};const admin=U(1),mem=U(21),other=U(14);
const Q=(op,t,payload,f,e)=>q({op,t,payload,f:f||[],order:[],email:'',headers:H(e)});
const rpc=(t,args,e)=>q({op:'rpc',t,args,email:'',headers:H(e)});
const login=async(p,e)=>{await p.goto(env.url);await p.waitForTimeout(400);await p.fill('#trEmail',e);await p.click('#fTrial button');await p.waitForTimeout(1000)};
const fd=(await one("select email from app_users where role='foreman_day' and active limit 1")).email,fs1=(await one("select email from app_users where role='foreman_shift' and active limit 1")).email,mgr=(await one("select email from app_users where role='manager' and active limit 1"))?.email;
await db.query("update machines set checklist_template='general' where machine_no='T-01'");
ok(!(await Q('insert','fix_guides',{title:'หน้าจอค้าง',kind:'fix',machines:['T-01'],steps:[{t:'ปิดแล้วเปิดใหม่'}],status:'published'},[],admin)).error,'guide ready');
const key=async m=>(await one('select key from machine_check_keys where machine_no=$1',[m])).key;const K=await key('T-01');
const other2=(await one("select machine_no from machines where machine_no<>'T-01' and status<>'Inactive' and checklist_template is null limit 1")).machine_no,K2=await key(other2);
const send=(o={},k=K)=>rpc('qr_report_submit',{p_key:k,p_name:'สมชาย',p_symptom:'เปิดไม่ติด',p_down:false,p_photos:[],...o});
const cnt=async()=>(await one('select count(*)::int n from qr_reports')).n;
// ---------- ฐานข้อมูล ----------
ok((await send({},'x'.repeat(32))).error,'wrong key refused');
ok((await send({p_name:' '})).error&&(await send({p_symptom:'  a '})).error&&(await send({p_symptom:'x'.repeat(501)})).error,'name and symptom are checked');
ok((await send({p_photos:['guides/a.jpg']})).error&&(await send({p_photos:['qr-reports/../x']})).error&&(await send({p_photos:'abc'})).error,'photo paths are checked');
ok((await Q('insert','qr_reports',{machine_no:'T-01',reporter_name:'aa',symptom:'bbbb'},[],'')).error&&(await Q('insert','qr_reports',{machine_no:'T-01',reporter_name:'aa',symptom:'bbbb'},[],admin)).error,'nobody can write the table directly');
ok(await cnt()===0,'nothing saved by refused calls');
// รูป: ต้องมี QR ที่ใช้ได้ใน header
await db.query('grant insert on storage.objects to anon, authenticated');
const up=async(k,name,e)=>{await db.query('begin');try{await db.query("select set_config('request.headers',$1,true)",[JSON.stringify({...(k?{'x-capd-qr':k}:{}),...H(e)})]);await db.query('set local role anon');await db.query("insert into storage.objects(bucket_id,name) values ('request-photos',$1)",[name]);return true}catch(x){return false}finally{await db.query('rollback')}};
const P='qr-reports/11111111-1111-1111-1111-111111111111/1.jpg';
ok(await up(K,P),'photo upload allowed with a valid QR');
ok(!await up('',P)&&!await up('y'.repeat(32),P)&&!await up(K,'guides/a.jpg')&&!await up(K,'machines/T-01/a.jpg')&&!await up(K,'qr-reports/x.jpg'),'no QR, wrong QR or another folder refused');
await db.query("insert into storage.objects(bucket_id,name) select 'request-photos','qr-reports/fill/'||g from generate_series(1,60) g");ok(!await up(K,P),'upload stops at 60 photos an hour');await db.query("delete from storage.objects where name like 'qr-reports/fill/%'");
// ---------- หน้า QR บนมือถือ ----------
const V={width:390,height:844},u=k=>env.url+'?m=T-01&c='+k;
const p=await page(V);await p.goto(u(K));await p.waitForTimeout(900);
const box=async s=>p.locator(s).boundingBox();
ok((await box('#qcRep')).y<700&&(await box('#qcLogin')).y<80,'report button and login visible without scrolling');
await p.fill('#qcName','วิชัย ใจดี');await p.evaluate(()=>document.querySelector('input[name=ck0]').scrollIntoView({block:'center'}));await p.locator('input[name=ck0][value="0"]').check({force:true});
await p.screenshot({path:'qr-top.png'});
await p.click('#qcRep');await p.waitForTimeout(300);ok(await p.inputValue('#qrName')==='วิชัย ใจดี','name already typed is reused');
await p.click('#qrGo');await p.waitForTimeout(200);ok(await cnt()===0,'empty symptom not sent');
await p.fill('#qrSym','มอเตอร์เสียงดัง มีควัน <b>x</b>');await p.check('#qrDown');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
await p.setInputFiles('#qrPh',[{name:'a.png',mimeType:'image/png',buffer:png},{name:'b.png',mimeType:'image/png',buffer:png}]);await p.screenshot({path:'qr-form.png'});
await p.click('#qrGo');await p.waitForTimeout(1200);
const r1=await one('select * from qr_reports');ok(r1?.reporter_name==='วิชัย ใจดี'&&r1.machine_down&&r1.photos.length===2&&r1.status==='new','report saved with two photos and machine-down');
ok(/รอ Foreman ตรวจ/.test(await p.textContent('#qcReps'))&&!await p.locator('#qcReps b b').count(),'page shows it is waiting, text is escaped');
ok(await p.inputValue('#qcName')==='วิชัย ใจดี'&&await p.locator('.ck-it.is-ng').count()===1,'check answers are not lost');
ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'fits phone width');
await send({p_name:'วิชัย ใจดี',p_symptom:r1.symptom});ok(await cnt()===1,'same report sent twice is kept once');
await p.click('[data-guide]');await p.waitForTimeout(200);await p.click('[data-gr="no"]');await p.waitForTimeout(400);ok(/หน้าจอค้าง.*ไม่หาย/.test(await p.inputValue('#qrSym')),'guide did not help: opens the report with the symptom');
await p.locator('#modal [data-close]').first().click();
const f1=(await rpc('qr_check_form',{p_key:K})).data;ok(f1.reports.length===1&&!/วิชัย|@/.test(JSON.stringify(f1.reports)),'QR page does not reveal who reported');
const pn=await page(V);await pn.goto(env.url+'?m='+encodeURIComponent(other2)+'&c='+K2);await pn.waitForTimeout(800);ok(await pn.locator('#qcRep').isVisible(),'machine without a checklist can be reported too');
// ---------- สิทธิ์ ----------
ok((await Q('select','qr_reports',null,[],'')).data?.length!==1,'no login: cannot read reports');
await db.query("insert into app_users(email,full_name,role) values ('op1@scg.com','Op','operator')");ok(!(await Q('select','qr_reports',null,[],'op1@scg.com')).data?.length,'machine user cannot read reports');
ok((await rpc('qr_report_handle',{p_id:r1.id,p_request:null,p_note:'x'},'')).error&&(await rpc('qr_report_handle',{p_id:r1.id,p_request:null,p_note:'x'},mem)).error,'no login and Member cannot close a report');
ok((await rpc('qr_report_handle',{p_id:r1.id,p_request:null,p_note:' '},fs1)).error,'reason required');
const alien=(await one("insert into requests(machine_no,reporter,symptom,status,urgency) select $1,$2,'x','pending_fd',urgency from requests where urgency is not null limit 1 returning id",[other2,mem]).catch(()=>null))?.id||(await one('select id from requests where machine_no is distinct from $1 limit 1',['T-01']))?.id;
if(alien)ok((await rpc('qr_report_handle',{p_id:r1.id,p_request:alien,p_note:null},fs1)).error,'cannot link a request of another machine');
// ---------- Foreman Shift ----------
const f=await page();await login(f,fs1);ok(/มอเตอร์เสียงดัง/.test(await f.textContent('.rep-box')),'Foreman Shift sees it on the home page');await f.screenshot({path:'fs-home.png'});
await f.click('[data-repopen]');await f.waitForTimeout(400);
ok(await f.inputValue('#nMachine')==='T-01'&&/มอเตอร์.*วิชัย/.test(await f.inputValue('#nSym'))&&await f.isChecked('#nDown'),'form filled: machine, symptom, reporter, machine down');
await f.locator('input[name=nUrg]').first().check({force:true});await f.click('#bSubmit');await f.waitForTimeout(1500);
const r2=await one('select * from qr_reports where id=$1',[r1.id]),rq=await one('select * from requests where id=$1',[r2.request_id]);
ok(r2.status==='opened'&&r2.handled_by===fs1&&rq?.reporter===fs1&&rq.status==='pending_fd'&&rq.machine_down,'request opened and linked, waits for Foreman Day');
ok(rq.attachments.filter(a=>r1.photos.includes(a.path)).length===2,'photos moved into the request');
await p.reload();await p.waitForTimeout(900);ok((await p.textContent('#qcReps')).includes('เปิดใบแจ้งซ่อมแล้ว '+rq.id),'reporter scans again: sees the request number');
// ไม่เปิดใบงาน + เรื่องใหม่ขึ้นเอง
await f.evaluate(()=>document.querySelector('[data-nav="home"]').click());await f.waitForTimeout(100);ok(!await f.locator('.rep-box').count(),'handled report leaves the list');
const f2=await page();await f2.clock.install();await f2.goto(env.url);await f2.clock.runFor(500);await f2.fill('#trEmail',fd);await f2.click('#fTrial button');for(let i=0;i<12;i++){await new Promise(r=>setTimeout(r,120));await f2.clock.runFor(100)}
await send({p_symptom:'เรื่องใหม่ระหว่างเปิดหน้า'});await f2.clock.runFor(61000);await new Promise(r=>setTimeout(r,600));ok(/เรื่องใหม่ระหว่าง/.test(await f2.locator('.rep-box').textContent({timeout:2000}).catch(()=>'')),'new report appears by itself within a minute');
const g=await page();await login(g,fs1);await g.click('[data-repno]');await g.waitForTimeout(300);await g.locator('[data-rpt]').first().click();await g.click('#rpGo');await g.waitForTimeout(900);
const r3=await one("select * from qr_reports where symptom like 'เรื่องใหม่%'");ok(r3.status==='dismissed'&&r3.handle_note==='แจ้งซ้ำ มีใบงานแล้ว','dismissed with a reason');
ok((await rpc('qr_report_handle',{p_id:r3.id,p_request:null,p_note:'x'},fd)).error,'cannot be handled twice');
await p.reload();await p.waitForTimeout(900);ok(/ไม่เปิดใบงาน.*เหตุผล: แจ้งซ้ำ/.test(await p.textContent('#qcReps')),'reporter sees the reason');
for(let i=0;i<5;i++)await send({p_symptom:'อาการที่ '+i});ok((await send({p_symptom:'อาการที่หก'})).error,'at most 5 waiting reports a machine');
if(mgr){const mp=await page();await login(mp,mgr);ok(!await mp.locator('[data-repopen]').count(),'Manager has no handle buttons')}
ok(!(await rpc('rename_machine',{p_old:'T-01',p_new:'T-001'},admin)).error&&(await one("select count(*)::int n from qr_reports where machine_no='T-001'")).n===7,'reports follow a renamed machine');
await db.query("select capd_apply_trial(false)");ok(!(await send({p_symptom:'หลังปิดโหมดทดลอง'},K2)).error&&await up(K2,P)&&!!(await Q('select','qr_reports',null,[],fs1)).error,'trial off: QR report still works, table closed to anon');await db.query("select capd_apply_trial(true)");
ok(!errs.length,'no page errors '+errs.join(' | '));
await b.close();await db.end();process.exit(0)})().catch(e=>{console.log('FAIL crashed '+e.message);process.exit(1)});
