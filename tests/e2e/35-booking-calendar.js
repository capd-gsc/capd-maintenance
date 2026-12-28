// 35-booking-calendar.js — bookings as a month calendar — run through tests/run-all.js
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');const env=require('../lib/env.js');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(env.pg);await db.connect();
const row=async(s,a)=>(await db.query(s,a)).rows;const one=async(s,a)=>(await row(s,a))[0];
const b=await chromium.launch();const errs=[];
const page=async vp=>{const p=await b.newPage({viewport:vp||{width:1280,height:900},timezoneId:'Asia/Bangkok'});require('../lib/reveal.js')(p);p.on('pageerror',e=>errs.push(e.message));
  await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));if(res.error)console.log('   [db refused]',res.error.message);r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
  await p.route('**/supabase.js',r=>r.fulfill({body:fs.readFileSync(env.client,'utf8'),contentType:'application/javascript'}));
  await p.route('**/xlsx.full.min.js',r=>r.fulfill({body:'window.XLSX={utils:{book_new:()=>({s:[]}),aoa_to_sheet:a=>({a}),book_append_sheet:(w,s,n)=>w.s.push([n,s.a])},writeFile:(w,n)=>{window.__x=[n,w.s]}}',contentType:'application/javascript'}));
  await p.route('**/qrcode.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));
  await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));return p};
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l);
const U=n=>`user${String(n).padStart(2,'0')}@scg.com`;const H=e=>e?{'x-capd-user':e}:{};const admin=U(1),mem=U(21),other=U(14);
const Q=(op,t,payload,f,e)=>q({op,t,payload,f:f||[],order:[],email:'',headers:H(e)});
const rpc=(t,args,e)=>q({op:'rpc',t,args,email:'',headers:H(e)});
const login=async(p,e)=>{await p.goto(env.url);await p.waitForTimeout(400);await p.fill('#trEmail',e);await p.click('#fTrial button');await p.waitForTimeout(1000)};
const fs1=(await one("select email from app_users where role='foreman_shift' and active limit 1")).email,OP='op1@scg.com';
await db.query("insert into app_users(email,full_name,role) values ($1,'Op','operator')",[OP]);
await db.query("insert into machines(machine_no,machine_name,status,priority,maintenance_type) select 'BK-0'||i,'Tester','Active',(select priority from machines limit 1),(select maintenance_type from machines limit 1) from generate_series(1,4) i");
// day k of next month, Bangkok time
const at=async(k,h)=>(await one("select ((date_trunc('month',now() at time zone 'Asia/Bangkok')+interval '1 month')::date + ($1::int-1) + make_interval(hours=>$2::int)) at time zone 'Asia/Bangkok' t",[k,h])).t.toISOString(),dd=async k=>(await one("select to_char((date_trunc('month',now() at time zone 'Asia/Bangkok')+interval '1 month')::date+($1::int-1),'YYYY-MM-DD') d",[k])).d;
const bk=async(m,k,h,k2,h2,who,pu='ทดสอบ')=>Q('insert','bookings',{machine_no:m,start_at:await at(k,h),end_at:await at(k2,h2),purpose:pu,booked_by:'x'},[],who);
for(const a of[['BK-01',10,9,10,12,mem],['BK-02',10,8,10,17,other],['BK-03',10,13,10,15,other],['BK-04',10,1,10,2,other],['BK-01',14,20,16,6,other],['BK-01',20,22,21,0,other]]){const r=await bk(...a);if(r.error)console.log(r.error.message)}
const d10=await dd(10),d15=await dd(15),wide=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),open=async vp=>{const p=await page(vp);await login(p,mem);await p.evaluate(()=>document.querySelector('.tnav [data-nav=booking]').click());await p.waitForTimeout(400);return p};
const cell=(p,d)=>p.locator(`.bk-cal [data-bkday="${d}"]`),txt=async(p,d)=>(await cell(p,d).innerText()).replace(/\s+/g,' ').trim(),next=async p=>{await p.click('[aria-label="เดือนถัดไป"]');await p.waitForTimeout(250)};
let p=await open({width:1366,height:900});const now=await p.evaluate(()=>new Date(new Date().getFullYear(),new Date().getMonth()+1,0).getDate());ok(await p.locator('.bk-cal .cday:not(.out)').count()===now&&await p.locator('.cday.today.sel').count()===1&&await wide(p),'opens on this month with today chosen');
await next(p);ok(/BK-04 01:00–02:00.*\+1 คิว/.test(await txt(p,d10))&&await cell(p,d10).locator('.ev').count()===4,'a busy day shows three and how many more');
ok(/20:00 →/.test(await txt(p,await dd(14)))&&/ทั้งวัน/.test(await txt(p,d15))&&/→ 06:00/.test(await txt(p,await dd(16))),'a booking over several days shows on each');ok(/22:00–00:00/.test(await txt(p,await dd(20)))&&await txt(p,await dd(21))==='21','ending at midnight stays on its day');
await cell(p,d10).click();await p.waitForTimeout(250);ok(await p.locator('#bkDayBox .bk-r').count()===5&&await p.locator('#bkDayBox .gd-r').count()===4&&await p.locator('#bkDayBox [data-bkdel]').count()===1,'day panel: hours per machine, cancel only my own');await p.screenshot({path:'pc.png',fullPage:true});
await p.selectOption('#bkF','BK-01');await p.waitForTimeout(250);ok(/^10 BK-01 09:00–12:00$/.test(await txt(p,d10))&&await cell(p,d10).locator('.evs .ev-done').count()===1,'one machine only, mine in its own colour');
await cell(p,await dd(12)).click();await p.waitForTimeout(200);ok(/BK-01 ว่างทั้งวัน/.test(await p.textContent('#bkDayBox')),'free day says so');await p.click('#bkDayBox [data-bknew]');ok(await p.inputValue('#bkM')==='BK-01'&&(await p.inputValue('#bkS')).startsWith(await dd(12)),'booking form opens with that machine and day');
await p.fill('#bkP','งานปฏิทิน');await p.click('#bkGo');await p.waitForTimeout(1200);ok(/BK-01 08:00–10:00/.test(await txt(p,await dd(12))),'new booking appears on the calendar');
await p.click('#bkMy');await p.waitForTimeout(200);await p.selectOption('#bkF','');await p.waitForTimeout(200);ok(await p.locator('.bk-cal .ev').count()===2,'only mine');await p.click('#bkMy');
await p.click('.cal-nav .btn');await p.waitForTimeout(200);await p.click('[aria-label="เดือนก่อน"]');await p.waitForTimeout(200);ok(await p.locator('[aria-label="เดือนก่อน"]').isDisabled()&&await p.locator('#bkDayBox [data-bknew]').count()===0,'back one month only; no booking in the past');await p.context().close();
p=await open({width:390,height:844});await next(p);await cell(p,d10).click();await p.waitForTimeout(250);ok(await wide(p)&&await cell(p,d10).locator('.dots').isVisible()&&!await cell(p,d10).locator('.evs').isVisible()&&await p.locator('#bkDayBox .gd-r').count()===4,'phone: dots on the calendar, details below');await p.waitForTimeout(600);ok(await p.locator('#bkDayBox h3').evaluate(e=>{const r=e.getBoundingClientRect();return r.top>60&&r.bottom<innerHeight-150}),'phone: tapping a day brings its details into view');await p.screenshot({path:'ph.png'});
ok(!errs.length,'no page errors '+errs.join(' | '));await b.close();await db.end();process.exit(0)})().catch(e=>{console.log('FAIL crashed',e.message);process.exit(1)});
