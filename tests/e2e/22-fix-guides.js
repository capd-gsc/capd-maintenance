// 22-fix-guides.js — คู่มือแก้เอง: ร่าง/เผยแพร่ · ใช้กับเครื่องไหน · หน้า QR · หาย/ไม่หาย · สิทธิ์ — run through tests/run-all.js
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
const fd=(await one("select email from app_users where role='foreman_day' and active limit 1")).email,OP='op1@scg.com';
await db.query("insert into app_users(email,full_name,role) values ($1,'Op','operator')",[OP]);
const g=(o={})=>({title:'เปิดไม่ติด',kind:'fix',machines:['T-01'],steps:[{t:'เช็กปลั๊ก'},{t:'กดรีเซ็ต',img:'guides/a/s1.jpg'}],status:'published',...o});
const ins=(o,e)=>Q('insert','fix_guides',g(o),[],e);const by=t=>one('select * from fix_guides where title=$1',[t]);

// --- กฎในฐานข้อมูล ---
let r=await ins({title:'ร่างสมาชิก',ok_count:99,created_by:'x@scg.com'},mem);let c=await by('ร่างสมาชิก');
ok(!r.error&&c.status==='draft'&&c.created_by===mem&&c.ok_count===0,'member can only save a draft; author and counters set by the database');
r=await ins({},OP);ok(!!r.error,'operator cannot write guides');r=await ins({},'outsider@scg.com');ok(!!r.error,'unknown user cannot write guides');
r=await ins({steps:[]},fd);ok(!!r.error,'guide without steps refused');r=await ins({steps:[{t:'x',img:'machines/T-01/p.jpg'}]},fd);ok(!!r.error,'only guide photos may be linked');
r=await ins({},fd);ok(!r.error&&(await by('เปิดไม่ติด')).status==='published','Foreman Day publishes');
await ins({title:'ห้องเครื่อง M',machines:['M-01'],steps:[{t:'เช็ก'}]},fd);await ins({title:'ไฟไหม้',kind:'stop',machines:[],warn:'ห้ามใช้น้ำ',steps:[{t:'กด Emergency Stop'}]},admin);
await Q('update','fix_guides',{title:'แก้โดยสมาชิก'},[['title','เปิดไม่ติด']],mem);ok(!!(await by('เปิดไม่ติด')),'member cannot change a published guide');
await Q('delete','fix_guides',null,[['title','ร่างสมาชิก']],other);ok(!!(await by('ร่างสมาชิก')),'member cannot delete someone else’s draft');
r=await Q('select','fix_guides',null,[],OP);ok(r.data.length===3&&r.data.every(x=>x.status==='published'),'operator reads published guides only');

// --- QR ไม่ต้อง Login ---
const key=async m=>(await one('select key from machine_check_keys where machine_no=$1',[m])).key;const kt=await key('T-01'),km=await key('M-01');
r=await rpc('qr_check_form',{p_key:kt},'');ok(r.data.guides.map(x=>x.title).sort().join()===['เปิดไม่ติด','ไฟไหม้'].sort().join()&&!JSON.stringify(r.data.guides).includes('@'),'QR form returns this machine’s guides, no emails');
const gid=(await by('เปิดไม่ติด')).id;
r=await rpc('guide_vote',{p_id:gid,p_ok:true,p_key:null},'');ok(!!r.error,'vote without login or QR refused');
r=await rpc('guide_vote',{p_id:gid,p_ok:true,p_key:km},'');ok(!!r.error,'QR of another machine cannot vote');
r=await rpc('guides_for',{p_machine:'T-01'},'');ok(!!r.error,'guide list by machine is not callable from outside');
await db.query("grant select on storage.objects to anon, authenticated");
await db.query("insert into storage.objects(bucket_id,name) values ('request-photos','guides/a/s1.jpg'),('request-photos','guides/b/other.jpg'),('request-photos','machines/T-01/p.jpg')");
const seen=async k=>{await db.query('begin');await db.query("select set_config('request.headers',$1,true)",[JSON.stringify(k?{'x-capd-qr':k}:{})]);await db.query('set local role anon');const x=(await row("select name from storage.objects")).map(x=>x.name).join();await db.query('rollback');return x};
ok(await seen(kt)==='guides/a/s1.jpg','QR opens only the photos in this machine’s guides');ok(await seen(km)===''&&await seen(null)==='','other QR codes and no QR see no photos');
await db.query("update machines set checklist_template='general' where machine_no='T-01'");
const pq=await page({width:390,height:844});await pq.goto(env.url+'?m=T-01&c='+kt);await pq.waitForTimeout(1000);
ok(await pq.locator('.gd-b').count()===2,'QR page lists symptoms');await pq.locator('.gd-b',{hasText:'เปิดไม่ติด'}).click();await pq.waitForTimeout(300);await pq.screenshot({path:'guide-qr.png'});
await pq.click('[data-gr=no]');await pq.waitForTimeout(500);ok((await pq.textContent('#gdMsg')).includes('แจ้งหัวหน้างาน')&&(await by('เปิดไม่ติด')).no_count===1,'QR: not solved is counted and tells the user what to do');

// --- หน้าเว็บ ---
const po=await page({width:390,height:844});await login(po,OP);await po.goto(env.url+'?m=T-01');await po.waitForTimeout(1200);
await po.locator('.gd-b',{hasText:'ไฟไหม้'}).click();await po.waitForTimeout(300);ok((await po.textContent('#modal')).includes('ห้ามแก้เอง')&&(await po.textContent('#modal')).includes('ห้ามใช้น้ำ')&&await po.locator('[data-gr=ok]').count()===0,'do-not-fix guide: warning and report button only');
await po.click('[data-gr=report]');await po.waitForTimeout(500);ok(await po.inputValue('#nSym')==='ไฟไหม้'&&await po.inputValue('#nMachine')==='T-01','report opens prefilled for an operator');
const p=await page();await login(p,mem);await p.goto(env.url+'?m=T-01');await p.waitForTimeout(1200);
await p.locator('.gd-b',{hasText:'เปิดไม่ติด'}).click();await p.click('[data-gr=no]');await p.waitForTimeout(700);
ok((await p.inputValue('#nFirst')).includes('1. เช็กปลั๊ก')&&await p.locator('#nModeReq').isChecked(),'not solved: request lists what was tried');
ok(await p.locator('#nGuides .gd-b').count()===2,'report form suggests guides for the chosen machine');
await p.selectOption('#nMachine','M-01');await p.waitForTimeout(200);ok((await p.textContent('#nGuides')).includes('ห้องเครื่อง M')&&!(await p.textContent('#nGuides')).includes('เปิดไม่ติด'),'suggestions follow the machine');
await p.selectOption('#nMachine','T-01');await p.locator('#nGuides .gd-b',{hasText:'เปิดไม่ติด'}).click();await p.click('[data-gr=ok]');await p.waitForTimeout(700);
ok(await p.locator('#nModeSelf').isChecked()&&(await p.inputValue('#sfFix')).includes('กดรีเซ็ต')&&await p.inputValue('#nFirst')==='','solved: self-fix form prefilled');
await p.fill('#sfFix','เสียบปลั๊กใหม่');await p.locator('input[name=nUrg]').first().check({force:true});await p.click('#bSubmit');await p.waitForTimeout(1500);
const job=await one("select * from requests where job_type='self_fix' order by created_at desc limit 1");ok(job?.status==='closed'&&job.symptom==='เปิดไม่ติด','self-fix saved as history');
c=await by('เปิดไม่ติด');ok(c.ok_count===1&&c.no_count===2,'solved / not solved counted');

// --- ทำคู่มือจากประวัติ → เผยแพร่ ---
await p.evaluate(()=>document.querySelector('.tnav [data-nav="guides"]').click());await p.waitForTimeout(400);await p.click('#main [data-guidejob]');await p.waitForTimeout(300);
ok(await p.inputValue('#gdT')==='เปิดไม่ติด'&&await p.locator('.gd-ms input:checked').count()===1&&await p.locator('[data-gdsave=published]').count()===0,'guide from a past self-fix is prefilled; member can only send a draft');
await p.fill('#gdT','จากประวัติ');await p.click('#gdPlus');await p.locator('.gd-e textarea').nth(1).fill('ข้อสอง');await p.locator('.gd-e').nth(1).locator('[data-gdup]').click();
await p.locator('.gd-e input[type=file]').first().setInputFiles({name:'a.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64')});
await p.screenshot({path:'guide-form.png'});await p.click('[data-gdsave=draft]');await p.waitForTimeout(1200);
c=await by('จากประวัติ');ok(c?.status==='draft'&&c.source_request===job.id&&c.steps[0].t==='ข้อสอง'&&/^guides\//.test(c.steps[0].img)&&!c.steps[1].img,'draft saved with order, photo and source job');
const pf=await page();await login(pf,fd);await pf.evaluate(()=>document.querySelector('.tnav [data-nav="guides"]').click());await pf.waitForTimeout(400);
ok((await pf.textContent('.tnav [data-nav="guides"]')).includes('2'),'Foreman Day sees 2 drafts waiting');await pf.screenshot({path:'guide-page.png',fullPage:true});
await pf.locator('.gd-r',{hasText:'จากประวัติ'}).locator('[data-gdedit]').click();await pf.waitForTimeout(300);await pf.click('[data-gdsave=published]');await pf.waitForTimeout(1200);
c=await by('จากประวัติ');ok(c.status==='published'&&/^guides\//.test(c.steps[0].img)&&c.created_by===mem,'published with photo and original author kept');
await pf.fill('#gdQ','ไฟไหม้');await pf.waitForTimeout(500);ok(await pf.locator('.gd-r [data-gdedit]').count()===1,'search guides');
// --- เปลี่ยนเลขเครื่อง: คู่มือตามไปด้วย ---
r=await rpc('rename_machine',{p_old:'T-01',p_new:'T-001'},admin);c=await by('เปิดไม่ติด');ok(!r.error&&c.machines.join()==='T-001'&&c.ok_count===1,'guide follows a renamed machine');
ok(!errs.length,'no page errors '+errs.join(' | '));
await b.close();await db.end();process.exit(0)})().catch(e=>{console.log('FAIL crashed '+e.message);process.exit(1)});
