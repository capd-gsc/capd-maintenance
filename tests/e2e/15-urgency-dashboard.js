// 15-urgency-dashboard.js — ความเร่งด่วน High / Medium / Low = กำหนดเสร็จ 1 / 3 / 7 วัน, พักงานไม่นับ, หน้า Dashboard ภาพรวม — run through tests/run-all.js
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(require('../lib/env.js').pg);await db.connect();
const row=async(s,a)=>(await db.query(s,a)).rows;
// แก้ข้อมูลย้อนหลังโดยไม่ผ่าน trigger (จำลองเวลาที่ผ่านไป)
const back=async(sql,a)=>{await db.query("set session_replication_role = replica");try{await db.query(sql,a)}finally{await db.query("set session_replication_role = origin")}};
const b=await chromium.launch();const p=await b.newPage({viewport:{width:1280,height:900}});require('../lib/reveal.js')(p);const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));if(res.error)console.log('   [db refused]',res.error.message);r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
await p.route('**/supabase.js',r=>r.fulfill({body:fs.readFileSync(require('../lib/env.js').client,'utf8'),contentType:'application/javascript'}));
await p.route('**/xlsx.full.min.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));
await p.route('**/qrcode.js',r=>r.fulfill({body:fs.readFileSync(require.resolve('qrcode-generator/qrcode.js'),'utf8'),contentType:'application/javascript'}));
await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));
const W=ms=>p.waitForTimeout(ms||500);const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l);
await p.goto(require('../lib/env.js').url);await W(400);
const as=async e=>{if(await p.locator('#logout').count()){await p.click('#logout');await W(800)}await p.fill('#trEmail',e);await p.click('#fTrial button');await W(1000)};
const open=async id=>{await p.evaluate(()=>document.querySelector('.tnav [data-nav="list"]').click());await W(200);await p.click('[data-filter="all"]');await W(200);await p.click(`tr[data-open="${id}"]`);await W(600)};
const J=async id=>(await row('select * from requests where id=$1',[id]))[0];
const H=e=>({'x-capd-user':e});const U=n=>`user${String(n).padStart(2,'0')}@scg.com`;
const upd=(id,payload,e)=>q({op:'update',t:'requests',payload,f:[['id',id]],order:[],email:'',headers:H(e)});

// 1. ฟอร์มแจ้งซ่อม: ไม่เลือกไว้ล่วงหน้า ต้องเลือกเอง · เลือกแล้วบอกกำหนดเสร็จ
await as(U(5));await p.evaluate(()=>document.querySelector('.tnav [data-nav="new"]').click());await W(300);
ok(await p.locator('input[name=nUrg]:checked').count()===0,'no urgency pre-selected');
ok((await p.locator('input[name=nUrg]').evaluateAll(xs=>xs.map(x=>x.value))).join()==='High,Medium,Low','three levels High / Medium / Low');
const before=(await row('select count(*)::int n from requests'))[0].n;
await p.selectOption('#nMachine','M-01');await p.fill('#nSym','Screw ไม่หมุน เครื่องหยุด');await p.check('#nDown');await p.click('#bSubmit');await W(500);
ok((await row('select count(*)::int n from requests'))[0].n===before&&(await p.textContent('.toast')).includes('เลือกความเร่งด่วน'),'cannot send without choosing urgency');
await p.check('#nUrg0');await W(100);ok((await p.textContent('#nUrgDue')).includes('กำหนดเสร็จ'),'choosing a level shows the due time');
await p.click('#bSubmit');await W(800);
const A=(await p.textContent('.h-row h1')).trim();let a=await J(A);
ok(a.urgency==='High'&&a.held_min===0,'job saved as High');
ok((await p.textContent('#main')).includes('กำหนดเสร็จ'),'detail shows the due time');

// 2. Foreman Day อนุมัติ และเปลี่ยนความเร่งด่วนได้ · บันทึกในประวัติ
await as(U(2));await open(A);
ok(await p.inputValue('#apUrg')==='High','approval box shows the current urgency');
await p.selectOption('#apUrg','Medium');await p.click('input[name=apType][value=RMT]');await p.click('[data-act=fd_approve]');await W(800);
a=await J(A);ok(a.urgency==='Medium'&&a.status==='wait_admin','FD changed urgency to Medium while approving');
ok((await row('select action from request_logs where request_id=$1',[A])).some(l=>l.action.includes('High → Medium')),'urgency change written to history');

// 3. เกินกำหนด: เปิดมา 4 วัน (Medium = 3 วัน) → ป้ายแดง "เกิน"
await back("update requests set created_at = now() - interval '4 days' where id=$1",[A]);
await as(U(1));await open(A);
ok(await p.locator('.h-row ~ * .due-late, #main .due-late').count()>0,'4-day-old Medium job shows overdue');

// 4. พักงาน 2 ชม. ไม่นับ · ค่าที่ส่งจากหน้าเว็บแก้ held_min ไม่ได้
let r=await upd(A,{hold_reason:'รออะไหล่',hold_note:'สั่ง Bearing'},U(1));ok(!r.error,'system admin pauses the job');
await back("update requests set hold_since = now() - interval '2 hours' where id=$1",[A]);
await p.evaluate(()=>document.querySelector('[data-refresh], #refresh')?.click());await W(600);await open(A);
ok(await p.locator('#main .due-held').count()>0,'paused job shows the clock stopped');
r=await upd(A,{hold_reason:null,hold_note:null},U(1));a=await J(A);
ok(!r.error&&a.held_min>=119&&a.held_min<=125,'resume adds paused minutes ('+a.held_min+')');
r=await upd(A,{held_min:9999},U(1));a=await J(A);ok(a.held_min>=119&&a.held_min<=125,'held_min cannot be set from the page');

// 5. งานอื่นสำหรับ Dashboard: งานยังเดิน (ไม่หยุด) + Special (ไม่นับกำหนดเสร็จ)
const B=(await q({op:'insert',t:'requests',payload:{machine_no:'T-01',symptom:'ค่าเพี้ยนเล็กน้อย',urgency:'Low',status:'pending_fd'},f:[],order:[],email:'',headers:H(U(14)),ret:true,single:true})).data.id;
ok(!!B,'second job (machine still running)');
r=await q({op:'insert',t:'requests',payload:{machine_no:'T-01',symptom:'x',urgency:'Critical',status:'pending_fd'},f:[],order:[],email:'',headers:H(U(14))});
ok(!!r.error,'old value Critical refused by the database');

// 6. Manager เข้าระบบ → หน้า ภาพรวม
await as(U(9));
ok((await p.textContent('.h-row h1')).includes('ภาพรวมงานบำรุงรักษา'),'manager lands on the dashboard');
const tiles=await p.locator('.dash-tile').evaluateAll(xs=>xs.map(x=>x.querySelector('span').textContent.trim()+'='+x.querySelector('b').textContent.trim()));
ok(tiles.includes('หยุดซ่อม=1'),'machine status: 1 stopped ('+tiles.join(' · ')+')');
ok(tiles.includes('ใช้ได้ มีงานค้าง=1'),'machine status: 1 running with an open job');
const main=await p.textContent('#main');
ok(main.includes(A)&&main.includes('รอ Admin แจ้งซ่อม'),'stopped machine listed with what it is waiting for');
ok(await p.locator('.dash-kpi b.u-Critical').count()===1,'overdue count highlighted');
ok(await p.locator('.stg').count()>=2,'open jobs by stage');
ok(await p.locator('.pmchart > div').count()===12,'PM / CAL monthly chart has 12 months');
await p.click('[data-dash="test"]');await W(300);
const t2=await p.locator('.dash-tile').evaluateAll(xs=>xs.map(x=>x.querySelector('span').textContent.trim()+'='+x.querySelector('b').textContent.trim()));
ok(t2.includes('หยุดซ่อม=0')&&t2.includes('ใช้ได้ มีงานค้าง=1'),'filter เครื่องทดสอบ shows only test machines');
await p.screenshot({path:'dashboard.png',fullPage:true});
await p.setViewportSize({width:390,height:844});await W(300);
ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'dashboard fits a phone screen');
await p.screenshot({path:'dashboard-phone.png',fullPage:true});

// 7. หน้าแรก: จำนวนงานของฉันที่เกินกำหนด
await p.setViewportSize({width:1280,height:900});await as(U(2));
ok(!/เกินกำหนด/.test(await p.textContent('.hello')),'overdue job waiting on Admin is not counted for the foreman');
await as(U(1));await p.evaluate(()=>document.querySelector('.tnav [data-nav="home"]').click());await W(300);ok(/เกินกำหนด 1/.test(await p.textContent('.hello')),'it is counted for the person it waits on');
console.log('errors',errs);await b.close();await db.end();process.exit(0);})();
