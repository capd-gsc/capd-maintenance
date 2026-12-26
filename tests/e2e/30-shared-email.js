// 30-shared-email.js — same email as the RM/FG warehouse site (both live under one web address)
const {chromium}=require('playwright');const fs=require('fs');
(async()=>{const q=await require('../lib/bridge.js')();const b=await chromium.launch();const URL=require('../lib/env.js').url;const errs=[];
const ok=(c,l)=>console.log((c?'PASS ':'FAIL ')+l);
const open=async(ls,qs='',vp={width:1280,height:900})=>{const c=await b.newContext({viewport:vp});const p=await c.newPage();p.on('pageerror',e=>errs.push(e.message));
 await p.route('http://bridge.local/q',async r=>{const res=await q(JSON.parse(r.request().postData()));r.fulfill({body:JSON.stringify(res),contentType:'application/json'})});
 for(const[g,f]of[['**/supabase.js',require('../lib/env.js').client],['**/xlsx.full.min.js',require.resolve('xlsx/dist/xlsx.full.min.js')],['**/qrcode.js',require.resolve('qrcode-generator/qrcode.js')]])await p.route(g,r=>r.fulfill({body:fs.readFileSync(f,'utf8'),contentType:'application/javascript'}));
 await p.route('**fonts.googleapis.com/**',r=>r.fulfill({body:'',contentType:'text/css'}));
 await p.goto(URL);await p.evaluate(o=>{localStorage.clear();for(const k in o)localStorage.setItem(k,o[k])},ls);await p.goto(URL+qs);await p.reload();await p.waitForTimeout(900);p.ls=k=>p.evaluate(k=>localStorage.getItem(k),k);return p};
let p=await open({whUser:'user05@scg.com'});ok(await p.locator('.topb').count()===1&&(await p.textContent('.who')).includes('Foreman Shift'),'signed in on warehouse → signed in here');
ok(await p.ls('capd-trial-user')==='user05@scg.com','email kept for this site');ok(/rm-fg-warehouse/.test(await p.getAttribute('.topb [data-wh].desk-only','href')),'switch button to warehouse');
await p.screenshot({path:'shared-desk.png'});
await p.click('#logout');await p.waitForTimeout(800);ok(await p.locator('#fTrial').count()===1&&!await p.ls('whUser')&&!await p.ls('capd-trial-user'),'sign out leaves both sites');
p=await open({whUser:'helper@scg.com'});ok(/ยังไม่มีสิทธิ์ในเว็บซ่อมบำรุง/.test(await p.textContent('.err'))&&await p.ls('whUser')==='helper@scg.com','warehouse-only email: clear message, warehouse stays signed in');
await p.fill('#trEmail','user05@scg.com');await p.click('#fTrial button');await p.waitForTimeout(900);ok(await p.locator('.topb').count()===1&&await p.ls('whUser')==='helper@scg.com','different email per site still possible');
p=await open({whUser:'user05@scg.com','capd-trial-user':'user03@scg.com'});ok(await p.evaluate(()=>localStorage.getItem('capd-trial-user'))==='user03@scg.com'&&!(await p.textContent('.who')).includes('Foreman Shift'),'own email wins over warehouse email');
p=await open({whUser:'helper@scg.com'},'?m=X&c=notarealkey0000');ok(!(await p.locator('.err').count())||!/เว็บซ่อมบำรุง/.test(await p.textContent('.err')),'machine QR page does not use the warehouse email');
p=await open({'capd-trial-user':'user05@scg.com'},'',{width:360,height:760});await p.screenshot({path:'shared-phone.png'});await p.click('#moreBtn');await p.waitForTimeout(300);ok(await p.isVisible('#modal a[data-wh]')&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'phone: button in the menu sheet, no sideways scroll');await p.screenshot({path:'shared-menu.png'});
ok(!errs.length,'no page errors '+errs.join());await b.close();process.exit(0)})();
