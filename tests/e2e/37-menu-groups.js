// 37-menu-groups.js — pages merged under one menu are reached by tabs — run through tests/run-all.js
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
const wide=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),H1=async p=>(await p.locator('#main h1').first().textContent()).trim(),onM=p=>p.locator('.tnav .on').allTextContents(),tab=async(p,v)=>{await p.click(`#main .tabs [data-nav="${v}"]`);await p.waitForTimeout(250)};
let p=await page({width:1366,height:900});await login(p,admin);ok(await p.locator('.tnav [data-nav]').count()===16,'administrator: 16 menus');
await p.screenshot({path:'menu.png'});
for(const[lead,label,vs]of[['vendors','ผู้ขายและสัญญา',[['vscore','ประเมินผู้ซ่อม'],['contracts','ประกัน'],['vendors','Vendor']]],['report','รายงาน',[['repeat','เครื่องเสียซ้ำ'],['budget','งบประมาณ'],['report','รายงาน']]],['guides','คู่มือและเอกสาร',[['docs','คลังเอกสาร'],['guides','คู่มือแก้เอง']]]]){
 await p.click(`.tnav [data-nav="${lead}"]`);await p.waitForTimeout(250);let good=true;for(const[v,t]of vs){await tab(p,v);const m=await onM(p);good=good&&(await H1(p)).startsWith(t)&&m.length===1&&m[0].includes(label)&&(await p.getAttribute('#main .grp-tabs .on','data-nav'))===v}ok(good,`${label}: every tab opens its page and the menu stays marked`)}
await p.screenshot({path:'grp.png'});
await p.click('.tnav [data-nav=checks]');await p.waitForTimeout(250);const names=async()=>(await p.locator('#main .tabs').first().locator('button').allTextContents()).map(x=>x.replace(/\s*\d+$/,''));const a=await names();await tab(p,'map');const c=await names();ok(a.join()===c.join()&&a.length===5&&(await H1(p))==='แผนผังเครื่อง'&&(await onM(p)).join().includes('ตรวจเครื่อง'),'map sits in the same tab row as the checks: '+a.join(' · '));
await p.click('#main .tabs [data-navtab="ck:forms"]');await p.waitForTimeout(250);ok((await p.locator('#main .tabs .on').first().textContent()).includes('แบบฟอร์ม'),'forms open from the map page');await p.click('.tnav [data-nav=checks]');await p.waitForTimeout(250);ok((await p.locator('#main .tabs .on').first().textContent()).includes('วันนี้'),'the menu always opens today');
await p.context().close();
p=await page({width:390,height:844});await login(p,mem);await p.click('#moreBtn');await p.waitForTimeout(300);const more=p.locator('#modal .side-more:not([open]) summary');if(await more.count())await more.click();await p.screenshot({path:'ph-sheet.png'});await p.click('#modal [data-nav=vendors]');await p.waitForTimeout(300);await tab(p,'contracts');ok((await H1(p)).startsWith('ประกัน')&&await wide(p),'phone: vendor tabs fit and work');await p.screenshot({path:'ph-ven.png'});await p.evaluate(()=>menuTo('map'));await p.waitForTimeout(300);ok(await wide(p)&&(await H1(p))==='แผนผังเครื่อง','phone: map fits');await p.context().close();
p=await page({width:390,height:844});await login(p,OP);ok(await p.locator('.grp-tabs').count()===0,'operator has no extra tabs');for(const v of['map','shift']){await p.evaluate(v=>document.querySelector(`[data-nav="${v}"]`).click(),v);await p.waitForTimeout(250);ok(await p.locator('.grp-tabs').count()===0&&await wide(p),'operator '+v+' as before')}
ok(!errs.length,'no page errors '+errs.join(' | '));await b.close();await db.end();process.exit(0)})().catch(e=>{console.log('FAIL crashed',e.message);process.exit(1)});
