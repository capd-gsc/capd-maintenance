// 19-admin-excel.js — ผู้ดูแลระบบ: แบบฟอร์ม Excel กรอกข้อมูลเครื่อง (นำเข้ากลับได้) · Export แบบฟอร์มตรวจ — run through tests/run-all.js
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
const nav=async(p,k)=>{await p.evaluate(k=>document.querySelector(`[data-nav="${k}"]`)?.click(),k);await p.waitForTimeout(500);};
const grab=async(p,sel)=>{const [d]=await Promise.all([p.waitForEvent('download'),p.locator(sel).first().click()]);const f=path.join(__dirname,'..','out',d.suggestedFilename());await d.saveAs(f);return f;};

// 1. ปุ่มแสดงเฉพาะผู้ดูแลระบบ
const u=await page();await login(u,fs5);await nav(u,'machine');
ok(await u.locator('#mTplX').count()===0,'Foreman Shift: no machine Excel form button');
await nav(u,'checks');await u.evaluate(()=>document.querySelector('[data-tabbtn="ck:forms"]')?.click());await u.waitForTimeout(200);
ok(await u.locator('[data-ckfx]').count()===0,'Foreman Shift: no checklist export button');

// 2. แบบฟอร์มกรอกข้อมูลเครื่อง
const p=await page();await login(p,admin);await nav(p,'machine');
const f1=await grab(p,'#mTplX');ok(/CAPD-Machine-Master-.*\.xlsx$/.test(f1),'machine form downloaded: '+path.basename(f1));
let wb=XLSX.readFile(f1,{cellDates:true});ok(['วิธีกรอก','Machine Master'].every(n=>wb.SheetNames.includes(n)),'sheets: วิธีกรอก + Machine Master');
let mm=XLSX.utils.sheet_to_json(wb.Sheets['Machine Master'],{defval:null});
ok(Object.keys(mm[0]).slice(0,11).join('|')==='Machine number|Machine Name|Model|Serial Number|Machine Type|Location|Status|Priority|Maintenance Type|Responsibility|Eng,Foreman','column headers match the importer');
ok(mm[0]['Machine number']==='ตัวอย่าง-01'&&mm.length===4&&mm.some(r=>r['Machine number']==='M-01'&&r['PM Interval']===12),'example row + the 3 machines already in the system');
// เติมเครื่องใหม่ 1 แถว แล้วนำเข้ากลับ (เก็บรูปแบบ / dropdown เดิมด้วย ExcelJS)
const ExcelJS=require('exceljs');const xb=new ExcelJS.Workbook();await xb.xlsx.readFile(f1);const ws=xb.getWorksheet('Machine Master');
ok(ws.dataValidations.model&&Object.keys(ws.dataValidations.model).length>=8,'dropdowns / checks on the columns');
const nr=ws.getRow(mm.length+2);['TD-200','เครื่องใหม่จากไฟล์','X1','S9','เครื่องทดสอบ','Testing Room 1','Active','High','CAL',U(21),null,null,null,null,null,null,null,null,new Date(Date.UTC(2026,2,15)),12].forEach((v,i)=>nr.getCell(i+1).value=v);
const f2=f1.replace('.xlsx','-filled.xlsx');await xb.xlsx.writeFile(f2);
await p.setInputFiles('#mImport',f2);await p.waitForTimeout(2000);
let m=await one("select machine_name,priority,cal_last_date::text c,cal_interval_month i,responsibility from machines where machine_no='TD-200'");
ok(!!m&&m.machine_name==='เครื่องใหม่จากไฟล์'&&m.priority==='High'&&m.c==='2026-03-15'&&m.i===12&&m.responsibility===U(21),'re-import: new machine added with priority, CAL date and interval');
ok(!(await one("select 1 x from machines where machine_no='ตัวอย่าง-01'")),'example row skipped');
m=await one("select pm_interval_month i, pm_last_date is not null d from machines where machine_no='M-01'");ok(m.i===12&&m.d,'existing machine data kept after re-import');

// 3. Export แบบฟอร์มตรวจ
await db.query("update checklist_templates set items=items||'[{\"t\":\"ไฟฟ้ารั่ว\",\"k\":\"ok\",\"f\":\"m\"}]'::jsonb where id='general'");
await db.query("update machines set checklist_template='general' where machine_no='M-01'");
await p.reload();await p.waitForTimeout(1200);await nav(p,'checks');await p.evaluate(()=>document.querySelector('[data-tabbtn="ck:forms"]')?.click());await p.waitForTimeout(200);
const n=(await one('select count(*)::int n from checklist_templates')).n;
const f3=await grab(p,'[data-ckfx=""]');wb=XLSX.readFile(f3);
ok(wb.SheetNames.length===n+2&&wb.SheetNames[0]==='สรุป'&&wb.SheetNames[1]==='หัวข้อทั้งหมด','export all: summary + all items + 1 sheet per form ('+n+')');
const it=XLSX.utils.sheet_to_json(wb.Sheets['หัวข้อทั้งหมด']);ok(it.some(r=>r['หัวข้อตรวจ']==='ไฟฟ้ารั่ว'&&r['ความถี่']==='เดือนละครั้ง')&&it.some(r=>r['ชนิด']==='ตัวเลข'&&r['ต่ำสุด']!=null),'items sheet: frequency and number limits');
const sm=XLSX.utils.sheet_to_json(wb.Sheets['สรุป']);ok(sm.some(r=>String(r['ใช้กับเครื่อง']).includes('M-01')),'summary lists the machines');
const g=wb.Sheets['ทั่วไป'];ok(!!g&&String(g['A1'].v).includes('ทั่วไป')&&g['D3'].v===1&&g['AH3'].v===31&&String(g['B9'].v)==='ไฟฟ้ารั่ว'&&String(g['A10'].v).includes('ผู้ตรวจ'),'printable sheet: day 1–31 grid, items, signature row');
await p.locator('[data-cktpl="general"]').first().click();await p.waitForTimeout(300);
const f4=await grab(p,'#modal [data-ckfx="general"]');wb=XLSX.readFile(f4);ok(wb.SheetNames.length===3&&wb.SheetNames[2]==='ทั่วไป','export one form from the editor');
console.log('errors',errs);ok(errs.length===0,'no page errors');await b.close();await db.end();process.exit(0);})();
