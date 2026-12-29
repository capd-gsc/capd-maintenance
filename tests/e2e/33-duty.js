// 33-duty.js — monthly shift schedule: rotation as in the department's sheet, sign up, foreman signs others, day off, topics — run through tests/run-all.js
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
await db.query("update app_users set short_name='BP' where email=$1",[mem]);await db.query("update app_users set short_name='PY' where email=$1",[other]);
await rpc('crew_save',{p:{names:['สมชาย ช่วยงาน'],shift:'A',machines:[]}},fs1);
const cid=async w=>(await one('select id from crew where email=$1 or name=$1',[w]))?.id,t=async n=>(await one('select id from duty_tasks where name=$1',[n])).id,td=async(k=0)=>(await one("select ((now() at time zone 'Asia/Bangkok')::date+$1::int)::text d",[k])).d;
const ME=await cid(mem),OT=await cid(other),HP=await cid('สมชาย ช่วยงาน'),STB=await t('STB Charac'),OFF=await t('Off'),JET=await t('แทน JET');const cnt=async()=>(await one('select count(*)::int n from duty_entries')).n;
const add=(task,crew,f,to,e)=>rpc('duty_add',{p_task:+task,p_crew:+crew,p_from:f,p_to:to||f},e);
ok((await row('select name from duty_tasks order by sort')).map(x=>x.name).join('|')==='STB Charac|Off|แทน JET|Safety network & Other|QCC','topics as in the sheet');
// rules in the database
const d3=await td(3),y2=await td(-2),y1=await td(-1);
let r=await add(STB,ME,d3,await td(5),mem);ok(!r.error&&+r.data===3&&await cnt()===3,'own name, three days at once');
r=await add(STB,ME,d3,null,mem);ok(!r.error&&+r.data===0&&await cnt()===3,'same again adds nothing');
ok(!!(await add(STB,OT,d3,null,mem)).error,'a member cannot sign someone else');ok(!!(await add(STB,ME,y2,null,mem)).error&&!(await add(STB,ME,y1,null,mem)).error,'members: from yesterday on, not older');
ok(!(await add(JET,OT,y2,null,fs1)).error&&!(await add(JET,HP,d3,null,fs1)).error,'foreman signs others, past days and helpers');
r=await add(OFF,ME,await td(2),d3,mem);ok(/STB Charac/.test(r.error?.message)&&(await cnt())===6,'day off on a working day is refused, nothing half saved');
ok(!(await add(OFF,OT,d3,null,other)).error&&!!(await add(JET,OT,d3,null,fs1)).error,'no work on a day off');
ok(!!(await add(STB,ME,d3,await td(50),mem)).error&&!!(await add(STB,ME,d3,await td(1),mem)).error&&!!(await add(STB,ME,d3,null,OP)).error,'too long, reversed and operator refused');
const eid=async(c,d)=>(await one('select id from duty_entries where crew_id=$1 and day=$2',[c,d]))?.id;
ok(!!(await rpc('duty_del',{p_id:+await eid(OT,d3)},mem)).error&&!!(await rpc('duty_tasks_save',{p:[{name:'x'}]},mem)).error,'members cannot remove others or change topics');
ok(!!(await Q('insert','duty_entries',{day:d3,task_id:+STB,crew_id:+OT},[],admin)).error&&!(await rpc('duty_del',{p_id:1},'')).data&&!!(await rpc('duty_del',{p_id:1},'')).error,'no direct writes, nothing without a user');
ok((await Q('select','duty_entries',null,[],mem)).data.length===7,'users read it');
// member on a computer
let p=await page({width:1366,height:820});await p.clock.setFixedTime(new Date('2027-01-05T03:00:00Z'));await login(p,mem);await p.click('.tnav [data-nav=duty]');await p.waitForTimeout(500);
const line=n=>p.evaluate(n=>[...document.querySelectorAll('.dy tbody tr')][n].innerText.replace(/\s+/g,' ').trim().split(' ').slice(1).join(''),n);
ok(await p.textContent('.dy-t')==='มกราคม 2027'&&await line(0)==='DBBBCCCAAADDDBBBCCCAAADDDBBBCCC'&&await line(1)==='CAAADDDBBBCCCAAADDDBBBCCCAAADDD','January 2027 rotation equals the sheet, all 31 days');
ok(await p.evaluate(()=>{const w=document.querySelector('.dy-wrap');return w.scrollWidth<=w.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth}),'whole month fits at 1366');
await db.query('delete from duty_entries');
const cell=async(d,t)=>{await p.click(`.dy [data-dyd="${d}"][data-dyt="${t}"]`);await p.waitForTimeout(250)};const far=await td(6),M=far.slice(0,7);
await p.clock.setFixedTime(new Date());await p.click('[data-nav=home] >> nth=0');await p.waitForTimeout(300);await p.click('.tnav [data-nav=duty]');await p.waitForTimeout(300);
if(M!==(await td()).slice(0,7)){await p.click('[data-dym="1"]');await p.waitForTimeout(300)}
await cell(far,STB);ok(await p.locator('#dyWho').count()===0&&await p.locator('.dy-row.on').count()===1,'member: signs own name only, clicked topic marked');
await p.click(`[data-dyadd="${STB}"]`);await p.waitForTimeout(1200);ok(await p.locator('#modal .dy-p.me').count()===1&&(await p.textContent(`.dy [data-dyd="${far}"][data-dyt="${STB}"]`))==='BP','signed: initials in the cell, window stays open');
await p.click('#modal [data-dydel]');await p.waitForTimeout(1200);ok(await cnt()===0,'and taken out again');await p.click('#modal [data-close]');await p.context().close();
// foreman
p=await page({width:1366,height:820});await login(p,fs1);await p.click('.tnav [data-nav=duty]');await p.waitForTimeout(400);if(M!==(await td()).slice(0,7)){await p.click('[data-dym="1"]');await p.waitForTimeout(300)}
await cell(far,JET);await p.selectOption('#dyWho',String(OT));await p.click(`[data-dyadd="${JET}"]`);await p.waitForTimeout(1200);await p.selectOption('#dyWho',String(HP));await p.click(`[data-dyadd="${JET}"]`);await p.waitForTimeout(1200);await p.screenshot({path:'day.png'});await p.click('#modal [data-close]');
const cj=(await p.innerText(`.dy [data-dyd="${far}"][data-dyt="${JET}"]`)).replace(/\s+/g,' ').trim();ok(cj==='PY สมชาย','foreman signed two people in one cell');
await p.click('#dyTasks');await p.click('#dyNew');await p.fill('#dyTl .dy-tr:last-child .inp','ล้าง Hopper');await p.click('#dyTl .dy-tr:last-child [data-up]');await p.uncheck('#dyTl .dy-tr:nth-child(4) [data-f=on]');await p.screenshot({path:'topics.png'});await p.click('#dyGo');await p.waitForTimeout(1000);
const nm2=await p.evaluate(()=>[...document.querySelectorAll('.dy tbody th')].map(e=>e.textContent).join('|'));ok(nm2==='กะดึก|กะเช้า|STB Charac|Off|แทน JET|ล้าง Hopper|QCC','topics added, moved and hidden');
await p.click('#dyXls');await p.waitForTimeout(200);const x=await p.evaluate(()=>window.__x);ok(/^CAPD-Shift-\d{4}-\d\d\.xlsx$/.test(x[0])&&x[1][0][1][7][+far.slice(8)]==='PY, สมชาย'&&x[1][0][1][3][0]==='กะดึก','Excel has the sheet layout');
await p.screenshot({path:'pc.png'});await p.emulateMedia({media:'print'});const pdf=(await p.pdf({path:'duty.pdf',preferCSSPageSize:true})).toString('latin1');ok((pdf.match(/\/Type\s*\/Page[^s]/g)||[]).length===1,'prints on one page');await p.emulateMedia({media:'screen'});
ok(await p.locator('.tnav [data-nav=duty],.tnav [data-nav=shift]').count()===1&&/งานกะ/.test(await p.textContent('.tnav .on')),'one menu for both');await p.click('.grp-tabs [data-nav=shift]');await p.waitForTimeout(250);ok(await p.locator('#snNew').count()===1&&/งานกะ/.test(await p.textContent('.tnav .on'))&&/ส่งต่อกะ/.test(await p.textContent('.grp-tabs .on')),'handover tab, menu stays marked');await p.screenshot({path:'tab.png'});await p.click('.grp-tabs [data-nav=duty]');await p.waitForTimeout(250);await p.click('[data-dym="1"]');await p.waitForTimeout(200);await p.click('[data-dym="0"]');await p.waitForTimeout(200);ok(await p.locator('[data-dym="0"]').count()===0,'month buttons');await p.context().close();
// phone
await add(STB,ME,await td(),await td(1),mem);p=await page({width:390,height:844});await login(p,mem);ok(/งานของฉันในตารางกะ/.test(await p.textContent('#main'))&&/STB Charac/.test(await p.textContent('.dy-home')),'home shows my coming days');
await p.click('.dy-home [data-nav=duty]');await p.waitForTimeout(400);ok(await p.isVisible('.dy-d.now .dy-p.me')&&!await p.isVisible('.dy')&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'phone: list of days');ok(!/undefined/.test(await p.innerText('body')),'phone: page has a title');await p.screenshot({path:'ph.png'});
await p.click('.dy-d.now');await p.waitForTimeout(250);await p.click(`[data-dyadd="${JET}"]`);await p.waitForTimeout(1200);ok(await p.locator('.dy-d.now .dy-p.me').count()===2,'phone: signed up from the list');await p.screenshot({path:'ph2.png'});await p.click('#modal [data-close]');
await p.click('#dyMine');await p.waitForTimeout(200);ok(await p.locator('.dy-d').count()<=2&&await p.locator('.dy-d').count()>=1,'only mine');
await db.query("insert into shift_notes(shift,body,created_by) values ('B','ฝากดูอุณหภูมิ',$1)",[other]).catch(e=>console.log(e.message));await p.reload();await p.waitForTimeout(1200);await p.evaluate(()=>document.querySelector('.tnav [data-nav=shift]')?.click());await p.waitForTimeout(300);ok(/ฝากดูอุณหภูมิ/.test(await p.textContent('#main'))&&await p.locator('.grp-tabs .tn').textContent()==='1','unread notes: menu opens the handover tab');await p.screenshot({path:'tabph.png'});
ok(!errs.length,'no page errors '+errs.join(' | '));await b.close();await db.end();process.exit(0)})().catch(e=>{console.log('FAIL crashed',e.message);process.exit(1)});
