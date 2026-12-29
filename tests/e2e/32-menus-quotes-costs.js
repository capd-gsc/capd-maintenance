// 32-menus-quotes-costs.js — quote table fits, badge counts once, repair cost is never guessed, short menus per role, user search
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');const env=require('../lib/env.js');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(env.pg);await db.connect();const rows=async(s,a)=>(await db.query(s,a)).rows,one=async(s,a)=>(await rows(s,a))[0];
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l),errs=[];const b=await chromium.launch();
await db.query("insert into app_users(email,full_name,role) values('op@scg.com','Op One','operator'),('sap@scg.com','Sap','admin')");
const page=async(em,vp={width:390,height:844},clock)=>{const c=await b.newContext({viewport:vp,timezoneId:'Asia/Bangkok'});const p=await c.newPage();p.setDefaultTimeout(6000);p.on('pageerror',e=>errs.push(em+' '+e.message));if(clock)await p.clock.setFixedTime(new Date(clock));
 await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));r.fulfill({body:JSON.stringify(res),contentType:'application/json',headers:{'access-control-allow-origin':'*'}})});
 for(const[g,f]of[['**/supabase.js',env.client],['**/xlsx.full.min.js',require.resolve('xlsx/dist/xlsx.full.min.js')],['**/qrcode.js',require.resolve('qrcode-generator/qrcode.js')]])await p.route(g,r=>r.fulfill({body:fs.readFileSync(f,'utf8'),contentType:'application/javascript'}));
 await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));
 await p.goto(env.url);await p.evaluate(e=>localStorage.setItem('capd-trial-user',e),em);await p.goto(env.url);await p.waitForSelector('#main');await p.waitForTimeout(600);return p};
const J=id=>one('select * from requests where id=$1',[id]);const wide=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
const mk=(m,o={})=>one(`insert into requests(machine_no,reporter,symptom,urgency,status,job_type,repair_unit,approved_by,fix_detail,end_at,closed_by,updated_at,memo_approvers,vendor,quotation_amount,memo_no,assignee) values($1,$2,$3,$4,$5,$6,$7,'user02@scg.com',$8,now(),$9,$10,$11,$12,$13,$14,$15) returning id`,[m,o.rep||'op@scg.com',o.sym||'เสีย',o.urg||'Medium',o.st||'pending_fd',o.jt||null,o.jt==='normal'?'RMT':null,o.fix||null,o.by||null,o.upd||new Date(),o.app||[],o.v||null,o.amt||null,o.memo||null,o.asg||null]).then(r=>r.id);
await db.query("alter table requests disable trigger user");
const A=await mk('M-01'),Q=await mk('T-01',{st:'quotation',jt:'special',asg:'user21@scg.com'}),X=await mk('M-01',{st:'ext_repair',jt:'normal'}),X2=await mk('MD-01',{st:'ext_repair',jt:'normal'}),MM=await mk('T-01',{st:'memo_approval',jt:'special',app:['user09@scg.com'],v:'ABC',amt:45000,memo:'M-7',asg:'user21@scg.com'});
await db.query("alter table requests enable trigger user");
const nav=(p,v)=>p.evaluate(v=>document.querySelector(`[data-nav="${v}"]`).click(),v).then(()=>p.waitForTimeout(350));
const openJ=async(p,id)=>{await nav(p,'list');await p.evaluate(()=>document.querySelector('[data-filter=all]').click());await p.waitForTimeout(200);await p.evaluate(i=>document.querySelector(`[data-open="${i}"]`).click(),id);await p.waitForTimeout(600)};
const PC={width:1366,height:768};let p;
// 6 quotes
for(const[w,h,n]of[[1366,768,'pc'],[1200,800,'pcs'],[1024,768,'tab'],[390,844,'ph'],[360,740,'phs']]){p=await page('user21@scg.com',{width:w,height:h});await openJ(p,Q);
 const f=await p.evaluate(()=>{const b=document.querySelector('.q-wrap').getBoundingClientRect(),els=[...document.querySelectorAll('.q-wrap input')];return els.every(e=>{const r=e.getBoundingClientRect();return r.width>=12&&r.left>=b.left-1&&r.right<=b.right+1})&&document.querySelector('.q-wrap').scrollWidth<=document.querySelector('.q-wrap').clientWidth+1});ok(f&&await wide(p),`quotes: every box incl. the file is on screen at ${w}px`);await p.locator('.q-wrap').scrollIntoViewIfNeeded();await p.screenshot({path:`q-${n}.png`});await p.context().close()}
// 7 badge
const bn=p=>p.evaluate(()=>+(document.querySelector('.bnav [data-hue=work] .badge')?.textContent||0));
p=await page('user09@scg.com');ok(await bn(p)===1,'manager: one MEMO counts once');p=await page('user02@scg.com');ok(await bn(p)===3,'FD: one approval + two repairs = 3');
// 8 cost
await openJ(p,X);ok(await p.inputValue('#exCost')==='','cost starts empty');await p.fill('#exFix','เปลี่ยนสาย');await p.click('#actbar .btn.ok');await p.waitForTimeout(400);ok((await J(X)).status==='ext_repair'&&/ค่าใช้จ่าย/.test(await p.textContent('.toast')),'closing asks for the cost');await p.screenshot({path:'cost.png'});
await p.check('#exNoCost');await p.click('#actbar .btn.ok');await p.waitForTimeout(1000);let x=await J(X);ok(x.status==='closed'&&x.cost_thb===null&&(await p.textContent('#main')).includes('ยังไม่ได้กรอก'),'unknown cost stays empty, not 0');
await openJ(p,X2);await p.fill('#exFix','ปรับ');await p.fill('#exCost','0');await p.click('#actbar .btn.ok');await p.waitForTimeout(1000);x=await J(X2);ok(x.status==='closed'&&+x.cost_thb===0&&x.cost_thb!==null,'a real 0 is kept');
await nav(p,'report');ok(/ยังไม่กรอก 1 ใบ/.test(await p.textContent('.tiles')),'report says how many costs are missing');
// 9 menus
const main=p=>p.evaluate(()=>[...document.querySelectorAll('.tnav [data-nav]')].filter(e=>e.checkVisibility()).length);
for(const[e,n,max,all]of[['user11','member',10,15],['user05','foreman shift',9,15],['user02','foreman day',12,15],['user09','manager',7,14],['sap','admin SAP',7,15]]){p=await page(e+'@scg.com',PC);const v=await main(p),t=await p.locator('.tnav [data-nav]').count();ok(v===max&&t===all,`${n}: ${v} menus shown of ${t}`);await p.screenshot({path:`m-${e}.png`});
 await p.click('.side-more>summary');await p.waitForTimeout(150);ok(await main(p)===t,`${n}: the rest opens under เมนูอื่นๆ`);await p.click('.tnav .side-more [data-nav] >> nth=0');await p.waitForTimeout(300);ok(await p.locator('.side-more[open] .sn.on').count()===1,`${n}: group stays open on the current page`);await p.context().close()}
p=await page('user11@scg.com');await p.click('#moreBtn');await p.waitForTimeout(300);ok(await p.locator('#modal .side-more:not([open])').count()===1&&await wide(p),'phone sheet is short too');await p.screenshot({path:'sheet.png'});await p.click('#modal summary');await p.click('#modal [data-nav=report]');await p.waitForTimeout(400);await p.click('#main .grp-tabs [data-nav=budget]');await p.waitForTimeout(400);ok(/งบประมาณ/.test(await p.textContent('#main')),'phone: other menus still open');
p=await page('user01@scg.com',PC);ok(await p.locator('.side-more').count()===0,'system administrator sees every menu');
await nav(p,'admin');await p.fill('#uq','user05');const rowsN=()=>p.evaluate(()=>[...document.querySelectorAll('[data-uq]')].filter(e=>e.checkVisibility()).length);ok(await rowsN()===1&&/พบ 1 คน/.test(await p.textContent('#uqN')),'user search by email');await p.fill('#uq','foreman shift');ok(await rowsN()===4,'user search by role');await p.screenshot({path:'users.png'});
await p.fill('#uq','user05');const i=await p.evaluate(()=>[...document.querySelectorAll('[data-uq]')].findIndex(e=>!e.hidden));await p.fill('#pn'+i,'User Five');await p.click(`[data-psave="${i}"]`);await p.waitForTimeout(900);ok((await one("select full_name f from app_users where email='user05@scg.com'")).f==='User Five'&&await rowsN()===1,'saving a found user edits the right person and keeps the search');
await p.click('#uAdd');await p.waitForTimeout(600);ok(await p.evaluate(()=>document.activeElement.id)==='psEmail','add-user button jumps to the form');
ok(!errs.length,'no page errors '+errs.join(' | '));await b.close();process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});
