// 16-qr-check.js — ตรวจก่อนใช้งานผ่าน QR โดยไม่ต้อง Login (ผู้ช่วยที่ไม่มีบัญชี) — run through tests/run-all.js
const {chromium}=require('playwright');const fs=require('fs');const {Client}=require('pg');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(require('../lib/env.js').pg);await db.connect();
const row=async(s,a)=>(await db.query(s,a)).rows;const one=async(s,a)=>(await row(s,a))[0];
const b=await chromium.launch();const errs=[];
const page=async(vp)=>{const p=await b.newPage({viewport:vp||{width:1280,height:900},timezoneId:'Asia/Bangkok'});require('../lib/reveal.js')(p);p.on('pageerror',e=>errs.push(e.message));
  await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));if(res.error)console.log('   [db refused]',res.error.message);r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
  await p.route('**/supabase.js',r=>r.fulfill({body:fs.readFileSync(require('../lib/env.js').client,'utf8'),contentType:'application/javascript'}));
  await p.route('**/xlsx.full.min.js',r=>r.fulfill({body:'',contentType:'application/javascript'}));
  await p.route('**/qrcode.js',r=>r.fulfill({body:fs.readFileSync(require.resolve('qrcode-generator/qrcode.js'),'utf8'),contentType:'application/javascript'}));
  await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));return p};
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l);
const H=e=>e?{'x-capd-user':e}:{};const U=n=>`user${String(n).padStart(2,'0')}@scg.com`;const admin=U(1),fs5=U(5);
const sel=(t,e)=>q({op:'select',t,payload:null,f:[],order:[],email:'',headers:H(e)});
const rpc=(t,args,e)=>q({op:'rpc',t,args,email:'',headers:H(e)});
const URL0=require('../lib/env.js').url;

// 1. ทุกเครื่องมีรหัส QR · เฉพาะผู้ดูแลระบบอ่านได้
await db.query("update machines set checklist_template='testing' where machine_no='T-01'");
await db.query("update machines set checklist_template='general' where machine_no='M-01'");
ok((await one('select count(*)::int n from machine_check_keys')).n===(await one('select count(*)::int n from machines')).n,'every machine has a QR key');
const KEY=(await one("select key from machine_check_keys where machine_no='T-01'")).key;ok(/^[0-9a-f]{32}$/.test(KEY),'key is 32 random hex characters');
let r=await sel('machine_check_keys','');ok(!!r.error||r.data.length===0,'no login: cannot read keys');
r=await sel('machine_check_keys',fs5);ok(!r.error&&r.data.length===0,'Foreman Shift cannot read keys');
r=await sel('machine_check_keys',admin);ok(!r.error&&r.data.length===3,'admin reads keys to print QR');
await db.query("insert into machines(machine_no,machine_name,machine_type,maintenance_type) values ('N-01','New','เครื่องจักร','No Plan')");
ok(!!(await one("select key from machine_check_keys where machine_no='N-01'")),'new machine gets a key automatically');

// 2. ไม่ Login ทำได้แค่ผ่าน QR
r=await q({op:'insert',t:'checklist_runs',payload:{machine_no:'T-01',results:[{t:'x',k:'ok',ok:true}],checker_name:'x'},f:[],order:[],email:'',headers:{}});
ok(!!r.error,'no login: direct insert of a check is refused');
r=await rpc('qr_check_form',{p_key:'0'.repeat(32)},'');ok(!r.error&&!!r.data.error,'wrong key: form not shown');
r=await rpc('qr_check_submit',{p_key:'0'.repeat(32),p_name:'x y',p_answers:[],p_note:null},'');ok(!!r.error,'wrong key: cannot save');
r=await rpc('qr_check_reset',{p_machine:'T-01'},'');ok(!!r.error,'no login: cannot issue a new key');
r=await rpc('qr_check_reset',{p_machine:'T-01'},fs5);ok(!!r.error,'Foreman Shift cannot issue a new key');
r=await rpc('qr_check_form',{p_key:KEY},'');ok(!r.error&&r.data.machine_no==='T-01'&&r.data.template.items.length===7&&!r.data.done,'right key: form with 7 items');
ok(!JSON.stringify(r.data).includes('@'),'form does not reveal emails');
const KM=(await one("select key from machine_check_keys where machine_no='M-01'")).key;
r=await rpc('qr_check_submit',{p_key:KM,p_name:'ผู้ช่วย',p_answers:[{ok:true},{ok:true}],p_note:null},'');ok(!!r.error&&/ไม่ครบ/.test(r.error.message),'missing items refused');
r=await rpc('qr_check_submit',{p_key:KM,p_name:' ',p_answers:Array(5).fill({ok:true}),p_note:null},'');ok(!!r.error&&/ชื่อ/.test(r.error.message),'name required');

// 3. หน้าตรวจบนมือถือ (ไม่มีบัญชี)
const p=await page({width:390,height:844});
await p.goto(URL0+'?m=T-01&c='+KEY);await p.waitForTimeout(900);
ok(await p.locator('.qc').count()===1&&(await p.textContent('.qc-m')).includes('T-01'),'scan without login opens the check page');
ok(await p.locator('.ck-it').count()===7,'all 7 items shown');
await p.click('#ckAllOk');await p.fill('#ckv1','3');await p.waitForTimeout(100);
ok(await p.locator('#ckGo').isDisabled()&&(await p.textContent('#ckLeft')).includes('ชื่อ'),'cannot save without a name');
ok(!(await p.locator('#ckn1').isHidden())&&(await p.textContent('#cka1')).includes('NG'),'value outside range shows NG and asks for a note');
await p.fill('#ckn1','ค่า Zero ไม่กลับศูนย์');await p.fill('#qcName','สมชาย ผู้ช่วย');await p.waitForTimeout(100);
ok(!(await p.locator('#ckGo').isDisabled()),'name filled: save enabled');
ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'fits phone width');
await p.screenshot({path:'qr-check-phone.png',fullPage:true});
await p.click('#ckGo');await p.waitForTimeout(800);
ok((await p.textContent('.qc-done')).includes('NG 1')&&(await p.textContent('.qc-done')).includes('สมชาย ผู้ช่วย'),'saved: shows NG 1 and the checker');
ok(await p.locator('.qc-warn').count()===1,'NG: tells the helper to inform the supervisor');
await p.screenshot({path:'qr-check-done.png',fullPage:true});
let c=await one("select * from checklist_runs where machine_no='T-01'");
ok(c.actor==='qr'&&c.checker_name==='สมชาย ผู้ช่วย'&&c.ng_count===1,'database: actor qr, checker name, NG 1');
ok(c.results[1].ok===false&&Number(c.results[1].v)===3&&c.results[1].note==='ค่า Zero ไม่กลับศูนย์','database: value judged against the form limits');
r=await rpc('qr_check_submit',{p_key:KEY,p_name:'คนอื่น',p_answers:Array(7).fill({ok:true,v:0}),p_note:null},'');ok(!!r.error&&/ตรวจแล้ววันนี้/.test(r.error.message),'only once a day per machine');
await p.reload();await p.waitForTimeout(800);ok((await p.textContent('.qc-done')).includes('สมชาย ผู้ช่วย'),'scan again: shows already checked');
ok((await p.evaluate(()=>localStorage.getItem('capd-qc-name')))==='สมชาย ผู้ช่วย','phone remembers the name for next time');
// ตัวเลขที่ฝั่งหน้าเว็บบอกว่า OK แต่อยู่นอกเกณฑ์ → ฐานข้อมูลตัดสินเป็น NG
r=await rpc('qr_check_submit',{p_key:KM,p_name:'ผู้ช่วย 2',p_answers:[{ok:true},{ok:false,note:'สายไฟขาด'},{ok:true},{ok:true},{ok:true}],p_note:'x'},'');
ok(!r.error&&r.data.ng===1,'second machine saved by RPC (NG 1)');

// 4. ในระบบ: Foreman Shift เห็นผลและชื่อผู้ตรวจ · NG รอแจ้งซ่อม
const s=await page();await s.goto(URL0);await s.waitForTimeout(400);
await s.fill('#trEmail',fs5);await s.click('#fTrial button');await s.waitForTimeout(1000);
ok(await s.locator('.sc[data-nav="checks"].sc-bad').count()===1&&(await s.textContent('.sc.sc-bad')).includes('2'),'home: NG waiting for a repair request (2)');
await s.evaluate(()=>document.querySelector('.sc.sc-bad').click());await s.waitForTimeout(400);
const tx=await s.textContent('#main');ok(tx.includes('สมชาย ผู้ช่วย (ผู้ช่วย · QR)'),'checks page shows the helper name');
ok(await s.locator('.pill.s-wait',{hasText:'ยังไม่แจ้งซ่อม'}).count()===2,'NG marked as not yet reported');
await s.locator('[data-ckview]').first().click();await s.waitForTimeout(300);
ok((await s.textContent('#modal')).includes('(ผู้ช่วย · QR)')&&await s.locator('#ckReport').count()===1,'result view: helper name + report-from-NG button');
await s.click('#ckReport');await s.waitForTimeout(400);await s.check('#nUrg1');await s.click('#bSubmit');await s.waitForTimeout(900);
await s.evaluate(()=>document.querySelector('.tnav [data-nav="home"]')?.click());await s.waitForTimeout(400);
ok((await s.textContent('.sc.sc-bad')).includes('1'),'after reporting one machine: 1 left');

// 5. คนที่ Login อยู่แล้วสแกน QR เดียวกัน → หน้าเครื่องตามปกติ
await s.goto(URL0+'?m=T-01&c='+KEY);await s.waitForTimeout(1000);
ok(await s.locator('.qc').count()===0&&(await s.textContent('#main')).includes('T-01'),'logged-in staff: same QR opens the machine page');

// 6. ผู้ดูแลระบบพิมพ์ QR (มีรหัสตรวจ) และออก QR ใหม่
await s.click('#logout');await s.waitForTimeout(800);await s.fill('#trEmail',admin);await s.click('#fTrial button');await s.waitForTimeout(1000);
await s.goto(URL0+'?m=T-01');await s.waitForTimeout(1000);
await s.evaluate(()=>document.querySelector('[data-qr="T-01"]').click());await s.waitForTimeout(500);
ok((await s.textContent('.qr-label')).includes('ตรวจก่อนใช้งาน')&&await s.locator('.qr-img svg').count()===1,'QR sticker says it is for the pre-use check');
{const size=async()=>{const t=(await s.pdf({preferCSSPageSize:true})).toString('latin1'),m=t.match(/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/);return [(t.match(/\/Type\s*\/Page\b/g)||[]).length,...m.slice(1).map(x=>Math.round(x/72*25.4))].join()};
await s.click('[data-paper=a4]');ok(/,210,297$/.test(await size()),'QR sticker prints on A4');await s.click('[data-paper=roll]');ok(await size()==='1,70,40','QR sticker prints on the 7 x 4 cm roll, one page per label');}
ok((await s.textContent(`[data-qr="T-01"]`)).includes("ออก QR ใหม่")&&await s.locator("[data-qrreset]").count()===0,"one menu item: print QR / new QR");
await s.evaluate(()=>document.querySelector('#qrReset').click());await s.waitForTimeout(200);
ok((await one("select key from machine_check_keys where machine_no='T-01'")).key===KEY,'first click only asks to confirm');
await s.evaluate(()=>document.querySelector('#qrReset').click());await s.waitForTimeout(700);
ok(await s.locator(".qr-label").count()===1,"after new QR: print window shows the new sticker");
const K2=(await one("select key from machine_check_keys where machine_no='T-01'")).key;ok(K2!==KEY,'confirmed: new key issued');
r=await rpc('qr_check_form',{p_key:KEY},'');ok(!!r.data.error,'old QR no longer works');
r=await rpc('qr_check_form',{p_key:K2},'');ok(!r.data.error&&r.data.done&&r.data.done.by==='สมชาย ผู้ช่วย','new QR works');
console.log('errors',errs);await b.close();await db.end();process.exit(0);})();
