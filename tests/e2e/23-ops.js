// 23-ops.js — สถานะเครื่อง · จอง · ส่งต่อกะ · ประเมินผู้ซ่อม · สัญญา · งบ · เสียซ้ำ — run through tests/run-all.js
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
const fd=(await one("select email from app_users where role='foreman_day' and active and fd_type is distinct from 'เครื่องจักร' limit 1")).email,OP='op1@scg.com';
await db.query("insert into app_users(email,full_name,role) values ($1,'Op','operator')",[OP]);
const key=async m=>(await one('select key from machine_check_keys where machine_no=$1',[m])).key;const kt=await key('T-01');
const raw=async(s,a)=>{await db.query('begin');await db.query("set local session_replication_role=replica");await db.query(s,a);await db.query('commit')};
const st=async()=>(await rpc('machine_states',{},OP)).data['T-01'];
const job=(id,o={})=>raw(`insert into requests(id,machine_no,reporter,symptom,urgency,status,job_type,repair_unit,vendor,machine_down,down_since,created_at,end_at,cost_thb,quotation_amount,downtime_min,vendor_date,hold_reason,pmcal_kind) values ($1,$2,$3,$4,'Medium',$5,$6,$7,$8,$9,now(),now()-$10::interval,$11::timestamptz,$12,$13,$14,$15,$16,$17)`,
  [id,o.m||'T-01',o.by||mem,o.s||'เสีย',o.st||'closed',o.jt||'normal',o.u||null,o.v||null,!!o.down,o.ago||'1 day',o.end||null,o.cost||null,o.q||null,o.dt||null,o.vd||null,o.hold||null,o.k||null]);
const H1=36e5,iso=ms=>new Date(Date.now()+ms).toISOString();
await raw("update machines set status='Active',cal_last_date=null,pm_last_date=null where machine_no='T-01'");await raw("delete from checklist_runs where machine_no='T-01'");await raw("delete from requests where machine_no='T-01'");

// --- สถานะเครื่อง ---
let r;ok((await st()).k==='ok','state: ready');
r=await rpc('machine_states',{},'');ok(!!r.error,'machine states need a user');r=await rpc('machine_state',{p_machine:'T-01'},'');ok(!!r.error,'single state is internal');
await raw("update machines set cal_last_date=current_date-400,cal_interval_month=12 where machine_no='T-01'");ok((await st()).k==='cal','state: CAL overdue');await raw("update machines set cal_last_date=null where machine_no='T-01'");
await job('T-J1',{st:'ext_repair'});let x=await st();ok(x.k==='issue'&&x.n===1&&!!x.due,'state: usable with an open job and due date');
await raw("update requests set machine_down=true,vendor_date=current_date+2,hold_reason='รออะไหล่' where id='T-J1'");x=await st();ok(x.k==='down'&&!!x.vendor_date&&x.hold==='รออะไหล่'&&!x.due,'state: stopped, with vendor date and hold reason');
r=await rpc('qr_check_form',{p_key:kt},'');ok(r.data.state.k==='down'&&!JSON.stringify(r.data.state).includes('@'),'QR form carries the state, no emails');
const pq=await page({width:390,height:844});await pq.goto(env.url+'?m=T-01&c='+kt);await pq.waitForTimeout(1000);ok((await pq.textContent('.stb.bad')).includes('ช่างนัดเข้า'),'QR page shows a big stop banner');await pq.screenshot({path:'ops-qr.png'});
await raw("delete from requests where id='T-J1'");

// --- จองเครื่อง ---
const bk=(s,e,who,m='T-01')=>Q('insert','bookings',{machine_no:m,start_at:iso(s*H1),end_at:iso(e*H1),purpose:'ทดสอบ',booked_by:'x@scg.com'},[],who);
r=await bk(1,3,OP);ok(!r.error&&(await one('select booked_by b from bookings')).b===OP,'operator books; name set by the database');
r=await bk(2,4,mem);ok(!!r.error&&r.error.message.includes('จองแล้ว'),'overlap refused');r=await bk(3,4,mem);ok(!r.error,'back-to-back allowed');
r=await bk(5,4,mem);ok(!!r.error,'end before start refused');r=await bk(-5,-4,mem);ok(!!r.error,'past refused');r=await bk(20,300,mem);ok(!!r.error,'over 7 days refused');r=await bk(6,7,'');ok(!!r.error,'no booking without login');
const two=await Promise.all([bk(30,32,mem),bk(31,33,other)]);ok(two.filter(z=>!z.error).length===1,'two people at once: one wins');
await Q('delete','bookings',null,[['booked_by',OP]],mem);ok((await one('select count(*)::int n from bookings where booked_by=$1',[OP])).n===1,'cannot cancel someone else’s booking');
await Q('delete','bookings',null,[['booked_by',OP]],fd);ok((await one('select count(*)::int n from bookings where booked_by=$1',[OP])).n===0,'Foreman Day can cancel');
await db.query('begin');await db.query("set local session_replication_role=replica");await db.query("insert into cal_results(machine_no,cal_date,verdict,points,actor) values ('M-01',current_date,'fail','[]',$1)",[mem]).catch(e=>console.log(e.message));await db.query('commit');
r=await bk(1,2,mem,'M-01');ok(!!r.error&&r.error.message.includes('สอบเทียบไม่ผ่าน'),'banned machine cannot be booked');

// --- ส่งต่อกะ ---
r=await Q('insert','shift_notes',{shift:'กะเช้า',machine_no:'T-01',body:'ทดสอบเหลือ 3 ชิ้น',follow:true,acks:[{e:'z'}],done_by:'z'},[],OP);let n1=await one('select * from shift_notes');
ok(!r.error&&n1.created_by===OP&&n1.acks.length===0&&!n1.done_by,'shift note saved; ack and done cannot be faked');
await rpc('shift_mark',{p_id:n1.id,p_done:false},mem);await rpc('shift_mark',{p_id:n1.id,p_done:false},mem);n1=await one('select * from shift_notes');ok(n1.acks.length===1&&!n1.done_at,'acknowledged once');
r=await rpc('shift_mark',{p_id:n1.id,p_done:true},'');ok(!!r.error,'outsider cannot mark');r=await Q('update','shift_notes',{body:'x'},[['id',n1.id]],OP);ok((await one('select body from shift_notes')).body!=='x','notes cannot be rewritten');

// --- ประเมิน · สัญญา · งบ ---
await job('T-A',{u:'RMT',ago:'70 days',end:iso(-68*24*H1),cost:1000,dt:120,s:'มอเตอร์ร้อน'});await job('T-B',{u:'RMT',ago:'60 days',end:iso(-20*24*H1),cost:2000,s:'มอเตอร์ร้อน'});await job('T-C',{v:'V Co',ago:'10 days',end:iso(-9*24*H1),cost:500});await job('T-D',{st:'quotation',jt:'special',q:700});
const rv=(id,e,o={})=>Q('insert','vendor_reviews',{request_id:id,target:'ปลอม',quality:4,speed:3,service:5,...o},[],e);
r=await rv('T-B',mem);ok(!r.error&&(await one("select target t from vendor_reviews")).t==='RMT','reporter reviews; target comes from the job');
r=await rv('T-D',mem);ok(!!r.error,'open job cannot be reviewed');r=await rv('T-A',other);ok(!!r.error,'uninvolved member cannot review');r=await rv('T-A',mem,{quality:6});ok(!!r.error,'score above 5 refused');
r=await Q('select','vendor_reviews',null,[],OP);ok(!r.data?.length,'operator does not see reviews');
const ct={kind:'ประกัน',vendor:'V Co',machines:['T-01'],end_date:iso(30*24*H1).slice(0,10)};r=await Q('insert','contracts',ct,[],mem);ok(!!r.error,'member cannot add a warranty');r=await Q('insert','contracts',ct,[],fd);ok(!r.error,'Foreman Day adds a warranty');
r=await Q('insert','budgets',{id:'2026-PM',year:2026,kind:'PM',amount:1},[],mem);ok(!!r.error,'member cannot set a budget');

// --- หน้าเว็บ ---
const go=async(p,v)=>{await p.evaluate(v=>document.querySelector(`.tnav [data-nav="${v}"]`).click(),v);await p.waitForTimeout(500)};
const pf=await page();await login(pf,fd);
await go(pf,'budget');await pf.click('#bgSet');await pf.fill('#bg-REPAIR','3000');await pf.click('#bgGo');await pf.waitForTimeout(1200);const spent=(await one("select coalesce(sum(cost_thb),0)::int n from requests where status='closed' and job_type not in ('pmcal','purchase') and extract(year from coalesce(end_at,updated_at) at time zone 'Asia/Bangkok')=extract(year from now() at time zone 'Asia/Bangkok')")).n;
const bt=await pf.locator('.bg',{hasText:'งานซ่อม'}).textContent();ok(bt.includes(spent.toLocaleString()+' บาท')&&bt.includes('รอจ่าย 700')&&bt.includes('งบ 3,000'),'budget: spent and committed');await pf.screenshot({path:'ops-budget.png',fullPage:true});
await pf.click('#bgSet');await pf.fill('#bg-REPAIR','9000');await pf.click('#bgGo');await pf.waitForTimeout(1200);ok(Number((await one('select amount from budgets')).amount)===9000,'budget can be changed');
await go(pf,'contracts');ok((await pf.textContent('#main')).includes('V Co')&&(await pf.textContent('#main')).includes('อีก'),'contract page with days left');
await pf.click('[data-ctedit=""]');await pf.fill('#ct-vendor','S Co');await pf.fill('#ct-end_date','2099-01-01');await pf.locator('.gd-ms input').first().check();await pf.click('#ctGo');await pf.waitForTimeout(1200);ok(!!(await one("select 1 from contracts where vendor='S Co'")),'contract added from the page');
await go(pf,'repeat');ok((await pf.textContent('#main')).includes('T-01')&&(await pf.textContent('#main')).includes('4 ครั้ง'),'repeat failures listed');await pf.screenshot({path:'ops-repeat.png',fullPage:true});
await go(pf,'vscore');const vt=await pf.locator('tr',{hasText:'RMT'}).textContent();ok(vt.includes('4.0 / 5')&&vt.includes('2 / 2'),'vendor score and came-back count '+vt);
await pf.locator('[data-review="T-C"]').click();for(const k of['quality','speed','service'])await pf.locator(`input[name=rv-${k}][value="5"]`).check({force:true});await pf.screenshot({path:'ops-review.png'});await pf.click('#rvGo');await pf.waitForTimeout(1200);ok(!!(await one("select 1 from vendor_reviews where request_id='T-C' and target='V Co'")),'review from the page');await pf.screenshot({path:'ops-vscore.png',fullPage:true});
const p=await page({width:390,height:844});await login(p,mem);await p.goto(env.url+'?m=T-01');await p.waitForTimeout(1200);
ok((await p.textContent('.stb')).includes('มีงานซ่อมค้าง')&&(await p.textContent('.ct')).includes('ยังอยู่ในประกัน')&&(await p.textContent('#main')).includes('เสียซ้ำ 4 ครั้ง'),'machine page: state, warranty, repeat warning');await p.screenshot({path:'ops-machine.png',fullPage:true});
await p.evaluate(()=>document.querySelector('[data-newfor]').click());await p.waitForTimeout(500);ok((await p.textContent('#nHints')).includes('ยังอยู่ในประกัน'),'repair form warns about the warranty');
const po=await page({width:390,height:844});await login(po,OP);await po.goto(env.url+'?m=T-01');await po.waitForTimeout(1200);ok(await po.locator('.stb').count()===1&&!(await po.textContent('#main')).includes('เสียซ้ำ'),'operator sees the state');
await po.click('[data-bknew]');await po.fill('#bkS',await po.evaluate(()=>{const d=new Date(Date.now()+50*36e5);return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,16)}));await po.fill('#bkE',await po.evaluate(()=>{const d=new Date(Date.now()+52*36e5);return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,16)}));await po.fill('#bkP','งาน A');await po.click('#bkGo');await po.waitForTimeout(1200);
ok(!!(await one("select 1 from bookings where purpose='งาน A'")),'operator books from the page');
await go(po,'shift');ok((await po.textContent('#main')).includes('ทดสอบเหลือ 3 ชิ้น'),'operator opens shift handover');await po.click('#snNew');await po.fill('#snB','ฝากปิดแอร์');ok((await po.locator('#snS option').allTextContents()).join()==='เลือกกะ,กะ A,กะ B,กะ C,กะ D','shifts are A B C D');await po.selectOption('#snS','B');await po.click('#snGo');await po.waitForTimeout(1200);await po.locator('[data-sndone]').click();await po.waitForTimeout(1200);ok(!!(await one("select 1 from shift_notes where body='ฝากปิดแอร์' and shift='B'"))&&(await one("select done_by d from shift_notes where follow")).d===OP,'note added and follow-up closed');await po.screenshot({path:'ops-shift.png',fullPage:true});
await go(po,'booking');ok(await po.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'booking page fits a phone');
const pm=await page();await login(pm,mem);ok((await pm.textContent('#main')).includes('กะก่อนฝากไว้'),'member home shows new handover');await go(pm,'booking');await pm.screenshot({path:'ops-booking.png',fullPage:true});
r=await rpc('rename_machine',{p_old:'T-01',p_new:'T-001'},admin);ok(!r.error&&(await one("select machines m from contracts where vendor='V Co'")).m.join()==='T-001'&&(await one('select count(*)::int n from bookings where machine_no=$1',['T-001'])).n>0,'warranty and bookings follow a renamed machine');
ok(!errs.length,'no page errors '+errs.join(' | '));
await b.close();await db.end();process.exit(0)})().catch(e=>{console.log('FAIL crashed '+e.message);process.exit(1)});
