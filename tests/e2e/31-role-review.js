// 31-role-review.js — approval needs a chosen route; reporter confirms the fix; urgent night jobs for the shift foreman; my machines; waiting MEMO on the overview
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');const env=require('../lib/env.js');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(env.pg);await db.connect();const rows=async(s,a)=>(await db.query(s,a)).rows,one=async(s,a)=>(await rows(s,a))[0];
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l),errs=[];const b=await chromium.launch();
await db.query("insert into app_users(email,full_name,role) values('op@scg.com','Op One','operator'),('op2@scg.com','Op Two','operator')");
const rpc=(email,args)=>q({op:'rpc',email,t:'confirm_fix',args});
const page=async(em,vp={width:390,height:844},clock)=>{const c=await b.newContext({viewport:vp,timezoneId:'Asia/Bangkok'});const p=await c.newPage();p.setDefaultTimeout(6000);p.on('pageerror',e=>errs.push(em+' '+e.message));if(clock)await p.clock.setFixedTime(new Date(clock));
 await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));r.fulfill({body:JSON.stringify(res),contentType:'application/json',headers:{'access-control-allow-origin':'*'}})});
 for(const[g,f]of[['**/supabase.js',env.client],['**/xlsx.full.min.js',require.resolve('xlsx/dist/xlsx.full.min.js')],['**/qrcode.js',require.resolve('qrcode-generator/qrcode.js')]])await p.route(g,r=>r.fulfill({body:fs.readFileSync(f,'utf8'),contentType:'application/javascript'}));
 await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));
 await p.goto(env.url);await p.evaluate(e=>localStorage.setItem('capd-trial-user',e),em);await p.goto(env.url);await p.waitForSelector('#main');await p.waitForTimeout(600);return p};
const J=id=>one('select * from requests where id=$1',[id]);const wide=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
const mk=(m,o={})=>one(`insert into requests(machine_no,reporter,symptom,urgency,status,job_type,repair_unit,approved_by,fix_detail,end_at,closed_by,updated_at,memo_approvers,vendor,quotation_amount,memo_no,assignee) values($1,$2,$3,$4,$5,$6,$7,'user02@scg.com',$8,now(),$9,$10,$11,$12,$13,$14,$15) returning id`,[m,o.rep||'op@scg.com',o.sym||'เสีย',o.urg||'Medium',o.st||'pending_fd',o.jt||null,o.jt==='normal'?'RMT':null,o.fix||null,o.by||null,o.upd||new Date(),o.app||[],o.v||null,o.amt||null,o.memo||null,o.asg||null]).then(r=>r.id);
await db.query("alter table requests disable trigger user");
const A=await mk('M-01',{sym:'มอเตอร์ไม่หมุน'}),C1=await mk('M-01',{sym:'สายพานขาด',st:'closed',jt:'normal',fix:'เปลี่ยนสายพาน',by:'user02@scg.com'}),C2=await mk('M-01',{sym:'รั่ว',st:'closed',jt:'normal',fix:'ขันแน่น',by:'user02@scg.com'}),OLD=await mk('M-01',{sym:'เก่า',st:'closed',jt:'normal',fix:'x',by:'user02@scg.com',upd:new Date(Date.now()-20*864e5)}),SELF=await mk('M-01',{sym:'ทำเอง',st:'closed',jt:'self_fix',fix:'x',by:'op@scg.com'}),H=await mk('MD-01',{sym:'ด่วนกลางคืน',urg:'High'}),MM=await mk('T-01',{sym:'โหลดเซลล์เสีย',st:'memo_approval',jt:'special',app:['user09@scg.com','user10@scg.com'],v:'ABC',amt:45000,memo:'M-77',asg:'user21@scg.com'});
await db.query("alter table requests enable trigger user");
// 1 route must be chosen
let p=await page('user02@scg.com');await p.evaluate(i=>document.querySelector(`[data-open="${i}"]`).click(),A);await p.waitForSelector('#actbar');
ok(await p.locator('input[name=apType]:checked').count()===0,'no repair route is preselected');
await p.click('#actbar button:has-text("อนุมัติซ่อม")');await p.waitForTimeout(500);ok((await J(A)).status==='pending_fd'&&/เลือกช่องทาง/.test(await p.textContent('.toast'))&&await p.locator('.choice.need').count()===1,'one tap on the phone bar no longer approves');await p.screenshot({path:'rv-pick.png'});
await p.click('label:has(input[name=apType][value=FM])');await p.waitForTimeout(150);ok(/ส่ง FM/.test(await p.textContent('#actbar')),'button names the chosen route');
await p.click('#actbar .btn.ok');await p.waitForTimeout(900);let a=await J(A);ok(a.status==='wait_admin'&&a.repair_unit==='FM','approved to the chosen route');
// 2 reporter confirms
let r=await rpc('op2@scg.com',{p_id:C1,p_ok:true});ok(!!r.error,'someone else cannot confirm');r=await rpc('op@scg.com',{p_id:OLD,p_ok:true});ok(/14 วัน/.test(r.error?.message),'too old to confirm');r=await rpc('op@scg.com',{p_id:SELF,p_ok:true});ok(!!r.error,'self-fixed job needs no confirmation');r=await rpc('op@scg.com',{p_id:C1,p_ok:false,p_note:' '});ok(!!r.error,'not fixed needs a note');
r=await q({op:'update',email:'user01@scg.com',t:'requests',f:[['id',C1]],payload:{confirm:'ok'}});ok(!!r.error&&(await J(C1)).confirm===null,'even an admin cannot write the result directly');
p=await page('op@scg.com');ok(await p.locator('.cf-box .cf-row').count()===2,'reporter home lists the two finished jobs');ok(await wide(p),'phone: no sideways scroll');await p.screenshot({path:'rv-op.png'});
await p.click(`[data-cfok="${C1}"]`);await p.waitForTimeout(1200);ok((await J(C1)).confirm==='ok'&&await p.locator('.cf-box .cf-row').count()===1,'ใช้ได้แล้ว saved and leaves the list');
await p.click(`[data-cfbad="${C2}"]`);await p.click('#cfGo');await p.waitForTimeout(200);ok((await J(C2)).confirm===null,'dialog asks for the symptom');await p.fill('#cfNote','ยังหยดอยู่');await p.check('#cfDown');await p.screenshot({path:'rv-bad.png'});await p.click('#cfGo');await p.waitForTimeout(1500);
const n=await one('select * from requests where redo_of=$1',[C2]);ok(n&&n.status==='pending_fd'&&n.reporter==='op@scg.com'&&n.machine_down&&/ยังหยดอยู่/.test(n.symptom)&&(await J(C2)).status==='closed','ยังไม่หาย opens a linked job; old job stays closed');
ok((await p.textContent('#main')).includes(C2),'new job shows where it came from');r=await rpc('op@scg.com',{p_id:C2,p_ok:true});ok(!!r.error,'only one answer per job');
ok((await rows('select 1 from request_logs where request_id=any($1)',[[C1,C2,n.id]])).length===3,'history written');
// 3 night urgent job
const night='2026-12-28T22:00:00+07:00',day='2026-12-28T10:00:00+07:00';
p=await page('user05@scg.com',undefined,night);ok(await p.locator(`.tcard [data-open="${H}"]`).count()===1&&/ซ่อมด่วน/.test(await p.textContent('.tcards')),'22:00: urgent job is in the shift foreman tasks');await p.screenshot({path:'rv-night.png'});
await p.click(`.tcard [data-open="${H}"]`);await p.waitForSelector('#actbar');await p.click('#actbar .btn.ok');await p.waitForTimeout(300);ok((await J(H)).status==='pending_fd'&&/RMT หรือ FM/.test(await p.textContent('.toast')),'urgent approval also needs RMT or FM');
p=await page('user05@scg.com',undefined,day);ok(await p.locator('.tcard').count()===0,'10:00: it is not');
// 4 my machines
p=await page('user14@scg.com');ok(await p.locator(`.mm-box [data-open="${A}"]`).count()===1&&await p.locator(`.mm-box [data-open="${H}"]`).count()===0,'machine owner sees open jobs of own machines only');await p.screenshot({path:'rv-mine.png'});
// 5 manager
p=await page('user09@scg.com');ok(await p.locator('.memo-box').count()===1&&/M-77.*45,000/.test(await p.textContent('.memo-box'))&&await p.locator('.memo-box').evaluate(e=>e.getBoundingClientRect().top<300),'manager lands on the waiting MEMO');ok(await wide(p),'phone: overview fits');await p.screenshot({path:'rv-mgr.png'});
await p.click('.memo-box [data-open]');await p.waitForTimeout(700);ok((await p.textContent('#actArea')).includes('พิจารณา MEMO'),'opens at the approval');
p=await page('user10@scg.com');ok(await p.locator('.memo-box').count()===0,'second approver waits for the first');
ok(!errs.length,'no page errors '+errs.join(' | '));await b.close();process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});
