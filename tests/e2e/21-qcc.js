// 21-qcc.js — หน้า QCC · QC 7 Tools: กราฟจากข้อมูลจริง · PNG · Excel — run through tests/run-all.js
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');const XLSX=require('xlsx');const {Client}=require('pg');
(async()=>{const q=await require('../lib/bridge.js')();const db=new Client(require('../lib/env.js').pg);await db.connect();
const row=async(s,a)=>(await db.query(s,a)).rows;const one=async(s,a)=>(await row(s,a))[0];
const b=await chromium.launch();const errs=[];
const page=async(vp)=>{const p=await b.newPage({viewport:vp||{width:1280,height:900},timezoneId:'Asia/Bangkok',acceptDownloads:true});require('../lib/reveal.js')(p);p.on('pageerror',e=>errs.push(e.message));
  await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));if(res.error)console.log('   [db refused]',res.error.message);r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
  await p.route('**/supabase.js',r=>r.fulfill({body:fs.readFileSync(require('../lib/env.js').client,'utf8'),contentType:'application/javascript'}));
  await p.route('**/xlsx.full.min.js',r=>r.fulfill({body:fs.readFileSync(require.resolve('xlsx/dist/xlsx.full.min.js'),'utf8'),contentType:'application/javascript'}));
  await p.route('**/exceljs.min.js',r=>r.fulfill({body:fs.readFileSync(require.resolve('exceljs/dist/exceljs.min.js'),'utf8'),contentType:'application/javascript'}));
  await p.route('**/qrcode.js',r=>r.fulfill({body:fs.readFileSync(require.resolve('qrcode-generator/qrcode.js'),'utf8'),contentType:'application/javascript'}));
  await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));return p};
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l);
const U=n=>`user${String(n).padStart(2,'0')}@scg.com`;const admin=U(1),fs5=U(5);
const URL0=require('../lib/env.js').url;
const login=async(p,e)=>{await p.goto(URL0);await p.waitForTimeout(400);await p.fill('#trEmail',e);await p.click('#fTrial button');await p.waitForTimeout(1000);};
const nav=async(p,k)=>{await p.evaluate(k=>document.querySelector(`[data-nav="${k}"]`)?.click(),k);await p.waitForTimeout(700);};
const grab=async(p,sel)=>{const [d]=await Promise.all([p.waitForEvent('download'),p.locator(sel).first().click()]);const f=path.join(__dirname,'..','out',d.suggestedFilename());await d.saveAs(f);return f;};
const ms=(await row("select machine_no from machines where status<>'Inactive' order by machine_no limit 3")).map(r=>r.machine_no);
// ใบงานซ่อม 8 ใบ: อาการซ้ำ 3 แบบ · เวลาซ่อมต่างกัน
await db.query("set session_replication_role=replica");
const syms=['มอเตอร์ร้อน','มอเตอร์ร้อน','มอเตอร์ร้อน','น้ำมันรั่ว','น้ำมันรั่ว','เซนเซอร์เพี้ยน','มอเตอร์ร้อน','สายพานขาด'];
for(let i=0;i<syms.length;i++){await db.query(`insert into requests(id,machine_no,reporter,symptom,urgency,status,job_type,created_at,start_at,end_at,downtime_min,cost_thb,root_cause)
  values($1,$2,'x',$3,$4,'closed','normal',now()-($5||' days')::interval,now()-($5||' days')::interval+interval '2 hours',now()-($5||' days')::interval+(($6)||' hours')::interval,$7,$8,$9)`,
  ['QC-'+i,ms[i%3],syms[i],['High','Medium','Low'][i%3],String(5+i*6),String(3+i*1.5),60+i*30,500*i,i%2?'ลูกปืนสึก':'ขาดการหล่อลื่น']);}
// ผลตรวจประจำวัน 10 วัน มีค่าตัวเลข + NG
await db.query("insert into checklist_templates(id,name,items) values ('qct','ทดสอบ QCC',$1) on conflict (id) do update set items=excluded.items",[JSON.stringify([{t:'แรงดันลม',k:'num',u:'bar',min:5,max:7},{t:'ไม่มีเสียงผิดปกติ',k:'ok'}])]);
await db.query("update machines set checklist_template='qct' where machine_no = any($1)",[ms]);
for(let d=0;d<10;d++)for(let j=0;j<3;j++){const v=[6,6.2,5.9,6.1,6,8.5,6,5.8,6.1,6][d]-j*.1,ng=(d===5&&j===0)||(j===1&&d%3===0);
  await db.query("insert into checklist_runs(machine_no,run_date,template_id,template_name,results,ng_count,actor) values($1,(now() at time zone 'Asia/Bangkok')::date-$2::int,'qct','ทดสอบ QCC',$3,$4,'x')",
  [ms[j],d+1,JSON.stringify([{t:'แรงดันลม',k:'num',v,ok:v>=5&&v<=7},{t:'ไม่มีเสียงผิดปกติ',k:'ok',ok:!ng}]),(v<5||v>7?1:0)+(ng?1:0)]);}
await db.query("set session_replication_role=origin");

const p=await page();await login(p,admin);await nav(p,'qcc');await p.waitForTimeout(800);
const main=await p.textContent('#main');
ok(await p.locator('.qc-card').count()===7,'7 tool sections shown');
ok(/ใบงานซ่อม/.test(main)&&(await p.textContent('.tiles')).includes('8'),'KPI: 8 repair jobs in range');
ok(await p.locator('#qc1 .tally').count()>0,'check sheet: machine × month tallies');
ok((await p.textContent('#qc1')).includes('ไม่มีเสียงผิดปกติ'),'check sheet: NG items from daily checks');
const bars=await p.locator('#qcsPareto rect').count();ok(bars===4,'pareto: 4 distinct symptoms (got '+bars+')');
ok((await p.locator('#qcsPareto rect').first().locator('title').textContent()).startsWith('มอเตอร์ร้อน: 4'),'pareto: most frequent symptom first');
await p.click('[data-qcdim="root_cause"]');await p.waitForTimeout(200);ok(await p.locator('#qcsPareto rect').count()===2,'pareto by root cause');
await p.click('[data-qcmet="down"]');await p.waitForTimeout(200);ok((await p.textContent('#qc2')).includes('Downtime'),'pareto by downtime');
ok(await p.locator('#qcsHist rect').count()>=3,'histogram rendered');
ok(await p.locator('#qcsScatter circle').count()===3&&/r = -?\d/.test(await p.textContent('#qc5')),'scatter: 3 machines + correlation r');
ok(await p.locator('#qcsCtl circle').count()===10,'control chart: 10 daily values');
ok(/หลุดเกณฑ์ 1 จุด/.test(await p.textContent('#qc6')),'control chart flags the out-of-spec value (8.5 > USL 7)');
ok(await p.locator('#qcsTrend').count()===1&&(await p.textContent('#qc7')).includes('ความเร่งด่วน High'),'trend + stratification');
// ก้างปลา
await p.click('#qcFb');await p.waitForTimeout(200);await p.fill('#fbP','มอเตอร์ร้อนบ่อย');await p.fill('#fbC1','ลูกปืนสึก\nพัดลมตัน');await p.click('#fbSave');await p.waitForTimeout(300);
ok((await p.textContent('#qcsFish')).includes('มอเตอร์ร้อนบ่อย')&&(await p.textContent('#qcsFish')).includes('พัดลมตัน'),'fishbone shows problem and causes');
// ดาวน์โหลด
const png=await grab(p,'[data-qcpng="qcsPareto"]');ok(png.endsWith('.png')&&fs.statSync(png).size>3000,'pareto PNG downloaded: '+path.basename(png)+' '+(fs.existsSync(png)?fs.statSync(png).size:'missing'));
const xf=await grab(p,'#qcXls');const wb=XLSX.readFile(xf);ok(['สรุป','2 พาเรโต','3 ก้างปลา','6 แผนภูมิควบคุม','7 กราฟรายเดือน'].every(n=>wb.SheetNames.includes(n)),'Excel has a sheet per tool: '+wb.SheetNames.join(','));
// กรองเครื่อง
await p.selectOption('#qcMach',ms[0]);await p.waitForTimeout(400);ok((await p.textContent('.tiles')).includes('3'),'machine filter narrows KPI');
await p.screenshot({path:'qcc.png',fullPage:true});
const ph=await page({width:390,height:844});await login(ph,admin);await ph.evaluate(()=>document.querySelector('[data-nav="qcc"]').click());await ph.waitForTimeout(1200);
ok(await ph.locator('.qc-card').count()===7,'phone: page opens from the menu');await ph.screenshot({path:'qcc-phone.png'});
console.log('errors',errs);ok(errs.length===0,'no page errors');await b.close();await db.end();process.exit(0);})();
