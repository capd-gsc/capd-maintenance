// 29-check-summary.js — ไม่ใช้เครื่องวันนี้ · สรุปการตรวจเครื่อง · อ่านเกิน 1,000 แถว — run through tests/run-all.js
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');const env=require('../lib/env.js');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(env.pg);await db.connect();
const row=async(s,a)=>(await db.query(s,a)).rows,one=async(s,a)=>(await row(s,a))[0];const b=await chromium.launch(),errs=[];let cap=0,pages=0;
const page=async vp=>{const p=await b.newPage({viewport:vp||{width:1280,height:900},timezoneId:'Asia/Bangkok'});p.setDefaultTimeout(8000);p.on('pageerror',e=>errs.push(e.message));
  await p.route('http://bridge.local/q',async r=>{const body=JSON.parse(r.request().postData()),res=await q(body);if(res.error)console.log('   [db refused]',res.error.message);if(cap&&body.op==='select'&&Array.isArray(res.data)){if(body.t==='checklist_runs')pages++;res.data=res.data.slice(0,cap)}r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
  await p.route('**/supabase.js',r=>r.fulfill({body:fs.readFileSync(env.client,'utf8'),contentType:'application/javascript'}));
  await p.route('**/xlsx.full.min.js',r=>r.fulfill({body:'window.XLSX={utils:{book_new:()=>({s:[]}),aoa_to_sheet:a=>a,json_to_sheet:a=>a,book_append_sheet:(w,s,n)=>w.s.push([n,s.length])},writeFile:(w,n)=>{window.__x=Object.fromEntries(w.s)}}',contentType:'application/javascript'}));
  await p.route('**/qrcode.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));return p};
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l),U=n=>`user${String(n).padStart(2,'0')}@scg.com`,H=e=>e?{'x-capd-user':e}:{},admin=U(1),mem=U(21),OP='operator1@scg.com';
const Q=(op,t,payload,f,e)=>q({op,t,payload,f:f||[],order:[],email:'',headers:H(e)}),rpc=(t,args,e)=>q({op:'rpc',t,args,email:'',headers:H(e)}),no=r=>!!r.error;
const day=async n=>(await one("select ((now() at time zone 'Asia/Bangkok')::date - $1::int)::text d",[n])).d;
const login=async(p,e)=>{await p.goto(env.url);await p.waitForTimeout(400);await p.fill('#trEmail',e);await p.click('#fTrial button');await p.waitForTimeout(1200)};
await db.query("insert into app_users(email,full_name,role) values ($1,'Op One','operator') on conflict (email) do update set role='operator',active=true",[OP]);
const fd=(await one("select email from app_users where role='foreman_day' and active order by email limit 1")).email,D=await day(0),Y=await day(1);
await db.query('delete from checklist_runs');await db.query("update machines set checklist_template=null");
await db.query("insert into machines(machine_no,machine_name,status) select 'ZX-'||lpad(g::text,2,'0'),'เครื่องทดสอบระบบ','Active' from generate_series(1,26) g");
const [A,B,C,E]=(await row("select machine_no from machines m where status='Active' and not exists(select 1 from requests q where q.machine_no=m.machine_no and q.status not in ('closed','cancelled')) order by machine_no limit 4")).map(x=>x.machine_no);
await Q('update','machines',{checklist_template:'general'},[['machine_no',A]],admin);
ok((await one('select checklist_since::text d from machines where machine_no=$1',[A])).d===D,'assigning a form records the start day');
await Q('update','machines',{checklist_template:'testing',checklist_since:'2020-01-01'},[['machine_no',A]],admin);ok((await one('select checklist_since::text d from machines where machine_no=$1',[A])).d===D,'changing the form keeps the start day; it cannot be typed in');
await Q('update','machines',{checklist_template:null},[['machine_no',A]],admin);ok((await one('select checklist_since d from machines where machine_no=$1',[A])).d===null,'removing the form clears it');
for(const m of [A,B,C,E])await Q('update','machines',{checklist_template:'general'},[['machine_no',m]],admin);
// ---------- กติกาในฐานข้อมูล ----------
const n=async(m,d=D)=>(await one('select count(*)::int n from checklist_idle where machine_no=$1 and run_date=$2',[m,d])).n,idle=(m,e,d)=>Q('insert','checklist_idle',d?{machine_no:m,run_date:d}:{machine_no:m},[],e),del=(m,e,d=D)=>Q('delete','checklist_idle',null,[['machine_no',m],['run_date',d]],e);
ok(!no(await Q('insert','checklist_idle',{machine_no:A,run_date:D,actor:'x@scg.com',checker_name:'x'},[],OP))&&(await one('select actor,checker_name from checklist_idle')).actor===OP,'anyone marks today; the database sets who');
ok(!no(await idle(A,mem,D))&&await n(A)===1,'marking twice changes nothing');
ok(no(await idle(B,OP,Y))&&no(await idle(B,mem,Y))&&no(await idle(B,'outsider@scg.com',D))&&no(await idle(B,fd,await day(-1)))&&no(await idle(B,fd,await day(61))),'past days are for Foreman Day; no future, nothing older than 60 days, no strangers');
ok(!no(await idle(B,fd,Y))&&await n(B,Y)===1,'Foreman Day marks a past day');
await del(A,mem);ok(await n(A)===1,'someone else’s mark cannot be removed');await del(A,OP);ok(await n(A)===0,'the person who marked it can undo it today');
const nof=(await one("select machine_no from machines where checklist_template is null and status='Active' limit 1")).machine_no;ok(no(await idle(nof,OP,D)),'a machine without a form is refused');
const res=ng=>[{t:'สภาพ',k:'ok',ok:!ng,...(ng?{note:'หลวม'}:{})},{t:'สายไฟ',k:'ok',ok:true}],run=(m,ng,e=OP)=>Q('insert','checklist_runs',{machine_no:m,results:res(ng)},[],e);
await idle(C,OP,D);ok(!no(await run(C,true))&&await n(C)===0&&no(await idle(C,fd,D)),'checking after all replaces the mark, and a checked day cannot be marked');
const key=async m=>(await one('select key from machine_check_keys where machine_no=$1',[m])).key;
ok(no(await rpc('qr_check_idle',{p_key:'x'.repeat(32),p_name:'สมใจ'}))&&no(await rpc('qr_check_idle',{p_key:await key(E),p_name:' '}))&&no(await idle(E,'',D)),'QR needs a valid code and a name; no anonymous insert');
// ---------- QR บนมือถือ ----------
const m1=await page({width:390,height:844});await m1.goto(env.url+'?m='+encodeURIComponent(E)+'&c='+await key(E));await m1.waitForTimeout(900);
await m1.click('#qcIdle');ok(await n(E)===0,'QR: name is asked first');await m1.fill('#qcName','สมใจ');await m1.click('#qcIdle');ok(await n(E)===0,'QR: needs a second tap');await m1.click('#qcIdle');await m1.waitForTimeout(500);
const er=await one('select actor,checker_name from checklist_idle where machine_no=$1',[E]);ok(er?.actor==='qr'&&er.checker_name==='สมใจ'&&/ไม่ใช้เครื่องแล้ว/.test(await m1.locator('#qcIdleBox').innerText()),'QR: helper marks the machine not in use');
await m1.reload();await m1.waitForTimeout(900);ok(/สมใจ/.test(await m1.locator('#qcIdleBox').innerText())&&await m1.locator('#qcIdle').count()===0&&await m1.locator('#ckGo').count()===1,'QR: next scan shows it and can still check');
// ---------- หน้าสรุป ----------
await db.query('alter table checklist_runs disable trigger user');
const back=(m,d,ng)=>db.query('insert into checklist_runs(machine_no,run_date,results,ng_count,actor,created_at) values($1,$2,$3,$4,$5,$2::date+time \'08:00\')',[m,d,JSON.stringify(res(ng)),ng?1:0,OP]);
await db.query('alter table machines disable trigger user');await db.query('update machines set checklist_since=$1 where checklist_template is not null',[await day(5)]);await db.query('alter table machines enable trigger user');
for(const i of [1,2,3,4,5])await back(A,await day(i),i===2);await back(B,await day(2),true);await back(B,await day(3),true);
await db.query('alter table checklist_runs enable trigger user');
const p=await page();await login(p,fd);const nav=(v,t)=>p.evaluate(([v,t])=>document.querySelector(`.tnav [data-nav="${v}"]${t?`[data-navtab="${t}"]`:''}`).click(),[v,t]);
await nav('dash');await p.waitForTimeout(300);ok(/วันนี้ 1 \/ 3/.test((await p.locator('.ck-dl').innerText()).replace(/\s+/g,' ')),'overview: 1 of 3 checked, the idle machine is not counted');
await p.click('.ck-dl .btn');await p.waitForTimeout(400);const mxr=async m=>(await p.locator('#ckMx tbody tr',{hasText:m}).first().locator('.cm-p').innerText()).trim();
// A: 5/5 · B: 2 ตรวจ + 1 ไม่ใช้ + 2 ขาด = 50% · E: ขาด 5
ok(await mxr(A)==='100%'&&await mxr(B)==='50%'&&await mxr(E)==='0%','percent leaves out not-in-use days and today');
ok(/NG ที่ยังไม่แจ้งซ่อม \(2\)/.test(await p.locator('#main').innerText())&&await p.locator('.ck-ngr').count()===2,'NG list: latest result still NG, cleared ones are gone');
const top=await p.locator('.ck-top').allInnerTexts();ok(top.length===3&&top[0].includes(B)&&/2\s*จาก 2 ครั้ง/.test(top[0]),'most frequent NG items come first');
ok(await p.locator('.ck-wk > div').count()===8&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'8 weeks shown, page fits');
await p.screenshot({path:'29-summary.png',fullPage:true});
await p.locator('#ckMx tbody tr',{hasText:E}).first().locator('.c-miss').last().click();await p.click('#idGo');await p.waitForTimeout(900);ok(await n(E,Y)===1,'Foreman Day marks a missed day from the table');
await p.locator(`[data-iday="${await day(4)}"]`).click();await p.click('#idGo');await p.waitForTimeout(900);ok(await n(E,await day(4))===1&&await n(B,await day(4))===1&&await n(A,await day(4))===0,'marking a whole day skips machines already checked');
ok(await mxr(B)==='67%','percent follows');
await p.locator('.ck-ngr',{hasText:C}).locator('[data-ckjob]').click();await p.waitForTimeout(400);ok((await p.inputValue('#nMachine'))===C&&/หลวม/.test(await p.locator('#main textarea').first().inputValue()),'report button fills the repair form');
await db.query('begin');await db.query("select set_config('request.headers',$1,true)",[JSON.stringify(H(mem))]);await db.query("insert into requests(machine_no,reporter,symptom,urgency,machine_down,down_since) values($1,$2,'x','High',true,now()-interval '2 days')",[B,mem]);await db.query('commit');
await p.goto(env.url);await p.waitForTimeout(1200);await nav('checks','ck:today');await p.waitForTimeout(300);await p.locator('[data-tabbtn="ck:sum"]').click();await p.waitForTimeout(400);
ok(await p.locator('.ck-ngr').count()===1&&await p.locator('#ckMx tbody tr',{hasText:B}).first().locator('.c-down').count()>=1,'a repair job clears the NG and stopped days show as stopped');
// ---------- ผู้ใช้เครื่อง: ปุ่มในหน้าต่างตรวจ ----------
const o=await page({width:390,height:844});await login(o,OP);await o.locator(`[data-ck="${A}"]`).first().click();await o.waitForTimeout(300);await o.click('#modal [data-idle]');await o.click('#idGo');await o.waitForTimeout(900);
ok(await n(A)===1&&/วันนี้ไม่ใช้เครื่อง/.test(await o.locator('#main').innerText()),'operator marks not in use from the check form');
// ---------- เกิน 1,000 แถว ----------
await db.query('alter table checklist_runs disable trigger user');await db.query('delete from checklist_runs');
await db.query("insert into checklist_runs(id,machine_no,run_date,results,ng_count,actor) overriding system value select 100000+row_number() over (order by d,machine_no),machine_no,(now() at time zone 'Asia/Bangkok')::date-60+d,'[{\"t\":\"a\",\"k\":\"ok\",\"ok\":true}]',0,$1 from (select machine_no from machines where status='Active' order by machine_no limit 25) m, generate_series(1,58) d",[OP]);
await db.query('alter table checklist_runs enable trigger user');const tot=(await one('select count(*)::int n from checklist_runs')).n;
cap=1000;pages=0;const p2=await page();await login(p2,admin);const seen=async()=>{await p2.evaluate(()=>document.querySelector('.tnav [data-navtab="ck:today"]').click());return p2.locator('[data-pane="ck:hist"] tbody tr').count()};const pg=pages;ok(tot>1000&&await seen()===tot&&pg>=2&&pg%2===0,`all ${tot} results load when the server sends 1,000 at a time`);
pages=0;await p2.evaluate(()=>{const n=Date.now;Date.now=()=>n()+6e4;document.dispatchEvent(new Event('visibilitychange'))});await p2.waitForTimeout(1500);ok(pages===1&&await seen()===tot,'the automatic refresh reads only recent days and keeps the rest');
await p2.evaluate(()=>document.querySelector('.tnav [data-nav=admin]').click());await p2.click('#backupBtn');await p2.waitForTimeout(900);ok(await p2.evaluate(()=>window.__x&&window.__x.checklist_runs)===tot&&await p2.evaluate(()=>window.__x.checklist_idle)>=1,'the backup file has every check result');
ok(!errs.length,'no page errors '+errs.join(' | '));await b.close();await db.end();process.exit(0)})().catch(e=>{console.log('FAIL crashed',e.message);process.exit(1)});
