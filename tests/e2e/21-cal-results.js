// 21-cal-results.js — ผลสอบเทียบ: เกณฑ์ผ่าน/ไม่ผ่าน · ห้ามใช้ · ปิดใบงาน CAL พร้อมผล · สิทธิ์ — run through tests/run-all.js
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');const env=require('../lib/env.js');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(env.pg);await db.connect();
const row=async(s,a)=>(await db.query(s,a)).rows;const one=async(s,a)=>(await row(s,a))[0];
const b=await chromium.launch();const errs=[];
const page=async vp=>{const p=await b.newPage({viewport:vp||{width:1280,height:900},timezoneId:'Asia/Bangkok'});require('../lib/reveal.js')(p);p.on('pageerror',e=>errs.push(e.message));
  await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));if(res.error)console.log('   [db refused]',res.error.message);r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
  await p.route('**/supabase.js',r=>r.fulfill({body:fs.readFileSync(env.client,'utf8'),contentType:'application/javascript'}));
  await p.route('**/xlsx.full.min.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));
  await p.route('**/qrcode.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));
  await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));return p};
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l);
const U=n=>`user${String(n).padStart(2,'0')}@scg.com`;const H=e=>e?{'x-capd-user':e}:{};const admin=U(1),mem=U(21),other=U(14);
const Q=(op,t,payload,f,e)=>q({op,t,payload,f:f||[],order:[],email:'',headers:H(e)});
const rpc=(t,args,e)=>q({op:'rpc',t,args,email:'',headers:H(e)});
const day=async n=>(await one("select ((now() at time zone 'Asia/Bangkok')::date - $1::int)::text d",[n])).d;
const last=async()=>(await one("select cal_last_date::text d from machines where machine_no='T-01'")).d;
const pt=(o={})=>({t:'แรงดึง',u:'N',ref:100,read:100.5,tol:1,tk:'abs',...o});
const add=(o,e=mem)=>Q('insert','cal_results',{machine_no:'T-01',points:[],verdict:'pass',note:null,...o},[],e);
const n=async()=>(await one('select count(*)::int n from cal_results')).n;
const login=async(p,e)=>{await p.goto(env.url);await p.waitForTimeout(400);await p.fill('#trEmail',e);await p.click('#fTrial button');await p.waitForTimeout(1000)};
const old=await day(400),plan0=await last();

// --- กฎในฐานข้อมูล ---
let r=await add({cal_date:old},other);ok(!!r.error,'member who is not responsible cannot record');
r=await add({cal_date:old},'outsider@scg.com');ok(!!r.error,'unknown user cannot record');
r=await add({cal_date:await day(-2)});ok(!!r.error&&/อนาคต/.test(r.error.message),'future date refused');
r=await add({cal_date:old,points:[pt({read:102})]});ok(!!r.error&&/ไม่ผ่านเกณฑ์/.test(r.error.message),'cannot say pass when a point is out of tolerance');
r=await add({cal_date:old,points:[pt({read:null})],verdict:'fail'});ok(!!r.error,'incomplete point refused');
r=await add({cal_date:old,verdict:'limited'});ok(!!r.error,'limited use needs the allowed range');
r=await add({cal_date:old,verdict:'fail'});ok(!!r.error,'fail without a failing point needs a reason');
ok(await n()===0,'nothing saved by refused calls');
r=await add({cal_date:old,points:[pt({read:101,ok:false}),pt({ref:200,read:202,tk:'pct',t:'แรงกด'})],actor:'x@scg.com',ng_count:9,request_id:'MR-FAKE'});
let c=await one('select * from cal_results');
ok(!r.error&&c.actor===mem&&c.ng_count===0&&c.request_id===null&&c.points.every(x=>x.ok),'database sets actor, counts, and judges points (exactly at the limit passes)');
ok(await last()===plan0,'older result does not move the CAL plan');
r=await Q('update','cal_results',{verdict:'fail'},[['id',c.id]],admin);ok((await one('select verdict v from cal_results')).v==='pass','a saved result cannot be edited');
await Q('delete','cal_results',null,[['id',c.id]],mem);ok(await n()===1,'member cannot delete a result');

// --- ปิดใบงาน CAL พร้อมผล ผ่านหน้าเว็บ ---
r=await rpc('open_pmcal_job',{p_machine:'T-01',p_kind:'CAL'},mem);const jid=r.data;ok(!!jid,'CAL job opened');
await db.query('alter table requests disable trigger user');await db.query("update requests set status='po_vendor', po_no='PO-1', vendor='Lab A', assignee=$2 where id=$1",[jid,mem]);await db.query('alter table requests enable trigger user');
const p=await page();await login(p,mem);await p.goto(env.url+'?job='+jid);await p.waitForTimeout(1200);
ok(await p.locator('#crRows .cr-row').count()===2&&await p.inputValue('#crRows .cr-row:nth-child(1) [data-c=ref]')==='100'&&await p.inputValue('#crRows .cr-row:nth-child(1) [data-c=read]')==='','points and tolerance come from the last result, readings are empty');
ok(await p.inputValue('#crLab')==='Lab A','lab filled from the job vendor');
await p.fill('#pvFix','สอบเทียบตามแผน');await p.fill('#pvCost','0');await p.setInputFiles('#pvCert',{name:'cert.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF')});
await p.click('[data-act=close_special]');await p.waitForTimeout(400);ok((await one('select status s from requests where id=$1',[jid])).s==='po_vendor','job stays open until the result is filled in');
const d1=await day(3);await p.fill('#crDate',d1);await p.fill('#crCert','C-77');
await p.fill('#crRows .cr-row:nth-child(1) [data-c=read]','100.2');await p.fill('#crRows .cr-row:nth-child(2) [data-c=read]','201');
ok(await p.inputValue('#crVerdict')==='pass','verdict becomes pass when all points pass');
await p.fill('#crRows .cr-row:nth-child(2) [data-c=read]','209');
ok(await p.inputValue('#crVerdict')==='fail'&&await p.locator('#crVerdict [value=pass]').isDisabled(),'verdict becomes fail and pass is locked');
await p.locator('#crRows').scrollIntoViewIfNeeded();await p.screenshot({path:'cal-close.png',fullPage:true});
await p.click('[data-act=close_special]');await p.waitForTimeout(1500);
c=await one('select *,cal_date::text d from cal_results where request_id=$1',[jid]);
ok((await one('select status s from requests where id=$1',[jid])).s==='closed'&&c?.verdict==='fail'&&c.ng_count===1&&c.lab==='Lab A'&&c.cert_no==='C-77','job closed and result saved together');
ok(c?.files?.length===1&&c.files[0].kind==='cert','certificate linked to the result');
ok(await last()===d1,'next CAL counts from the certificate date, not the closing date');
ok((await p.textContent('#main')).includes('ไม่ผ่าน · ห้ามใช้'),'job page shows the result');

// --- ห้ามใช้ ---
await p.goto(env.url+'?m=T-01');await p.waitForTimeout(1200);
ok((await p.textContent('.ban')).includes('ห้ามใช้เครื่องนี้')&&(await p.textContent('.msum')).includes('ห้ามใช้'),'machine page: do-not-use banner and state');
await p.screenshot({path:'cal-ban.png',fullPage:true});
await p.click('#mCal [data-calres]');await p.waitForTimeout(300);ok((await p.textContent('#modal')).includes('+9')&&await p.locator('#calDel').count()===0,'result detail shows the error; no delete for members');await p.click('#modal [data-close]');
const key=(await one("select key from machine_check_keys where machine_no='T-01'")).key;
r=await rpc('qr_check_form',{p_key:key},'');ok(r.data.cal_ban===d1,'QR form without login reports the ban');
await db.query("update machines set checklist_template='general' where machine_no='T-01'");
const pq=await page({width:390,height:844});await pq.goto(env.url+'?m=T-01&c='+key);await pq.waitForTimeout(1000);ok((await pq.textContent('.ban')).includes('ห้ามใช้'),'QR page on a phone shows the ban');await pq.screenshot({path:'cal-qr.png'});
await db.query("insert into app_users(email,full_name,role) values ('op1@scg.com','Op','operator')");
const po=await page({width:390,height:844});await login(po,'op1@scg.com');await po.goto(env.url+'?m=T-01');await po.waitForTimeout(1200);ok(await po.locator('.ban').count()===1&&await po.locator('[data-calnew]').count()===0,'operator sees the ban but cannot record');
r=await rpc('cal_banned',{p_machine:'T-01'},'');ok(!!r.error,'ban lookup is not callable from outside');
const pa=await page();await login(pa,admin);await pa.evaluate(()=>document.querySelector('.tnav [data-nav="dash"]').click());await pa.waitForTimeout(500);
ok((await pa.textContent('#main')).includes('ห้ามใช้ · สอบเทียบไม่ผ่าน (1)'),'dashboard lists the banned machine');
await p.click('[data-calrep]');await p.waitForTimeout(400);ok((await p.inputValue('#nSym')).includes('อ่านได้ 209')&&await p.inputValue('#nMachine')==='T-01','repair request prefilled from the failed point');

// --- สอบเทียบใหม่ผ่าน = ใช้ได้อีกครั้ง ---
const ph=await page({width:390,height:844});await login(ph,mem);await ph.goto(env.url+'?m=T-01');await ph.waitForTimeout(1200);await ph.click('[data-calnew]');await ph.waitForTimeout(300);
const d2=await day(1);await ph.fill('#crDate',d2);await ph.fill('#modal .cr-row:nth-child(1) [data-c=read]','100');await ph.click('#modal .cr-row:nth-child(2) [data-crdel]');
await ph.screenshot({path:'cal-form-phone.png'});
ok(await ph.evaluate(()=>{const m=document.querySelector('#modal .modal');return m.scrollWidth<=m.clientWidth+1}),'form fits a phone screen');
await ph.click('#crGo');await ph.waitForTimeout(1500);
ok(await n()===3&&await ph.locator('.ban').count()===0&&await last()===d2,'new passing result clears the ban and moves the plan');
r=await rpc('qr_check_form',{p_key:key},'');ok(r.data.cal_ban===null,'QR form no longer reports the ban');
await add({cal_date:await day(0),verdict:'limited',note:'ใช้ได้ไม่เกิน 500 N'});await ph.goto(env.url+'?m=T-01');await ph.waitForTimeout(1200);ok((await ph.textContent('.ban.lim',{timeout:5000})).includes('500 N'),'limited use shows the allowed range');
ok(!errs.length,'no page errors '+errs.join(' | '));
await b.close();await db.end();process.exit(0)})().catch(e=>{console.log('FAIL crashed '+e.message);process.exit(1)});
