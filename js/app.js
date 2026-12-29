/* CAPD Maintenance v3 — frontend (vanilla JS + Supabase, Login ด้วย Microsoft 365)
   สิทธิ์จริงตรวจในฐานข้อมูล (supabase/install.sql) หน้าเว็บแค่ซ่อน/แสดงปุ่มให้ตรงกัน
   Flow: แก้ไขเอง / Normal (RMT-SAP, FM-K2) / Special (ใบเสนอราคา → MEMO → Manager App → PO / Vendor) / PM-CAL */
(() => {
'use strict';
const C = window.APP_CONFIG;
const SCAN_KEY = 'capd-pending-machine', JOB_KEY = 'capd-pending-job', TRIAL_KEY = 'capd-trial-user', WH_KEY = 'whUser';   // WH_KEY = อีเมลที่เข้าเว็บคลัง RM/FG ไว้ (อยู่โดเมนเดียวกัน)
// โหมดทดลอง (ก่อน IT ตั้งค่า Microsoft 365): ส่งอีเมลที่กรอกไปใน header ให้ฐานข้อมูลใช้แทน Login จริง (supabase/v3_trial_on.sql)
let TRIAL_USER = null; try { if (C.TRIAL_LOGIN) TRIAL_USER = localStorage.getItem(TRIAL_KEY); } catch (e) {}
// ยังไม่ได้เข้าเว็บนี้ แต่เข้าเว็บคลังไว้แล้ว: ใช้อีเมลเดียวกัน (ไม่ใช้ตอนสแกน QR ที่เครื่อง ซึ่งไม่ต้อง Login)
let FROM_WH = false;
try { if (C.TRIAL_LOGIN && C.WAREHOUSE_URL && !TRIAL_USER && !new URLSearchParams(location.search).get('c')) { TRIAL_USER = localStorage.getItem(WH_KEY) || null; FROM_WH = !!TRIAL_USER; } } catch (e) {}
const QR_HDR = (new URLSearchParams(location.search).get('c') || '').replace(/[^0-9a-z]/gi, '');   // รหัส QR ของเครื่อง: ใช้เปิดรูปในคู่มือโดยไม่ต้อง Login
const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }, global: { headers: { ...(TRIAL_USER ? { 'x-capd-user': TRIAL_USER } : {}), ...(QR_HDR ? { 'x-capd-qr': QR_HDR } : {}) } } });

/* ---------- constants ---------- */
const OPT = {
  type: ['เครื่องจักร', 'เครื่องทดสอบ', 'Mold', 'อื่นๆ'],
  fdType: ['เครื่องจักร', 'เครื่องทดสอบ'],
  loc: ['Extruder Area (Line 91)', 'Extruder Area (Line 98,96,95,92)', 'Injection Area MTD', 'Injection Area COD', 'Office Area MTD', 'Office Area COD', 'Stock Area R/M', 'Stock Area FG AMD', 'Testing Room 1', 'Testing Room 2', 'TD Lab Room 3', 'Weighing Room'],
  mstatus: ['Active', 'Maintenance', 'Inactive'],
  prio: ['High', 'Medium', 'Low'],          // ความเร่งด่วนใบงาน
  mtype: ['PM', 'CAL', 'PM & CAL', 'No Plan'],
  interval: [1, 2, 3, 4, 6, 12, 24, 36],
  docKind: ['คู่มือ PDF', 'SOP/WI', 'Drawing', 'วิดีโอ', 'วิธีแก้ปัญหาเบื้องต้น', 'Certificate', 'อื่นๆ']
};
const ROLES = { member: 'Member', foreman_shift: 'Foreman Shift', foreman_day: 'Foreman Day', manager: 'Manager', admin: 'Admin (แจ้ง SAP/K2 · PO)', operator: 'ผู้ใช้เครื่อง' };
const SL = { pending_fd: 'รอ Foreman Day อนุมัติ', returned: 'ส่งกลับแก้ไข', wait_admin: 'รอ Admin แจ้งซ่อม', ext_repair: 'RMT/FM กำลังซ่อม', quotation: 'ขอใบเสนอราคา / MEMO', memo_approval: 'รอ Manager อนุมัติ MEMO', memo_rejected: 'MEMO ไม่อนุมัติ', po_vendor: 'ออก PO / นัด Vendor', closed: 'ปิดงาน', cancelled: 'ยกเลิก' };
const SCLS = { pending_fd: 's-wait', returned: 's-rej', wait_admin: 's-queue', ext_repair: 's-work', quotation: 's-queue', memo_approval: 's-wait', memo_rejected: 's-rej', po_vendor: 's-test', closed: 's-done', cancelled: 's-done' };
const STATUS_ORDER = ['pending_fd', 'returned', 'wait_admin', 'ext_repair', 'quotation', 'memo_approval', 'memo_rejected', 'po_vendor', 'closed', 'cancelled'];
const ATT = { photo: 'รูปแจ้งซ่อม', external: 'หลักฐานแจ้ง SAP / K2', quotation: 'ใบเสนอราคา', memo: 'MEMO', po: 'PO', close: 'รูป / เอกสารหลังซ่อม', cert: 'Certificate (CAL)' };
const OPEN = s => s !== 'closed' && s !== 'cancelled';
// พักงาน: ขั้นที่พักได้ และเหตุผล
const HOLD_STATUSES = ['wait_admin', 'ext_repair', 'quotation', 'memo_rejected', 'po_vendor'];
const HOLD_REASONS = ['รออะไหล่', 'รอ Vendor / ผู้รับเหมา', 'รอเครื่องหยุดผลิต', 'อื่นๆ'];
const daysSince = t => Math.max(0, Math.floor((Date.now() - new Date(t)) / 864e5));
// ความเร่งด่วน = กำหนดเสร็จ (นับจากเวลาแจ้งถึงปิดงาน 24 ชม. รวมวันหยุด · ไม่นับช่วงพักงาน)
const SLA_DAYS = { High: 1, Medium: 3, Low: 7 };
const URG_TXT = { High: 'เครื่องหยุด หรือกระทบการผลิต / งานทดสอบ', Medium: 'ผิดปกติ ยังใช้งานได้', Low: 'ไม่กระทบงาน ทำตามคิว' };
// งานจ้าง Vendor (Special), PM / CAL, คำขอซื้อ และงานแก้ไขเอง ไม่นับกำหนดเสร็จ
const hasSla = q => !!SLA_DAYS[q.urgency] && !['special', 'pmcal', 'purchase', 'self_fix'].includes(q.job_type) && q.status !== 'cancelled';
function sla(q) {
  if (!hasSla(q)) return null;
  const total = SLA_DAYS[q.urgency] * 864e5, held = (q.held_min || 0) * 6e4 + (q.hold_since && OPEN(q.status) ? Date.now() - new Date(q.hold_since) : 0);
  const due = new Date(new Date(q.created_at).getTime() + total + held);
  const end = q.status === 'closed' ? new Date(q.end_at || q.updated_at) : new Date();
  const left = due - end;
  const state = q.status === 'closed' ? (left >= 0 ? 'done' : 'donelate') : q.hold_reason ? 'held' : left < 0 ? 'late' : left < total * 0.25 ? 'soon' : 'ok';
  return { due, left, state };
}
const isLate = q => { const x = sla(q); return !!x && (x.state === 'late' || x.state === 'donelate'); };
const dur = ms => { const h = Math.round(Math.abs(ms) / 36e5); return h < 24 ? `${Math.max(1, h)} ชม.` : `${Math.floor(h / 24)} วัน${h % 24 ? ' ' + (h % 24) + ' ชม.' : ''}`; };
function dueBadge(q) {
  const x = sla(q); if (!x) return '';
  const t = { ok: ['due-ok', 'เหลือ ' + dur(x.left)], soon: ['due-soon', 'เหลือ ' + dur(x.left)], late: ['due-late', 'เกิน ' + dur(x.left)], held: ['due-held', 'หยุดนับ · พักงาน'], done: ['due-ok', 'ทันกำหนด'], donelate: ['due-late', 'เกินกำหนด ' + dur(x.left)] }[x.state];
  return `<span class="due ${t[0]}" title="กำหนดเสร็จ ${fdt(x.due)}">${t[1]}</span>`;
}
const fdt = d => { const x = new Date(d); return `${dmy(x)} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
const holdPill = q => q.hold_reason ? `<span class="pill s-hold" title="${esc(q.hold_note || '')}">พัก: ${esc(q.hold_reason)}${q.hold_since ? ' · ' + daysSince(q.hold_since) + ' วัน' : ''}</span>` : '';
// Direct Purchase MEMO (SC-F-0030)
const MEMO_TO = 'ผู้จัดการ Application and Material Development';
const AUTH = [[5000, 'ผจผ.'], [300000, 'ผจส.'], [1000000, 'ผจฝ.'], [Infinity, 'กจก. / รองกจก.']];
const authNeed = amt => AUTH.findIndex(([lim]) => Number(amt || 0) <= lim) + 1;
const authLevel = amt => AUTH.find(([lim]) => Number(amt || 0) <= lim)[1];
const MREASON = ['เป็นการจัดหาเร่งด่วนเนื่องจาก', 'เป็นการจัดหาจากหน่วยราชการ หรือองค์กรของรัฐ/รัฐวิสาหกิจ', 'เป็นการจัดหาที่ต้องใช้ความรู้ความชำนาญพิเศษเฉพาะด้าน Technical', 'เหตุผลอื่นๆ'];
const MMETHOD = [['nego', 'วิธีต่อรองราคา', '(อ้างอิงจากใบเสนอราคาเดิมหรือประวัติเก่าที่เคยสั่งซื้อ)'], ['compare', 'เปรียบเทียบราคา', '(มีการเปรียบเทียบราคาผู้ขายอย่างน้อย 2 ราย)'], ['special', 'ใช้วิธีพิเศษ', '']];
const MSPECIAL = ['เป็นงานเฉพาะต้องการความรู้ความชำนาญพิเศษจากผู้จำหน่ายหรือผู้ให้บริการนั้นๆ', 'เป็นผู้ผลิตแต่เพียงผู้เดียว', 'ซื้อผ่านตัวแทนจำหน่ายที่ได้รับการแต่งตั้ง', 'เป็นตลาดของผู้ขายหรือผู้ให้บริการเนื่องจากมีผู้ผลิตน้อยราย', 'เป็นวัสดุที่ต้องจัดหาจากหน่วยราชการ หรือ องค์กรของรัฐ/รัฐวิสาหกิจ', 'เป็นการจัดหาจากบริษัทในเครือ / ร่วมทุน', 'เหตุผลอื่นๆ'];

const LOGO = '<svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="3" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M9 21l5-5 3 3 6-8" fill="none" stroke="#f39a1e" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="23" cy="11" r="2.3" fill="#f39a1e"/></svg>';
// ไอคอนเมนู: Phosphor Icons (fill) · MIT License · Copyright (c) 2020-2024 Phosphor Icons · https://phosphoricons.com
const IC_PATH = {
  dash: 'M120,56v48a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V56A16,16,0,0,1,56,40h48A16,16,0,0,1,120,56Zm80-16H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,200,40Zm-96,96H56a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,104,136Zm96,0H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,200,136Z',
  house: 'M224,120v96a8,8,0,0,1-8,8H160a8,8,0,0,1-8-8V164a4,4,0,0,0-4-4H108a4,4,0,0,0-4,4v52a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V120a16,16,0,0,1,4.69-11.31l80-80a16,16,0,0,1,22.62,0l80,80A16,16,0,0,1,224,120Z',
  home: 'M200,32H163.74a47.92,47.92,0,0,0-71.48,0H56A16,16,0,0,0,40,48V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V48A16,16,0,0,0,200,32Zm-72,0a32,32,0,0,1,32,32H96A32,32,0,0,1,128,32Zm32,128H96a8,8,0,0,1,0-16h64a8,8,0,0,1,0,16Zm0-32H96a8,8,0,0,1,0-16h64a8,8,0,0,1,0,16Z',
  new: 'M232,96a72,72,0,0,1-100.94,66L79,222.22c-.12.14-.26.29-.39.42a32,32,0,0,1-45.26-45.26c.14-.13.28-.27.43-.39L94,124.94a72.07,72.07,0,0,1,83.54-98.78,8,8,0,0,1,3.93,13.19L144,80l5.66,26.35L176,112l40.65-37.52a8,8,0,0,1,13.19,3.93A72.6,72.6,0,0,1,232,96Z',
  shift: 'M224,48V152a16,16,0,0,1-16,16H112v16a8,8,0,0,1-13.66,5.66l-24-24a8,8,0,0,1,0-11.32l24-24A8,8,0,0,1,112,136v16h96V48H96v8a8,8,0,0,1-16,0V48A16,16,0,0,1,96,32H208A16,16,0,0,1,224,48ZM168,192a8,8,0,0,0-8,8v8H48V104h96v16a8,8,0,0,0,13.66,5.66l24-24a8,8,0,0,0,0-11.32l-24-24A8,8,0,0,0,144,72V88H48a16,16,0,0,0-16,16V208a16,16,0,0,0,16,16H160a16,16,0,0,0,16-16v-8A8,8,0,0,0,168,192Z',
  approve: 'M225.86,102.82c-3.77-3.94-7.67-8-9.14-11.57-1.36-3.27-1.44-8.69-1.52-13.94-.15-9.76-.31-20.82-8-28.51s-18.75-7.85-28.51-8c-5.25-.08-10.67-.16-13.94-1.52-3.56-1.47-7.63-5.37-11.57-9.14C146.28,23.51,138.44,16,128,16s-18.27,7.51-25.18,14.14c-3.94,3.77-8,7.67-11.57,9.14C88,40.64,82.56,40.72,77.31,40.8c-9.76.15-20.82.31-28.51,8S41,67.55,40.8,77.31c-.08,5.25-.16,10.67-1.52,13.94-1.47,3.56-5.37,7.63-9.14,11.57C23.51,109.72,16,117.56,16,128s7.51,18.27,14.14,25.18c3.77,3.94,7.67,8,9.14,11.57,1.36,3.27,1.44,8.69,1.52,13.94.15,9.76.31,20.82,8,28.51s18.75,7.85,28.51,8c5.25.08,10.67.16,13.94,1.52,3.56,1.47,7.63,5.37,11.57,9.14C109.72,232.49,117.56,240,128,240s18.27-7.51,25.18-14.14c3.94-3.77,8-7.67,11.57-9.14,3.27-1.36,8.69-1.44,13.94-1.52,9.76-.15,20.82-.31,28.51-8s7.85-18.75,8-28.51c.08-5.25.16-10.67,1.52-13.94,1.47-3.56,5.37-7.63,9.14-11.57C232.49,146.28,240,138.44,240,128S232.49,109.73,225.86,102.82Zm-52.2,6.84-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32Z',
  list: 'M208,32H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM68,188a12,12,0,1,1,12-12A12,12,0,0,1,68,188Zm0-48a12,12,0,1,1,12-12A12,12,0,0,1,68,140Zm0-48A12,12,0,1,1,80,80,12,12,0,0,1,68,92Zm124,92H104a8,8,0,0,1,0-16h88a8,8,0,0,1,0,16Zm0-48H104a8,8,0,0,1,0-16h88a8,8,0,0,1,0,16Zm0-48H104a8,8,0,0,1,0-16h88a8,8,0,0,1,0,16Z',
  cal: 'M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM169.66,133.66l-48,48a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L116,164.69l42.34-42.35a8,8,0,0,1,11.32,11.32ZM48,80V48H72v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80Z',
  checks: 'M208,32H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM117.66,149.66l-32,32a8,8,0,0,1-11.32,0l-16-16a8,8,0,0,1,11.32-11.32L80,164.69l26.34-26.35a8,8,0,0,1,11.32,11.32Zm0-64-32,32a8,8,0,0,1-11.32,0l-16-16A8,8,0,0,1,69.66,90.34L80,100.69l26.34-26.35a8,8,0,0,1,11.32,11.32ZM192,168H144a8,8,0,0,1,0-16h48a8,8,0,0,1,0,16Zm0-64H144a8,8,0,0,1,0-16h48a8,8,0,0,1,0,16Z',
  forms: 'M224,128v80a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V48A16,16,0,0,1,48,32h80a8,8,0,0,1,0,16H48V208H208V128a8,8,0,0,1,16,0Zm5.66-58.34-96,96A8,8,0,0,1,128,168H96a8,8,0,0,1-8-8V128a8,8,0,0,1,2.34-5.66l96-96a8,8,0,0,1,11.32,0l32,32A8,8,0,0,1,229.66,69.66Zm-17-5.66L192,43.31,179.31,56,200,76.69Z',
  map: 'M228.92,49.69a8,8,0,0,0-6.86-1.45L160.93,63.52,99.58,32.84a8,8,0,0,0-5.52-.6l-64,16A8,8,0,0,0,24,56V200a8,8,0,0,0,9.94,7.76l61.13-15.28,61.35,30.68A8.15,8.15,0,0,0,160,224a8,8,0,0,0,1.94-.24l64-16A8,8,0,0,0,232,200V56A8,8,0,0,0,228.92,49.69ZM96,176a8,8,0,0,0-1.94.24L40,189.75V62.25L95.07,48.48l.93.46Zm120,17.75-55.07,13.77-.93-.46V80a8,8,0,0,0,1.94-.23L216,66.25Z',
  booking: 'M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM152,160H136v16a8,8,0,0,1-16,0V160H104a8,8,0,0,1,0-16h16V128a8,8,0,0,1,16,0v16h16a8,8,0,0,1,0,16ZM48,80V48H72v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80Z',
  parts: 'M223.68,66.15,135.68,18a15.88,15.88,0,0,0-15.36,0l-88,48.17a16,16,0,0,0-8.32,14v95.64a16,16,0,0,0,8.32,14l88,48.17a15.88,15.88,0,0,0,15.36,0l88-48.17a16,16,0,0,0,8.32-14V80.18A16,16,0,0,0,223.68,66.15ZM128,32l80.35,44L178.57,92.29l-80.35-44Zm0,88L47.65,76,81.56,57.43l80.35,44Zm88,55.85h0l-80,43.79V133.83l32-17.51V152a8,8,0,0,0,16,0V107.56l32-17.51v85.76Z',
  vendors: 'M231.69,93.81,217.35,43.6A16.07,16.07,0,0,0,202,32H54A16.07,16.07,0,0,0,38.65,43.6L24.31,93.81A7.94,7.94,0,0,0,24,96v16a40,40,0,0,0,16,32v72a8,8,0,0,0,8,8H208a8,8,0,0,0,8-8V144a40,40,0,0,0,16-32V96A7.94,7.94,0,0,0,231.69,93.81ZM88,112a24,24,0,0,1-35.12,21.26,7.88,7.88,0,0,0-1.82-1.06A24,24,0,0,1,40,112v-8H88Zm64,0a24,24,0,0,1-48,0v-8h48Zm64,0a24,24,0,0,1-11.07,20.2,8.08,8.08,0,0,0-1.8,1.05A24,24,0,0,1,168,112v-8h48Z',
  vscore: 'M234.29,114.85l-45,38.83L203,211.75a16.4,16.4,0,0,1-24.5,17.82L128,198.49,77.47,229.57A16.4,16.4,0,0,1,53,211.75l13.76-58.07-45-38.83A16.46,16.46,0,0,1,31.08,86l59-4.76,22.76-55.08a16.36,16.36,0,0,1,30.27,0l22.75,55.08,59,4.76a16.46,16.46,0,0,1,9.37,28.86Z',
  contracts: 'M208,40H48A16,16,0,0,0,32,56v56c0,52.72,25.52,84.67,46.93,102.19,23.06,18.86,46,25.26,47,25.53a8,8,0,0,0,4.2,0c1-.27,23.91-6.67,47-25.53C198.48,196.67,224,164.72,224,112V56A16,16,0,0,0,208,40Zm-34.32,69.66-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32Z',
  machine: 'M256,120v48a16,16,0,0,1-16,16H227.31L192,219.31A15.86,15.86,0,0,1,180.69,224H103.31A15.86,15.86,0,0,1,92,219.31L52.69,180A15.86,15.86,0,0,1,48,168.69V148H24v24a8,8,0,0,1-16,0V108a8,8,0,0,1,16,0v24H48V80A16,16,0,0,1,64,64h60V40H100a8,8,0,0,1,0-16h64a8,8,0,0,1,0,16H140V64h40.69A15.86,15.86,0,0,1,192,68.69L227.31,104H240A16,16,0,0,1,256,120Z',
  duty: 'M44,40H212a16,16,0,0,1,16,16V96H28V56A16,16,0,0,1,44,40ZM28,108h56v40h-56ZM100,108h56v40h-56ZM172,108h56v40h-56ZM28,160h56v40h-56ZM100,160h56v40h-56ZM172,160h56v40h-56Z',
  crew: 'M64.12,147.8a4,4,0,0,1-4,4.2H16a8,8,0,0,1-7.8-6.17,8.35,8.35,0,0,1,1.62-6.93A67.79,67.79,0,0,1,37,117.51a40,40,0,1,1,66.46-35.8,3.94,3.94,0,0,1-2.27,4.18A64.08,64.08,0,0,0,64,144C64,145.28,64,146.54,64.12,147.8Zm182-8.91A67.76,67.76,0,0,0,219,117.51a40,40,0,1,0-66.46-35.8,3.94,3.94,0,0,0,2.27,4.18A64.08,64.08,0,0,1,192,144c0,1.28,0,2.54-.12,3.8a4,4,0,0,0,4,4.2H240a8,8,0,0,0,7.8-6.17A8.33,8.33,0,0,0,246.17,138.89Zm-89,43.18a48,48,0,1,0-58.37,0A72.13,72.13,0,0,0,65.07,212,8,8,0,0,0,72,224H184a8,8,0,0,0,6.93-12A72.15,72.15,0,0,0,157.19,182.07Z',
  guides: 'M176,232a8,8,0,0,1-8,8H88a8,8,0,0,1,0-16h80A8,8,0,0,1,176,232Zm40-128a87.55,87.55,0,0,1-33.64,69.21A16.24,16.24,0,0,0,176,186v6a16,16,0,0,1-16,16H96a16,16,0,0,1-16-16v-6a16,16,0,0,0-6.23-12.66A87.59,87.59,0,0,1,40,104.49C39.74,56.83,78.26,17.14,125.88,16A88,88,0,0,1,216,104Zm-32.11-9.34a57.6,57.6,0,0,0-46.56-46.55,8,8,0,0,0-2.66,15.78c16.57,2.79,30.63,16.85,33.44,33.45A8,8,0,0,0,176,104a9,9,0,0,0,1.35-.11A8,8,0,0,0,183.89,94.66Z',
  docs: 'M245,110.64A16,16,0,0,0,232,104H216V88a16,16,0,0,0-16-16H130.67L102.94,51.2a16.14,16.14,0,0,0-9.6-3.2H40A16,16,0,0,0,24,64V208h0a8,8,0,0,0,8,8H211.1a8,8,0,0,0,7.59-5.47l28.49-85.47A16.05,16.05,0,0,0,245,110.64ZM93.34,64,123.2,86.4A8,8,0,0,0,128,88h72v16H69.77a16,16,0,0,0-15.18,10.94L40,158.7V64Z',
  admin: 'M198.13,194.85A8,8,0,0,1,192,208H24a8,8,0,0,1-6.12-13.15c14.94-17.78,33.52-30.41,54.17-37.17a68,68,0,1,1,71.9,0C164.6,164.44,183.18,177.07,198.13,194.85ZM255.18,154a8,8,0,0,1-6.94,4,7.92,7.92,0,0,1-4-1.07l-4.67-2.7a23.92,23.92,0,0,1-7.58,4.39V164a8,8,0,0,1-16,0v-5.38a23.92,23.92,0,0,1-7.58-4.39l-4.67,2.7a7.92,7.92,0,0,1-4,1.07,8,8,0,0,1-4-14.93l4.66-2.69a23.6,23.6,0,0,1,0-8.76l-4.66-2.69a8,8,0,1,1,8-13.86l4.67,2.7a23.92,23.92,0,0,1,7.58-4.39V108a8,8,0,0,1,16,0v5.38a23.92,23.92,0,0,1,7.58,4.39l4.67-2.7a8,8,0,1,1,8,13.86l-4.66,2.69a23.6,23.6,0,0,1,0,8.76l4.66,2.69A8,8,0,0,1,255.18,154ZM224,144a8,8,0,1,0-8-8A8,8,0,0,0,224,144Z',
  report: 'M232,208a8,8,0,0,1-8,8H32a8,8,0,0,1,0-16h8V136a8,8,0,0,1,8-8H72a8,8,0,0,1,8,8v64H96V88a8,8,0,0,1,8-8h32a8,8,0,0,1,8,8V200h16V40a8,8,0,0,1,8-8h40a8,8,0,0,1,8,8V200h8A8,8,0,0,1,232,208Z',
  repeat: 'M24,128A72.08,72.08,0,0,1,96,56h96V40a8,8,0,0,1,13.66-5.66l24,24a8,8,0,0,1,0,11.32l-24,24A8,8,0,0,1,192,88V72H96a56.06,56.06,0,0,0-56,56,8,8,0,0,1-16,0Zm200-8a8,8,0,0,0-8,8,56.06,56.06,0,0,1-56,56H64V168a8,8,0,0,0-13.66-5.66l-24,24a8,8,0,0,0,0,11.32l24,24A8,8,0,0,0,64,216V200h96a72.08,72.08,0,0,0,72-72A8,8,0,0,0,224,120Z',
  budget: 'M184,89.57V84c0-25.08-37.83-44-88-44S8,58.92,8,84v40c0,20.89,26.25,37.49,64,42.46V172c0,25.08,37.83,44,88,44s88-18.92,88-44V132C248,111.3,222.58,94.68,184,89.57ZM56,146.87C36.41,141.4,24,132.39,24,124V109.93c8.16,5.78,19.09,10.44,32,13.57Zm80-23.37c12.91-3.13,23.84-7.79,32-13.57V124c0,8.39-12.41,17.4-32,22.87Zm-16,71.37C100.41,189.4,88,180.39,88,172v-4.17c2.63.1,5.29.17,8,.17,3.88,0,7.67-.13,11.39-.35A121.92,121.92,0,0,0,120,171.41Zm0-44.62A163,163,0,0,1,96,152a163,163,0,0,1-24-1.75V126.46A183.74,183.74,0,0,0,96,128a183.74,183.74,0,0,0,24-1.54Zm64,48a165.45,165.45,0,0,1-48,0V174.4a179.48,179.48,0,0,0,24,1.6,183.74,183.74,0,0,0,24-1.54ZM232,172c0,8.39-12.41,17.4-32,22.87V171.5c12.91-3.13,23.84-7.79,32-13.57Z',
  qr: 'M120,56v48a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V56A16,16,0,0,1,56,40h48A16,16,0,0,1,120,56Zm-16,80H56a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,104,136Zm96-96H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,200,40ZM144,184a8,8,0,0,0,8-8V144a8,8,0,0,0-16,0v32A8,8,0,0,0,144,184Zm64-32H184v-8a8,8,0,0,0-16,0v56H144a8,8,0,0,0,0,16h32a8,8,0,0,0,8-8V168h24a8,8,0,0,0,0-16Zm0,32a8,8,0,0,0-8,8v16a8,8,0,0,0,16,0V192A8,8,0,0,0,208,184Z',
  warn: 'M236.8,188.09,149.35,36.22h0a24.76,24.76,0,0,0-42.7,0L19.2,188.09a23.51,23.51,0,0,0,0,23.72A24.35,24.35,0,0,0,40.55,224h174.9a24.35,24.35,0,0,0,21.33-12.19A23.51,23.51,0,0,0,236.8,188.09ZM120,104a8,8,0,0,1,16,0v40a8,8,0,0,1-16,0Zm8,88a12,12,0,1,1,12-12A12,12,0,0,1,128,192Z'
};
const IC = {
  ...Object.fromEntries(Object.entries(IC_PATH).map(([k, d]) => [k, `<svg width="24" height="24" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`])),
  more: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  back: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  plus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  moon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  sun: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  refresh: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  wh: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 9l9-5 9 5v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M8 20v-6h8v6"/></svg>',
  out: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 4h6v16h-6M3 12h12M10 7l-5 5 5 5"/></svg>'
};

/* ---------- state ---------- */
let PENDING_M = new URLSearchParams(location.search).get('m');
try { if (PENDING_M) sessionStorage.setItem(SCAN_KEY, PENDING_M); else PENDING_M = sessionStorage.getItem(SCAN_KEY); } catch (e) {}
// ลิงก์จากอีเมล / Teams: ?job=MR-…  (จำไว้ระหว่างไป Login)
let PENDING_J = new URLSearchParams(location.search).get('job');
// QR ตรวจก่อนใช้งาน: ?m=เครื่อง&c=รหัสลับ · ไม่ได้ Login → หน้าตรวจสำหรับผู้ช่วยที่ไม่มีบัญชี
const QC_KEY = new URLSearchParams(location.search).get('c');
try { if (PENDING_J) sessionStorage.setItem(JOB_KEY, PENDING_J); else PENDING_J = sessionStorage.getItem(JOB_KEY); } catch (e) {}
const S = { listView: (() => { try { return localStorage.getItem('capd-list-view') || 'list'; } catch (e) { return 'list'; } })(), calView: (() => { try { return localStorage.getItem('capd-cal-view') || 'list'; } catch (e) { return 'list'; } })(), me: null, view: 'home', sel: null, scanNo: null, prefill: null, filter: 'open', q: '', mq: '', docQ: '', docKind: 'all', photos: [], logs: [], att: [] };
const D = { machines: [], requests: [], profiles: [], docs: [], parts: [], vendors: [], hasParts: false };

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
// ธีม: อัตโนมัติตามเครื่อง / สว่าง / มืด (จำไว้ในเบราว์เซอร์นี้)
const THEME_KEY = 'capd-theme';
function applyTheme() { let t = 'auto'; try { t = localStorage.getItem(THEME_KEY) || 'auto'; } catch (e) {} if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; return t; }
function cycleTheme() { const order = ['auto', 'light', 'dark'], cur = applyTheme(), next = order[(order.indexOf(cur) + 1) % 3]; try { localStorage.setItem(THEME_KEY, next); } catch (e) {} applyTheme(); toast({ auto: 'ธีม: ตามเครื่อง', light: 'ธีม: สว่าง', dark: 'ธีม: มืด' }[next]); render(); }
const isDark = () => document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
applyTheme();
const initials = e => { if (!e) return '?'; if (e === 'system') return 'ระบบ'; const n = String(nm(e)).replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).filter(Boolean); const first = w => Array.from(w).find(c => !/[เแโใไ]/.test(c)) || w[0]; return (n.length > 1 ? first(n[0]) + first(n[n.length - 1]) : Array.from(n[0] || '?').slice(0, 2).join('')).toUpperCase(); };
const avTone = e => ['a1', 'a2', 'a3', 'a4', 'a5'][[...String(e)].reduce((a, c) => a + c.charCodeAt(0), 0) % 5];
const avatar = (e, cls = '') => `<span class="av ${cls} ${e === 'system' ? 'a0' : avTone(e)}" aria-hidden="true">${esc(initials(e))}</span>`;
const $$ = s => document.querySelectorAll(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const pad = n => String(n).padStart(2, '0');
// วันที่ทั้งเว็บ: dd/mm/yy (ค.ศ.)
const dmy = d => {
  if (!d) return ''; const s = String(d);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(2, 4)}`;
  const x = d instanceof Date ? d : new Date(d); return isNaN(x) ? '' : `${pad(x.getDate())}/${pad(x.getMonth() + 1)}/${String(x.getFullYear()).slice(2)}`;
};
function fd(s, time = true) {
  if (!s) return '-';
  const d = new Date(s); if (isNaN(d)) return '-';
  const dateOnly = typeof s === 'string' && s.length <= 10;
  return dmy(dateOnly ? s.slice(0, 10) : d) + (time && !dateOnly ? ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : '');
}
const localInput = d => { const x = new Date(d); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()) + 'T' + pad(x.getHours()) + ':' + pad(x.getMinutes()); };
const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const money = v => v == null || v === '' ? '-' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' บาท';
const M = no => D.machines.find(m => m.machine_no === no) || {};
// Priority จาก Excel เดิม (Critical / High / Normal) → High / Medium / Low
const mPrio = v => { const x = String(v || '').trim().toLowerCase(); return x === 'critical' ? 'High' : x === 'normal' || !x ? 'Low' : OPT.prio.find(p => p.toLowerCase() === x) || 'Low'; };
// เลขเครื่องปัจจุบัน (รองรับเลขเดิมก่อนเปลี่ยน · สติกเกอร์ QR เก่า)
/* ---------- ค้นหา: ไม่สนตัวเล็กใหญ่ ขีด เว้นวรรค ลำดับคำ และเลขศูนย์นำหน้า (td16 = TD-016) ---------- */
const sqz = v => String(v ?? '').toLowerCase().normalize('NFC').replace(/[^a-z0-9\u0E00-\u0E7F]/g, '');
const noZero = v => String(v ?? '').toLowerCase().replace(/(^|\D)0+(?=\d)/g, '$1');
// คำไทย / อังกฤษที่ใช้เรียกเครื่องเดียวกัน (ตัดเว้นวรรคแล้ว)
const SYN = [['แอร์', 'เครื่องปรับอากาศ', 'airconditioner'], ['ตู้อบ', 'เตาอบ', 'oven'], ['เครื่องชั่ง', 'ตาชั่ง', 'balance'], ['ปั๊ม', 'pump'], ['เครื่องผสม', 'mixer'], ['เครื่องฉีด', 'injection'], ['เครื่องอัดรีด', 'extruder'], ['ตู้เย็น', 'refrigerator', 'fridge'], ['ปั๊มลม', 'คอมเพรสเซอร์', 'compressor'], ['เตาเผา', 'furnace'], ['กล้อง', 'microscope'], ['แม่พิมพ์', 'mold', 'mould'], ['เครื่องบด', 'grinder', 'crusher'], ['ชิลเลอร์', 'chiller'], ['คอมพิวเตอร์', 'computer'], ['เครื่องวัดสี', 'colorimeter', 'spectrophotometer'], ['เครื่องอบแห้ง', 'dryer']];
const words = q => String(q || '').split(/[\s,·/]+/).map(w => [sqz(w), sqz(noZero(w))]).filter(w => w[0]);
const alts = w => [w, ...(w.length < 3 ? [] : SYN.filter(g => g.some(x => x.startsWith(w))).flat())];
function seek(text, q) {
  const ws = words(q); if (!ws.length) return true;
  const a = sqz(text), z = sqz(noZero(text));
  return ws.every(([w, w0]) => alts(w).some(x => a.includes(x)) || z.includes(w0));
}
// ลืมสลับภาษาแป้นพิมพ์ (เกษมณี): ลองแปลงกลับทั้งสองทาง
const KB_EN = "1234567890-=qwertyuiop[]asdfghjkl;'zxcvbnm,./", KB_TH = 'ๅ/-ภถุึคตจขชๆไำพะัีรนยบลฟหกดเ้่าสวงผปแอิืทมใฝ';
const swapKb = q => { const t = String(q).toLowerCase(), [f, g] = /[\u0E00-\u0E7F]/.test(t) ? [KB_TH, KB_EN] : [KB_EN, KB_TH]; return [...t].map(c => { const i = f.indexOf(c); return i < 0 ? c : g[i]; }).join(''); };
// พิมพ์ผิด 1 ตัว (คำยาว 7 ตัวขึ้นไป 2 ตัว) · เทียบกับต้นคำ จึงใช้ได้ตั้งแต่ยังพิมพ์ไม่จบ
function near(w, t) {
  const max = w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0; if (!max) return t.includes(w);
  let row = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= w.length; i++) { const nx = [i]; for (let j = 1; j <= t.length; j++) nx[j] = Math.min(row[j] + 1, nx[j - 1] + 1, row[j - 1] + (w[i - 1] === t[j - 1] ? 0 : 1)); row = nx; }
  return Math.min(...row) <= max;
}
const machText = m => [m.machine_no, ...(m.former_nos || []), m.machine_name, m.location, m.model, m.serial_number, m.machine_type].filter(Boolean).join(' ');
// ค้นเครื่อง: ตรงก่อน → สลับแป้นพิมพ์ → ใกล้เคียง · เรียงเลขเครื่องที่ตรงขึ้นก่อน
function findMach(q, list) {
  const rank = k => m => { const no = [sqz(m.machine_no), sqz(noZero(m.machine_no))], w = [sqz(k), sqz(noZero(k))], nm0 = sqz(m.machine_name); return no.some((x, i) => x === w[i]) ? 0 : no.some((x, i) => x.startsWith(w[i])) ? 1 : no.some((x, i) => x.includes(w[i])) ? 2 : nm0.startsWith(w[0]) ? 3 : 4; };
  const by = k => { const f = rank(k); return list.filter(m => seek(machText(m), k)).sort((a, b) => f(a) - f(b) || a.machine_no.localeCompare(b.machine_no, 'en', { numeric: true })); };
  if (!words(q).length) return { rows: [], how: '' };
  let rows = by(q); if (rows.length) return { rows, how: '' };
  const k = swapKb(q); rows = by(k); if (words(k).length && rows.length) return { rows, how: `ค้นด้วย "${k}"` };
  const ws = words(q); rows = list.filter(m => { const ts = words(machText(m)).map(x => x[0]); return ws.every(([w]) => ts.some(t => near(w, t))); });
  return { rows, how: rows.length ? 'ไม่พบที่ตรงทุกตัว · ใกล้เคียงที่สุด' : '' };
}
// ช่องค้นหาเครื่องพร้อมรายการให้กดเลือก (ลูกศรขึ้นลง · Enter เลือก · Esc ปิด)
function machSearch(inp, box, list, pick, only) {
  const limit = 8;
  let at = 0; const items = () => [...box.querySelectorAll('[data-mf]')], close = () => { box.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
  const mark = () => items().forEach((b, i) => { b.classList.toggle('on', i === at); b.setAttribute('aria-selected', i === at); if (i === at) { inp.setAttribute('aria-activedescendant', b.id); b.scrollIntoView({ block: 'nearest' }); } });
  const choose = no => { close(); pick(no); };
  const show = () => {
    const q = inp.value.trim(); if (!q) return close();
    const { rows, how } = findMach(q, list()); at = 0; inp.removeAttribute('aria-activedescendant');
    box.innerHTML = (how ? `<p>${esc(how)}</p>` : '') + (rows.slice(0, limit).map((m, i) => `<button type="button" role="option" tabindex="-1" id="${box.id}-${i}" data-mf="${esc(m.machine_no)}"><b class="mono">${esc(m.machine_no)}</b><span>${esc(m.machine_name || '')}<small>${esc([m.location, m.model].filter(x => x && x !== '-').join(' · '))}</small></span></button>`).join('') || '<p>ไม่พบเครื่อง · ลองพิมพ์แค่บางส่วน เช่น เลขท้าย หรือชื่อเครื่อง</p>') + (rows.length > limit ? `<p>พบ ${rows.length} เครื่อง · พิมพ์เพิ่มเพื่อให้แคบลง</p>` : '');
    box.hidden = false; inp.setAttribute('aria-expanded', 'true'); if (rows.length) mark(); if (only && !how && rows.length === 1) only(rows[0].machine_no);
    items().forEach(b => { b.onmousedown = e => e.preventDefault(); b.onclick = () => choose(b.dataset.mf); });
  };
  inp.oninput = show; inp.onfocus = () => { if (inp.value.trim()) show(); }; inp.onblur = close;
  inp.onkeydown = e => {
    const l = items(); if (e.key === 'Escape') return close();
    if (e.key === 'Enter') { e.preventDefault(); if (box.hidden) show(); else if (l[at]) choose(l[at].dataset.mf); return; }
    if (box.hidden || !l.length || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : l.length - 1)) % l.length; mark();
  };
}
const resolveNo = no => { if (!no) return null; if (D.machines.some(m => m.machine_no === no)) return no; const m = D.machines.find(x => (x.former_nos || []).includes(no)); return m ? m.machine_no : null; };
const hasShort = () => D.profiles.some(p => 'short_name' in p);
// ชื่อย่อ (เช่น MM, OH, Nutt) → อีเมล · ใช้จับคู่ตอนนำเข้าแผนเดิม แต่หน้าเว็บแสดงชื่อจริงเสมอ
// ใส่ได้หลายชื่อ คั่นด้วย , เช่น "TON, Pang"
const aliases = v => String(v || '').split(/[,/;]+/).map(x => x.trim().toUpperCase()).filter(Boolean);
const byShort = v => { const k = String(v || '').trim().toUpperCase(); return k ? D.profiles.find(p => p.active !== false && aliases(p.short_name).includes(k))?.email || null : null; };
const shortClash = (val, email) => { for (const a of aliases(val)) { const u = D.profiles.find(x => x.email !== email && aliases(x.short_name).includes(a)); if (u) return [a, u]; } return null; };
const nm = e => { if (!e) return '-'; if (e === 'system') return 'ระบบ (PM/CAL อัตโนมัติ)'; const p = D.profiles.find(x => x.email === e); return p?.full_name || String(e).split('@')[0]; };
const pill = s => `<span class="pill ${SCLS[s] || ''}">${esc(SL[s] || s)}</span>`;
const role = () => S.me?.role || 'member';
// ผู้ดูแลระบบ = ติ๊ก "ผู้ดูแลระบบ" (สิทธิ์ทุกอย่าง: ผู้ใช้ เครื่องจักร ตั้งค่า แก้/ลบใบงาน)
const isAdmin = () => !!S.me?.is_admin;
// งานของ Admin (บทบาท): รับงานจาก Foreman ไปแจ้งซ่อมในระบบภายนอก SAP / K2 และออก PO · ผู้ดูแลระบบทำแทนได้
const isSap = () => role() === 'admin' || isAdmin();
const is = (...rs) => rs.some(r => r === 'admin' ? isAdmin() : r === role());   // 'admin' ในที่นี้ = ผู้ดูแลระบบ
const roleText = u => (ROLES[u?.role] || u?.role || '') + (u?.is_admin ? ' + ผู้ดูแลระบบ' : '') + (u?.role === 'foreman_day' ? ' (' + (u.fd_type || 'สำรองทุกประเภท') + ')' : '');
// Foreman Day ตามประเภทเครื่อง: เครื่องทดสอบ → FD เครื่องทดสอบ, อื่นๆ (เครื่องจักร / Mold / อื่นๆ) → FD เครื่องจักร (ตรงกับ public.fd_for)
const fdTypeOf = no => M(no).machine_type === 'เครื่องทดสอบ' ? 'เครื่องทดสอบ' : 'เครื่องจักร';
const fdOfType = t => D.profiles.find(p => p.role === 'foreman_day' && p.active !== false && p.fd_type === t)?.email || null;
const fdFor = no => fdOfType(fdTypeOf(no));
// FD ทุกคนของประเภทนั้น (ไม่มี → FD สำรองที่ไม่ระบุประเภท) ตรงกับ public.fds_for
const fdsFor = no => { if (!no) return usersBy('foreman_day').map(p => p.email); const t = fdTypeOf(no), a = usersBy('foreman_day'); const x = a.filter(p => p.fd_type === t); return (x.length ? x : a.filter(p => !p.fd_type)).map(p => p.email); };
const canFD = no => isAdmin() || (role() === 'foreman_day' && (!S.me.fd_type || !no || S.me.fd_type === fdTypeOf(no)));
const canParts = () => isAdmin() || role() === 'foreman_day';   // แก้ทะเบียน / ปรับยอดอะไหล่
const PT = no => D.parts.find(x => x.part_no === no) || {};
// อุปกรณ์ประกอบ: เครื่อง/อุปกรณ์ที่ระบุว่าเป็นของเครื่องนี้ (v3.6 parent_machine)
const kidsOf = no => D.machines.filter(x => x.parent_machine === no);
const parentTag = m => m.parent_machine ? `<span class="sub">อุปกรณ์ของ <a href="?m=${encodeURIComponent(m.parent_machine)}" class="folio" data-scan="${esc(m.parent_machine)}">${esc(m.parent_machine)}</a></span>` : '';
const lowParts = () => D.parts.filter(x => x.active !== false && x.min_qty != null && Number(x.stock) <= Number(x.min_qty));
const qty = v => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const isFD = () => is('foreman_day', 'admin');
const canCreate = () => is('member', 'foreman_shift', 'foreman_day', 'admin') || role() === 'admin';
const canReport = () => canCreate() || role() === 'operator';   // ผู้ใช้เครื่องแจ้งซ่อมได้ (ใบงานไปรอ Foreman อนุมัติ)
// นอกเวลา Admin: 17:00–08:00 และเสาร์–อาทิตย์ (ตรงกับ public.night_now)
const nightNow = () => { const d = new Date(), h = d.getHours(), w = d.getDay(); return h >= 17 || h < 8 || w === 0 || w === 6; };
const canNightApprove = q => q.status === 'pending_fd' && q.job_type !== 'purchase' && q.urgency === 'High' && nightNow() && (role() === 'foreman_shift' || canFD(q.machine_no));
const activeUsers = () => D.profiles.filter(p => p.active !== false);
const usersBy = (...rs) => activeUsers().filter(p => rs.includes(p.role));
const memoApprovers = () => activeUsers().filter(p => p.memo_approver);
const addMonths = (d, n) => { const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + Number(n), 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(dd, last)); return t.toISOString().slice(0, 10); };
function toast(t) { $$('.toast').forEach(x => x.remove()); const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 3000); }
function fail(e) { console.error(e); toast('ผิดพลาด: ' + (e?.message || e)); }
const domainOk = e => new RegExp('^[^@\\s]+@' + C.ALLOWED_DOMAIN.replace('.', '\\.') + '$', 'i').test(e);
const opts = (arr, sel) => arr.map(v => `<option ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(v)}</option>`).join('');
const userOpts = (list, sel, blank) => (blank ? `<option value="">${blank}</option>` : '') + list.map(u => `<option value="${esc(u.email)}" ${u.email === sel ? 'selected' : ''}>${esc(u.full_name || u.email)} · ${esc(roleText(u))}</option>`).join('');
function jobType(q) {
  if (q.job_type === 'normal') return 'Normal · ' + (q.repair_unit || '-');
  if (q.job_type === 'special') return 'Special';
  if (q.job_type === 'pmcal') return (q.pmcal_kind || 'PM/CAL') + (q.in_house ? ' (ทำเอง)' : ' (Special)');
  if (q.job_type === 'purchase') return 'คำขอซื้อ';
  if (q.job_type === 'self_fix') return 'แก้ไขเอง';
  return 'รอพิจารณา';
}

/* ---------- who acts next ---------- */
function owner(q) {
  switch (q.status) {
    case 'pending_fd': case 'ext_repair': { const f = fdsFor(q.machine_no), adm = q.status === 'ext_repair' && !q.external_ref ? ['admin'] : []; return f.length ? { roles: adm, emails: f } : { roles: ['foreman_day', ...adm], emails: [] }; }
    case 'returned': return { roles: [], emails: [q.reporter] };
    case 'wait_admin': return { roles: ['admin'], emails: [] };
    case 'quotation': case 'memo_rejected': return { roles: [], emails: [q.assignee] };
    case 'memo_approval': return { roles: [], emails: [q.memo_approvers[q.memo_step]] };
    case 'po_vendor': return { roles: q.po_no ? [] : ['admin'], emails: [q.assignee] };
    default: return { roles: [], emails: [] };
  }
}
const ownerText = q => { const o = owner(q); return [...o.roles.map(r => ROLES[r]), ...o.emails.filter(Boolean).map(nm)].join(' + ') || '-'; };
const isMine = q => { const o = owner(q); return o.emails.includes(S.me.email) || o.roles.includes(role()) || (o.roles.includes('admin') && isAdmin() && !hasSapDesk()); };
// มีคนบทบาท Admin หรือยัง (ถ้ายังไม่มี งาน SAP / K2 และ PO ขึ้นในงานของผู้ดูแลระบบแทน)
const hasSapDesk = () => D.profiles.some(p => p.role === 'admin' && p.active !== false);

/* ---------- data ---------- */
// Supabase ส่งครั้งละไม่เกิน 1,000 แถว: อ่านต่อจนครบ (ไม่งั้นประวัติ / ไฟล์สำรองจะขาดโดยไม่รู้ตัว)
async function pageAll(t, f = q => q, sel = '*') {
  const out = []; let last = null;
  for (;;) {
    let q = f(sb.from(t).select(sel)).order('id', { ascending: false }); if (last != null) q = q.lt('id', last);
    const { data, error } = await q; if (error) return { data: null, error };
    out.push(...data); if (data.length < 1000) return { data: out, error: null };
    last = data[data.length - 1].id;
  }
}
const byAt = k => (a, b) => a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0;
// quick = รีเฟรชอัตโนมัติ: อ่านผลตรวจใหม่เฉพาะ 2 วันล่าสุด ที่เหลือใช้ของเดิม
async function loadAll(quick) {
  const [m, r, p, d] = await Promise.all([
    sb.from('machines').select('*').order('machine_no'),
    pageAll('requests'),
    sb.from('app_users').select('*').order('email'),
    sb.from('documents').select('*').order('created_at', { ascending: false })
  ]);
  for (const x of [m, r, p, d]) if (x.error) throw x.error;
  D.machines = m.data; D.requests = r.data.sort((a, b) => byAt('created_at')(b, a)); D.docs = d.data;
  D.profiles = p.data;
  // คลังอะไหล่ + Vendor (v3.6) — ถ้ายังไม่ได้รัน SQL ให้เป็นรายการว่าง
  const [sp, vd] = await Promise.all([sb.from('spare_parts').select('*').order('part_no'), sb.from('vendors').select('*').order('name')]);
  D.parts = sp.error ? [] : sp.data; D.vendors = vd.error ? [] : vd.data; D.hasParts = !sp.error;
  // รูปเครื่องจักร (ถ้ายังไม่ได้รัน install.sql รุ่นใหม่ ให้เป็นรายการว่าง)
  const mp = await sb.from('machine_photos').select('*').order('created_at'); D.mphotos = mp.error ? [] : mp.data; D.hasMPhotos = !mp.error;
  // ตรวจก่อนใช้งานประจำวัน: แบบฟอร์ม + ผลตรวจ 60 วันล่าสุด
  const ct = await sb.from('checklist_templates').select('*').order('name'); D.hasChecklist = !ct.error; D.ckTpl = ct.error ? [] : ct.data;
  try { const pa = await sb.rpc('pmcal_auto_on'); D.pmAuto = pa.error ? null : pa.data !== false; } catch (e) { D.pmAuto = null; }
  const cl = await sb.from('cal_results').select('*').order('cal_date', { ascending: false }).order('id', { ascending: false }); D.hasCal = !cl.error; D.cal = cl.error ? [] : cl.data;
  const fg = await sb.from('fix_guides').select('*').order('title'); D.hasGuides = !fg.error; D.guides = fg.error ? [] : fg.data;
  // สถานะเครื่อง · จองเครื่อง · ส่งต่อกะ · สัญญา · งบ · ประเมินผู้ซ่อม
  const d30 = new Date(Date.now() - 30 * 864e5).toISOString(), op = !S.me || S.me.role === 'operator', none = { data: [] };
  const [ms, bk, sn, ct2, bg, vr] = await Promise.all([sb.rpc('machine_states'), sb.from('bookings').select('*').gte('end_at', new Date(bkMin() + 'T00:00').toISOString()).order('start_at'), sb.from('shift_notes').select('*').gte('shift_date', d30.slice(0, 10)).order('created_at', { ascending: false }),
    op ? none : sb.from('contracts').select('*').order('end_date'), op ? none : sb.from('budgets').select('*'), op ? none : sb.from('vendor_reviews').select('*')]);
  const [cw, ck2] = await Promise.all([sb.from('crew').select('*').order('name'), sb.from('crew_skills').select('*')]); D.hasCrew = !cw.error && !ck2.error; D.crew = cw.data || []; D.skills = ck2.data || [];
  const [ks, kt, kv] = await Promise.all([sb.from('crew_skip').select('*'), sb.from('crew_tasks').select('*').order('name'), sb.from('crew_task_skills').select('*')]); D.hasTasks = !ks.error && !kt.error && !kv.error; D.skWho = new Map((ks.data || []).map(x => [x.machine_no, { staff: !!x.staff, helper: !!x.helper }])); D.tasks = kt.data || [];
  D.skills = [...D.skills, ...(kv.data || []).map(x => ({ ...x, machine_no: 'task:' + x.task_id }))];   // งานอื่นใช้รหัส task:<id> แทนเลขเครื่อง
  D.hasOps = !ms.error && !bk.error; D.states = ms.error ? {} : ms.data || {}; D.bookings = bk.data || []; D.shifts = sn.data || []; D.contracts = ct2.data || []; D.budgets = bg.data || []; D.reviews = vr.data || [];
  const [dt, de] = op ? [{ error: 1 }, { error: 1 }] : await Promise.all([sb.from('duty_tasks').select('*').order('sort'), pageAll('duty_entries', q => q.gte('day', dutyMin()))]); D.hasDuty = !dt.error && !de.error && D.hasCrew; D.dutyT = dt.data || []; D.duty = de.data || [];
  const qr = await sb.from('qr_reports').select('*').order('created_at', { ascending: false }); D.hasQrRep = !qr.error; D.qrReps = qr.data || [];
  const fp = await sb.from('floor_plans').select('*').order('sort'); D.hasMap = !fp.error; D.plans = fp.error ? [] : fp.data;
  if (D.hasChecklist) {
    const inc = quick === true && D.ckLoaded === S.me?.email, from = ckAdd(todayIso(), inc ? -1 : -60);
    const [cr, ci] = await Promise.all([pageAll('checklist_runs', q => q.gte('run_date', from)), pageAll('checklist_idle', q => q.gte('run_date', ckAdd(todayIso(), -60)))]);
    if (!cr.error) { D.ckRuns = [...cr.data, ...(inc ? D.ckRuns.filter(r => r.run_date < from) : [])].sort((a, b) => byAt('created_at')(b, a)); D.ckLoaded = S.me?.email; } else if (!inc) D.ckRuns = [];
    D.hasIdle = !ci.error; D.ckIdle = ci.data || [];
  } else { D.ckRuns = []; D.ckIdle = []; D.hasIdle = false; }
  D.ckIx = null;
  // ประวัติทุกใบงาน (หน้า Flow / รายงาน) โหลดเมื่อเปิดหน้านั้นครั้งแรก แล้วรีเฟรชพร้อมข้อมูลอื่น
  if (D.logsAll) { const lg = await pageAll('request_logs', undefined, 'id, request_id, at, action, actor'); if (!lg.error) D.logsAll = lg.data.sort(byAt('at')); }
}
async function reload() {
  try {
    await loadAll();
    if (S.me) { const u = D.profiles.find(x => x.email === S.me.email && x.active !== false); if (!u) { await logout(); return renderLogin('สิทธิ์ใช้งานของคุณถูกนำออกแล้ว'); } S.me = u; }
    if (S.view === 'detail') return openDetail(S.sel, false);
    render();
  } catch (e) { fail(e); }
}
// ผู้แจ้งยืนยันหลังปิดงาน (ภายใน 14 วัน) · ยังไม่หาย = ระบบเปิดใบใหม่ให้ Foreman Day
const needConfirm = q => 'confirm' in q && !q.confirm && q.status === 'closed' && q.reporter === S.me.email && !['pmcal', 'purchase', 'self_fix'].includes(q.job_type) && Date.now() - new Date(q.updated_at) < 14 * 864e5;
const cfBtns = q => `<div class="btns"><button class="btn ok" data-cfok="${esc(q.id)}">ใช้ได้แล้ว</button><button class="btn bad" data-cfbad="${esc(q.id)}">ยังไม่หาย</button></div>`;
const confirmHome = () => { const rs = D.requests.filter(needConfirm); return rs.length ? `<section class="box cf-box"><h3>ซ่อมเสร็จแล้ว ช่วยยืนยันว่าเครื่องใช้ได้ (${rs.length})</h3>${rs.map(q => `<div class="cf-row"><button class="cf-t" data-open="${esc(q.id)}"><b>${esc(q.machine_no || '')} · ${esc(String(q.symptom || '').slice(0, 80))}</b><span class="sub">${esc(q.id)} · แก้ไข: ${esc(String(q.fix_detail || '-').slice(0, 80))}</span></button>${cfBtns(q)}</div>`).join('')}</section>` : ''; };
const confirmBox = q => needConfirm(q) ? `<section class="box cf-box"><h3>เครื่องใช้ได้แล้วหรือยัง</h3><p class="sub" style="margin-top:0">ลองใช้เครื่องก่อน แล้วยืนยันผล · ถ้ายังไม่หาย ระบบจะเปิดใบใหม่ให้ Foreman Day ทันที</p>${cfBtns(q)}</section>` : '';
const confirmText = q => q.confirm ? `<b class="${q.confirm === 'ok' ? 'u-Low' : 'u-Critical'}">${q.confirm === 'ok' ? 'ใช้ได้แล้ว' : 'ยังไม่หาย'}</b> · ${fd(q.confirm_at)}${q.confirm_note ? ' · ' + esc(q.confirm_note) : ''}` : '';
const jobLink = id => `<a href="#" class="folio" data-open="${esc(id)}">${esc(id)}</a>`;
async function sendConfirm(id, ok, note, down) {
  const { data, error } = await sb.rpc('confirm_fix', { p_id: id, p_ok: ok, p_note: note || null, p_down: !!down });
  if (error) { fail(error); return false; }
  toast(ok ? 'ขอบคุณครับ บันทึกแล้ว' : `เปิดใบใหม่ ${data} แล้ว รอ Foreman Day พิจารณา`);
  if (data) { closeModal(); await loadAll(); openDetail(data); } else await reload();
  return true;
}
function confirmBad(id) {
  const q = D.requests.find(x => x.id === id); if (!q) return;
  modal(`<h2>ยังไม่หาย: ${esc(q.machine_no || '')}</h2><p class="sub" style="margin-top:0">ระบบจะเปิดใบใหม่ต่อจาก ${esc(q.id)} ส่งให้ Foreman Day</p>
    <div class="field"><label for="cfNote">อาการที่ยังเหลือ *</label><textarea id="cfNote" class="inp" rows="3"></textarea></div>
    <label class="chk"><input type="checkbox" id="cfDown"> เครื่องหยุดใช้งาน</label>
    <div class="btns" style="margin-top:12px"><button class="btn bad" id="cfGo">ส่งให้ Foreman Day</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#cfGo').onclick = async () => { const n = $('#cfNote').value.trim(); if (!n) return toast('ใส่อาการที่ยังเหลือ'); $('#cfGo').disabled = true; if (!await sendConfirm(id, false, n, $('#cfDown').checked) && $('#cfGo')) $('#cfGo').disabled = false; };
}
// เครื่องที่ฉันเป็นผู้ดูแล (Responsibility) มีใบซ่อมค้าง ถึงแม้ยังไม่ใช่คิวของฉัน
// ทางลัดของ Admin: หลายใบแจ้งทีเดียว (ผู้ดูแลระบบเห็นเมื่อยังไม่มีคนบทบาท Admin)
function sapHome() {
  const n = role() === 'admin' || (isAdmin() && !hasSapDesk()) ? sapNew().length + sapNoRef().length : 0;
  return n ? `<button class="sq-home" data-nav="sap"><span><b>แจ้ง SAP / K2 ${n} ใบ</b><small>ส่งลง Excel และใส่เลขที่ใบแจ้งทีเดียว</small></span><i>เปิด</i></button>` : '';
}
const sentByMe = q => OPEN(q.status) && q.reporter === S.me.email && q.job_type !== 'pmcal';
// ใบที่ฉันแจ้ง: อยู่ขั้นไหน รอใคร (ใบที่ถึงคิวฉันเองอยู่ใน "สิ่งที่ต้องทำตอนนี้" แล้ว)
function reportedBox(t) {
  const seen = new Set(t.map(q => q.id)), rs = D.requests.filter(q => sentByMe(q) && !seen.has(q.id)); if (!rs.length) return '';
  return `<section class="box" id="hmSent"><h3>ใบที่ฉันแจ้ง (${rs.length})</h3>${rs.slice(0, 5).map(q => { const n = daysSince(q.created_at); return `<button class="hm-r" data-open="${esc(q.id)}"><span class="hm-t"><b>${q.machine_no ? esc(q.machine_no) + ' · ' : ''}${esc(String(q.symptom || '').slice(0, 80))}</b><small>รอ ${esc(ownerText(q))} · แจ้ง${n > 0 ? `มา ${n} วัน` : 'วันนี้'}</small></span><span class="hm-p">${pill(q.status)}${holdPill(q)}${dueBadge(q)}</span></button>`; }).join('')}${rs.length > 5 ? '<button class="btn ghost sm" id="hmSentAll">ดูทั้งหมด</button>' : ''}</section>`;
}
// PM / CAL ของเครื่องที่ฉันดูแล + นัด Vendor ของฉัน (60 วัน) · team = ใบที่ระบบยกระดับมาให้ Foreman Day / Manager ตาม
function myPlan(t) {
  const seen = new Set(t.map(q => q.id)), me = S.me.email, own = planList().filter(x => (x.days <= 60 || x.job) && !(x.job && !OPEN(x.job.status)) && (x.job?.assignee || x.m.responsibility) === me && !seen.has(x.job?.id)).map(x => ({ date: x.next, days: x.days, title: `${x.kind} ${x.m.machine_no}`, sub: x.m.machine_name || '', open: x.job?.id, scan: x.m.machine_no }));
  D.requests.filter(q => OPEN(q.status) && q.vendor_date && q.vendor_date >= todayIso() && [q.assignee, q.reporter].includes(me)).forEach(q => own.push({ date: q.vendor_date, days: daysLeft(q.vendor_date), title: `นัด Vendor ${q.machine_no || ''}`.trim(), sub: q.vendor || q.symptom || '', open: q.id }));
  const mine = new Set(own.map(x => x.open).filter(Boolean));
  D.requests.filter(q => OPEN(q.status) && pmLater(q) && q.assignee === me && !mine.has(q.id)).forEach(q => { mine.add(q.id); own.push({ date: q.due_date, days: daysLeft(q.due_date), title: `${q.pmcal_kind} ${q.machine_no}`, sub: M(q.machine_no).machine_name || '', open: q.id }); });
  return { own: own.sort((a, b) => a.date.localeCompare(b.date)), team: myReminders().filter(q => !seen.has(q.id) && !mine.has(q.id)).map(q => ({ date: q.due_date, days: daysLeft(q.due_date), title: `${q.pmcal_kind} ${q.machine_no}`, sub: nm(q.assignee), open: q.id })).sort((a, b) => a.date.localeCompare(b.date)) };
}
const whenText = d => d < 0 ? `เกิน ${-d} วัน` : d === 0 ? 'วันนี้' : d === 1 ? 'พรุ่งนี้' : `อีก ${d} วัน`;
const planRow = x => `<button class="hm-r" ${x.open ? `data-open="${esc(x.open)}"` : `data-scan="${esc(x.scan)}"`}><span class="hm-t"><b>${esc(x.title)}</b><small>${esc(x.sub)}</small></span><span class="hm-p"><span class="pill ${x.days < 0 ? 's-rej' : x.days <= 30 ? 's-wait' : 's-queue'}">${whenText(x.days)}</span><small>${dmy(x.date)}</small></span></button>`;
function planHome({ own, team }) {
  const sec = (l, h, id) => l.length ? `<h3>${h} (${l.length})</h3>${l.slice(0, 5).map(planRow).join('')}${l.length > 5 ? `<button class="btn ghost sm" ${id}>ดูทั้งหมด</button>` : ''}` : '';
  return own.length || team.length ? `<section class="box" id="hmPlan">${sec(own, own.some(x => x.title.startsWith('นัด')) ? 'PM / CAL และนัดของฉัน' : 'PM / CAL ของฉัน', 'id="hmPlanAll"')}${sec(team, 'PM / CAL ของทีมที่ต้องตาม', 'data-nav="cal"')}</section>` : '';
}
const reviewHome = () => { const w = reviewMine(); return w.length ? `<section class="box" id="hmRev"><h3>รอฉันประเมินผู้ซ่อม (${w.length})</h3>${w.slice(0, 3).map(q => `<div class="hm-r"><span class="hm-t"><b>${esc(targetOf(q))}</b><small>${q.machine_no ? esc(q.machine_no) + ' · ' : ''}${esc(String(q.symptom || '').slice(0, 60))}</small></span><button class="btn ghost sm" data-review="${esc(q.id)}">ประเมิน</button></div>`).join('')}${w.length > 3 ? '<button class="btn ghost sm" data-nav="vscore">ดูทั้งหมด</button>' : ''}</section>` : ''; };
const partsHome = () => { const l = D.hasParts && canParts() ? lowParts() : []; return l.length ? `<section class="box" id="hmParts"><h3>อะไหล่ต่ำกว่า Min (${l.length})</h3>${l.slice(0, 5).map(x => `<button class="hm-r" data-nav="parts"><span class="hm-t"><b>${esc(x.name || x.part_no)}</b><small>${esc(x.part_no)}</small></span><span class="hm-p"><span class="pill ${Number(x.stock) > 0 ? 's-wait' : 's-rej'}">เหลือ ${qty(x.stock)}</span><small>Min ${qty(x.min_qty)}</small></span></button>`).join('')}${l.length > 5 ? '<button class="btn ghost sm" data-nav="parts">ดูทั้งหมด</button>' : ''}</section>` : ''; };
function myMachBox() {
  const mine = new Set(myTasks().map(q => q.id)), rs = D.requests.filter(q => OPEN(q.status) && !['pmcal', 'purchase'].includes(q.job_type) && q.machine_no && M(q.machine_no).responsibility === S.me.email && !mine.has(q.id) && !sentByMe(q)).sort((a, b) => !!b.machine_down - !!a.machine_down);
  return rs.length ? `<section class="box mm-box"><h3>เครื่องที่คุณดูแล มีงานซ่อมค้าง (${rs.length})</h3><div class="jobs">${rs.map(jobCard).join('')}</div></section>` : '';
}
// MEMO ที่ถึงคิวฉันอนุมัติ: ขึ้นบนสุดของหน้าภาพรวม (หน้าแรกของ Manager)
function memoBox() {
  const rs = D.requests.filter(q => q.status === 'memo_approval' && q.memo_approvers[q.memo_step] === S.me.email);
  return rs.length ? `<section class="box cf-box memo-box noprint"><h3>MEMO รอคุณอนุมัติ (${rs.length})</h3>${rs.map(q => `<div class="cf-row"><div class="cf-t"><b>${q.machine_no ? esc(q.machine_no) + ' · ' : ''}${esc(String(q.symptom || '').slice(0, 80))}</b><span class="sub">${esc(q.memo_no || q.id)}${q.vendor ? ' · ' + esc(q.vendor) : ''}${q.quotation_amount != null ? ` · <b>${money(q.quotation_amount)}</b>` : ''}</span></div><div class="btns"><button class="btn" data-open="${esc(q.id)}" data-goact="1">พิจารณา MEMO</button></div></div>`).join('')}</section>` : '';
}
const addLog = (id, action) => sb.from('request_logs').insert({ request_id: id, action, actor: S.me.email });

// งานของฉัน = เฉพาะใบงานที่รอให้ฉันดำเนินการ (Admin ดูทั้งหมดได้ที่หน้าใบงาน)
// นอกเวลา Admin งาน High ที่รออนุมัติเป็นงานของ Foreman Shift ด้วย
// ใบ PM / CAL ที่ยังไม่เริ่มและเหลือเกิน 30 วัน ยังไม่นับเป็นงานตอนนี้ (อยู่ในกล่อง PM / CAL ของฉัน)
const pmLater = q => q.job_type === 'pmcal' && !q.action_at && !!q.due_date && daysLeft(q.due_date) > 30;
const pmLate = q => q.job_type === 'pmcal' && !!q.due_date && daysLeft(q.due_date) < 0;
function myTasks() { return D.requests.filter(q => OPEN(q.status) && !pmLater(q) && (isMine(q) || (role() === 'foreman_shift' && canNightApprove(q)))); }
function planList() {
  const out = [], today = new Date(); today.setHours(0, 0, 0, 0);
  for (const m of D.machines) {
    if (m.status === 'Inactive') continue;
    for (const [kind, last, iv] of [['PM', m.pm_last_date, m.pm_interval_month], ['CAL', m.cal_last_date, m.cal_interval_month]]) {
      if (!last || !iv) continue;
      const next = addMonths(last, iv);
      out.push({ m, kind, last, iv, next, days: daysLeft(next), job: D.requests.find(q => q.job_type === 'pmcal' && q.machine_no === m.machine_no && q.pmcal_kind === kind && q.due_date === next && q.status !== 'cancelled') });
    }
  }
  return out.sort((a, b) => a.days - b.days);
}
// ตัวกรองแผน PM/CAL: คำค้น (เครื่อง/ชื่อ/Location/ผู้รับผิดชอบ) · ประเภท · ผู้รับผิดชอบ (ใช้ทั้งมุมมองรายการ สัปดาห์ เดือน)
function calMatch(x) {
  if (S.calKind && x.kind !== S.calKind) return false;
  if (S.calWho && (x.m.responsibility || '') !== (S.calWho === '-' ? '' : S.calWho)) return false;
  if (!S.calQ) return true;
  return seek([x.m.machine_no, x.m.machine_name, x.m.location, x.kind, x.m.responsibility, nm(x.m.responsibility), ...(x.m.former_nos || [])].join(' '), S.calQ);
}
const CAL_ST = [['all', 'ทั้งหมด', () => true], ['late', 'เกินกำหนด', x => x.days < 0], ['d30', 'ครบใน 30 วัน', x => x.days >= 0 && x.days <= 30], ['d90', 'ครบใน 90 วัน', x => x.days >= 0 && x.days <= 90]];
function calFilterBar(all, withSt) {
  const base = all.filter(calMatch), who = [...new Set(all.map(x => x.m.responsibility || ''))].sort((a, b) => nm(a).localeCompare(nm(b), 'th'));
  const on = !!(S.calQ || S.calKind || S.calWho || (withSt && (S.calSt || 'all') !== 'all'));
  return `<div class="fbar cal-f">${withSt ? CAL_ST.map(([k, l, f]) => `<button class="chip ${(S.calSt || 'all') === k ? 'on' : ''}" data-calst="${k}">${l} <span class="sub">${base.filter(f).length}</span></button>`).join('') : ''}
    <div class="sp"></div>
    <label class="sr" for="calKind">ประเภท</label><select id="calKind" class="inp"><option value="">PM + CAL</option>${['PM', 'CAL'].map(k => `<option ${S.calKind === k ? 'selected' : ''}>${k}</option>`).join('')}</select>
    <label class="sr" for="calWho">ผู้รับผิดชอบ</label><select id="calWho" class="inp"><option value="">ผู้รับผิดชอบทุกคน</option>${who.map(e => `<option value="${esc(e || '-')}" ${S.calWho === (e || '-') ? 'selected' : ''}>${e ? esc(nm(e)) : '— ยังไม่ระบุ —'}</option>`).join('')}</select>
    <label class="sr" for="calq">ค้นหาแผน PM / CAL</label><input id="calq" class="search" placeholder="ค้นหาเครื่อง / ชื่อ / Location / ผู้รับผิดชอบ" value="${esc(S.calQ || '')}">
    ${on ? '<button class="btn ghost sm" id="calClr">ล้างตัวกรอง</button>' : ''}</div>`;
}
const daysLeft = due => { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((new Date(due + 'T00:00:00') - t) / 864e5); };
const tierOf = d => d <= 30 ? 3 : d <= 60 ? 2 : 1;
function myReminders() {
  return D.requests.filter(q => q.job_type === 'pmcal' && !q.action_at && OPEN(q.status) && q.due_date).filter(q => {
    const t = tierOf(daysLeft(q.due_date));
    const fdOk = fdsFor(q.machine_no).includes(S.me.email);
    return isAdmin() || q.assignee === S.me.email || (t >= 2 && fdOk) || (t >= 3 && role() === 'manager');
  });
}

/* ---------- files ---------- */
function shrink(file, max = 1280) {
  return new Promise(res => {
    const r = new FileReader();
    r.onload = () => { const img = new Image(); img.onload = () => { const s = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); c.toBlob(b => res(b), 'image/jpeg', 0.82); }; img.onerror = () => res(null); img.src = r.result; };
    r.readAsDataURL(file);
  });
}
async function uploadFiles(prefix, kind, files, max) {
  const out = [];
  for (const [i, f] of [...(files || [])].entries()) {
    const isImg = /^image\//.test(f.type);
    const body = isImg ? (await shrink(f, max)) || f : f;
    const name = isImg ? f.name.replace(/\.[^.]+$/, '') + '.jpg' : f.name;
    const path = `${prefix}/${kind}-${Date.now()}-${i}-${name.replace(/[^\w.\-]+/g, '_')}`;
    const { error } = await sb.storage.from('request-photos').upload(path, body, { contentType: isImg ? 'image/jpeg' : (f.type || 'application/octet-stream') });
    if (error) throw error;
    out.push({ kind, name, path, by: S.me.email, at: new Date().toISOString() });
  }
  return out;
}
const filesOf = id => $('#' + id)?.files || [];

/* =================== LOGIN (Microsoft 365 ผ่าน Supabase Auth) =================== */
async function logout(restart = true) {
  S.me = null; try { await sb.auth.signOut(); } catch (e) {}
  try { localStorage.removeItem(TRIAL_KEY); if (restart) localStorage.removeItem(WH_KEY); } catch (e) {}   // กดออก = ออกทั้งสองเว็บ (เครื่องที่ใช้ร่วมกัน)
  if (TRIAL_USER && restart) { location.replace(backUrl()); await new Promise(() => {}); }   // โหลดหน้าใหม่เพื่อล้าง header ของผู้ใช้เดิม
}
const backUrl = () => location.origin + location.pathname;
function urlAuthError() {
  const h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search);
  const e = h.get('error_description') || q.get('error_description') || h.get('error') || q.get('error');
  if (e) try { history.replaceState(null, '', location.pathname); } catch (x) {}
  if (!e) return '';
  return /domain|@/i.test(e) ? 'ใช้ได้เฉพาะบัญชี @' + C.ALLOWED_DOMAIN : 'เข้าสู่ระบบไม่สำเร็จ: ' + e.replace(/\+/g, ' ');
}
function renderLogin(msg = '') {
  $('#actbar')?.remove(); document.body.classList.remove('has-actbar', 'view-detail');
  const otp = !!C.EMAIL_OTP;
  $('#app').innerHTML = `<div class="login"><div class="login-card">
    <div class="login-band">เข้าสู่ระบบ</div>
    <div class="k2logo">${LOGO}<span>CAPD <b>MAINTENANCE</b></span></div>
    <p class="sub" style="margin:0">${esc(C.ORG)} · ระบบแจ้งซ่อมและบำรุงรักษา</p>
    ${msg ? `<div class="err">${esc(msg)}</div>` : ''}
    <button class="btn ms" id="bMs" type="button"><svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true"><rect x="1" y="1" width="9" height="9" fill="#f25022"/><rect x="11" y="1" width="9" height="9" fill="#7fba00"/><rect x="1" y="11" width="9" height="9" fill="#00a4ef"/><rect x="11" y="11" width="9" height="9" fill="#ffb900"/></svg> เข้าสู่ระบบด้วย Microsoft 365 (@${esc(C.ALLOWED_DOMAIN)})</button>
    ${otp ? `<div class="or"><span>หรือ รับรหัสทางอีเมล</span></div>
    <form id="fOtp" style="display:flex;flex-direction:column;gap:10px">
      <div class="field"><label for="enEmail">อีเมลบริษัท</label><input id="enEmail" class="inp" type="email" autocomplete="email" placeholder="name@${esc(C.ALLOWED_DOMAIN)}" required></div>
      <div class="field" id="otpBox" hidden><label for="enCode">รหัสจากอีเมล</label><input id="enCode" class="inp" inputmode="numeric" autocomplete="one-time-code" maxlength="10"></div>
      <button class="btn ghost" type="submit" id="bOtp">ส่งรหัสไปที่อีเมล</button>
    </form>` : ''}
    ${C.TRIAL_LOGIN ? `<div class="or"><span>โหมดทดลอง · กรอกอีเมลอย่างเดียว</span></div>
    <form id="fTrial" style="display:flex;flex-direction:column;gap:10px">
      <div class="field"><label for="trEmail">อีเมลบริษัท</label><input id="trEmail" class="inp" type="email" autocomplete="email" placeholder="name@${esc(C.ALLOWED_DOMAIN)}" required></div>
      <button class="btn" type="submit">เข้าสู่ระบบ (ทดลอง)</button>
    </form>` : ''}
    <p class="sub" style="margin:0">ใช้บัญชีอีเมลบริษัทที่ผู้ดูแลระบบเพิ่มไว้เท่านั้น · ยังไม่มีสิทธิ์? ติดต่อผู้ดูแลระบบ</p>
  </div></div>`;
  $('#bMs').onclick = async () => {
    $('#bMs').disabled = true;
    const { error } = await sb.auth.signInWithOAuth({ provider: 'azure', options: { scopes: 'openid email profile', redirectTo: backUrl() } });
    if (error) { $('#bMs').disabled = false; renderLogin('เปิดหน้า Microsoft ไม่ได้: ' + error.message); }
  };
  const ft = $('#fTrial');
  if (ft) ft.onsubmit = e => {
    e.preventDefault();
    const em = $('#trEmail').value.trim().toLowerCase();
    if (!domainOk(em)) return renderLogin('ใช้ได้เฉพาะอีเมล @' + C.ALLOWED_DOMAIN);
    try { localStorage.setItem(TRIAL_KEY, em); } catch (x) { return renderLogin('เบราว์เซอร์นี้บันทึกข้อมูลไม่ได้ ลองปิดโหมดไม่ระบุตัวตน'); }
    location.replace(backUrl() + location.search);
  };
  const f = $('#fOtp');
  if (f) f.onsubmit = async e => {
    e.preventDefault();
    const em = $('#enEmail').value.trim().toLowerCase();
    if (!domainOk(em)) return renderLogin('ใช้ได้เฉพาะอีเมล @' + C.ALLOWED_DOMAIN);
    $('#bOtp').disabled = true;
    if ($('#otpBox').hidden) {
      const { error } = await sb.auth.signInWithOtp({ email: em, options: { shouldCreateUser: true, emailRedirectTo: backUrl() } });
      $('#bOtp').disabled = false;
      if (error) return toast('ส่งรหัสไม่สำเร็จ: ' + error.message);
      $('#otpBox').hidden = false; $('#enEmail').readOnly = true; $('#bOtp').textContent = 'ยืนยันรหัส'; $('#enCode').focus(); toast('ส่งรหัสไปที่ ' + em + ' แล้ว');
    } else {
      const { error } = await sb.auth.verifyOtp({ email: em, token: $('#enCode').value.trim(), type: 'email' });
      $('#bOtp').disabled = false;
      if (error) return toast('รหัสไม่ถูกต้องหรือหมดอายุ');
    }
  };
}
let entering = false;
async function enter(session) {
  if (entering || (S.me && S.me.email === (session.user.email || '').toLowerCase())) return;
  entering = true;
  try {
    const em = (session.user.email || '').toLowerCase();
    if (!domainOk(em)) { await logout(false); return renderLogin('ใช้ได้เฉพาะบัญชี @' + C.ALLOWED_DOMAIN + (em ? ' (คุณเข้าด้วย ' + em + ')' : '')); }
    try { await loadAll(); } catch (e) { return renderLogin('เชื่อมต่อฐานข้อมูลไม่ได้: ' + (e.message || e)); }
    const u = D.profiles.find(x => x.email === em && x.active !== false);
    if (!u) { await logout(false); return renderLogin(FROM_WH && em === TRIAL_USER ? em + ' เข้าเว็บคลัง RM/FG ได้ แต่ยังไม่มีสิทธิ์ในเว็บซ่อมบำรุง ให้ผู้ดูแลเพิ่มอีเมลนี้ หรือใช้อีเมลอื่น' : 'บัญชี ' + em + ' ยังไม่มีสิทธิ์ใช้งาน กรุณาติดต่อผู้ดูแลระบบ'); }
    S.me = u;
    if (FROM_WH && em === TRIAL_USER) try { localStorage.setItem(TRIAL_KEY, em); } catch (e) {}
    await afterLogin();
  } finally { entering = false; }
}

/* =================== SHELL =================== */
// สีประจำหมวด (style.css: --c-…) · เมนู ปุ่มลัด และแถบล่างใช้สีเดียวกัน
const CAT_OF = { dash: 'over', home: 'work', new: 'work', shift: 'work', duty: 'work', approve: 'work', list: 'work', cal: 'plan', checks: 'plan', map: 'plan', booking: 'plan', parts: 'stock', vendors: 'stock', vscore: 'stock', contracts: 'stock', machine: 'master', crew: 'master', guides: 'master', docs: 'master', admin: 'master', report: 'report', repeat: 'report', budget: 'report' };
// หัวข้อเมนูที่รวมหลายหน้า: [view, ชื่อแท็บ, มีให้ใช้ไหม, ตัวเลข] · หน้าแรกที่ใช้ได้เป็นตัวแทนในเมนู
const GROUPS = () => ({
  list: [['list', 'ทั้งหมด', true], ['sap', 'แจ้ง SAP / K2', isSap(), isSap() ? sapNew().length + sapNoRef().length : 0]],
  duty: [['duty', 'ตารางกะ', D.hasDuty], ['shift', 'ส่งต่อกะ', D.hasOps, shiftNew().length]],
  checks: [['checks', 'ตรวจเครื่อง', D.hasChecklist, isFD() ? ckNgToday() : 0], ['map', 'แผนผัง', D.hasMap]],
  vendors: [['vendors', 'Vendor', D.hasParts], ['vscore', 'ประเมินผู้ซ่อม', D.hasOps, reviewMine().length], ['contracts', 'ประกัน / สัญญา', D.hasOps, canPlan() ? contractSoon().length : 0]],
  guides: [['guides', 'คู่มือแก้เอง', D.hasGuides, canGuide() ? (D.guides || []).filter(g => g.status === 'draft').length : 0], ['docs', 'คลังเอกสาร', true]],
  report: [['report', 'สรุป', true], ['repeat', 'เครื่องเสียซ้ำ', true, repeatList().length], ['budget', 'งบประมาณ', D.hasOps]]
});
const GRP_OF = { list: 'list', sap: 'list', duty: 'duty', shift: 'duty', checks: 'checks', map: 'checks', vendors: 'vendors', vscore: 'vendors', contracts: 'vendors', guides: 'guides', docs: 'guides', report: 'report', repeat: 'report', budget: 'report' };
const grpItem = (g, label, desc) => { const l = GROUPS()[g].filter(x => x[2]); return l.length ? [l[0][0], label, desc, l.reduce((a, x) => a + (x[3] || 0), 0), l[0][0] === 'checks' ? 'ck:today' : ''] : null; };
// แท็บบนหัวหน้าเพจของหัวข้อที่รวมไว้ (หน้าตรวจเครื่องมีแท็บของตัวเองอยู่แล้ว: ใส่แผนผังไว้ในแถวเดียวกัน)
function grpTabs() {
  const g = GRP_OF[S.view]; if (!g || isOp()) return '';
  const l = GROUPS()[g].filter(x => x[2]); if (l.length < 2 || S.view === 'checks') return '';
  const bt = (v, t, n, tab) => `<button role="tab" data-nav="${v}"${tab ? ` data-navtab="ck:${tab}"` : ''} class="${S.view === v ? 'on' : ''}" aria-selected="${S.view === v}">${t}${n ? ` <span class="tn">${n}</span>` : ''}</button>`;
  return `<div class="tabs grp-tabs" role="tablist">${S.view === 'map' ? bt('checks', 'วันนี้', ckLeftToday().length, 'today') + bt('map', 'แผนผัง') + bt('checks', 'สรุป', 0, 'sum') + bt('checks', 'ประวัติ 60 วัน', 0, 'hist') + bt('checks', 'แบบฟอร์ม', (D.ckTpl || []).length, 'forms') : l.map(([v, t, , n]) => bt(v, t, n)).join('')}</div>`;
}
const itKey = it => isOp() ? it[0] : GRP_OF[it[0]] || it[0];
const itIcon = it => IC[it[0] === 'home' && isOp() ? 'house' : itKey(it)] || '';
// เมนูหลัก 5 หมวด (แถบบนคอม · แถบล่างมือถือ) · item: [view, ชื่อ, คำอธิบาย, ตัวเลข, แท็บ 'group:key']
const isAppr = q => (q.status === 'pending_fd' && canFD(q.machine_no)) || (q.status === 'memo_approval' && q.memo_approvers[q.memo_step] === S.me.email);
const apprCount = () => D.requests.filter(isAppr).length;
function cats() {
  if (isOp()) return [['op', 'ตรวจเครื่อง', [['home', 'หน้าหลัก', 'เครื่องที่ต้องตรวจวันนี้'], ...(D.hasMap ? [['map', 'แผนผังเครื่อง', 'จุดที่ยังไม่ตรวจ']] : []), ...(D.hasOps ? [['booking', 'จองเครื่อง', 'ดูคิวและจอง'], ['shift', 'ส่งต่อกะ', 'เรื่องที่กะก่อนฝากไว้', shiftNew().length]] : []), ...(D.hasCrew ? [['crew', 'ทักษะทีมงาน', 'Skill Matrix · ใครใช้เครื่องไหนได้']] : [])]]];
  const ck = D.hasChecklist;
  return [
    ['over', 'ภาพรวม', [['dash', 'ภาพรวม', 'สถานะเครื่อง · งานซ่อม · PM / CAL']]],
    ['work', 'งานซ่อม', [['home', 'งานของฉัน', 'สิ่งที่ต้องทำตอนนี้', myTasks().length], canReport() ? ['new', 'แจ้งซ่อม', 'เปิดใบงานใหม่'] : null, D.hasDuty ? grpItem('duty', 'งานกะ', 'ตารางกะ · ส่งต่อกะ').map((x, i) => i === 0 && shiftNew().length ? 'shift' : x) : grpItem('duty', 'ส่งต่อกะ', 'เรื่องที่กะก่อนฝากไว้'), ['approve', 'รออนุมัติ', 'ใบงานรอ Foreman Day · MEMO', apprCount()], ['list', 'ใบงานทั้งหมด', 'ค้นหา · กรอง · Export Excel']]],
    ['plan', 'แผนบำรุงรักษา', [['cal', 'แผน PM / CAL', 'ปฏิทิน · พิมพ์ Tag · แผนรายปี', myReminders().length], grpItem('checks', ck ? 'ตรวจเครื่องประจำวัน' : 'แผนผังเครื่อง', 'Checklist ก่อนใช้งาน · แผนผัง · แบบฟอร์ม'), D.hasOps ? ['booking', 'จองเครื่อง', 'คิวใช้เครื่อง'] : null]],
    ['stock', 'อะไหล่และจัดซื้อ', [['parts', 'คลังอะไหล่', 'เบิก · ขอซื้อ · ต่ำกว่า Min', canParts() ? lowParts().length : 0], grpItem('vendors', 'ผู้ขายและสัญญา', 'Vendor · ประเมินผู้ซ่อม · ประกัน / สัญญา')]],
    ['master', 'ข้อมูลหลัก', [['machine', 'เครื่องจักร', 'Machine Master · QR · นำเข้า Excel'], D.hasCrew ? ['crew', 'ทักษะทีมงาน', 'Skill Matrix · ใครใช้เครื่องไหนได้'] : null, grpItem('guides', D.hasGuides ? 'คู่มือและเอกสาร' : 'คลังเอกสาร', 'คู่มือแก้เอง · WI · Certificate · เอกสารแนบ'), isAdmin() ? ['admin', 'ผู้ใช้และสิทธิ์', 'บทบาท · ชื่อย่อ · ผู้อนุมัติ'] : null]],
    ['report', 'รายงาน', [grpItem('report', 'รายงาน', 'MTTR · Downtime · เครื่องเสียซ้ำ · งบประมาณ')]]
  ].map(([k, l, it]) => [k, l, it.filter(Boolean)]);
}
const itemOn = it => S.view === it[0] || (!isOp() && !!GRP_OF[S.view] && GRP_OF[S.view] === itKey(it));
// หมวดของหน้าปัจจุบัน (ใบงาน/Flow อยู่ใต้งานซ่อม · Dashboard เครื่องอยู่ใต้ข้อมูลหลัก)
function curCat() {
  const v = { detail: 'list', flow: 'list', scan: 'machine' }[S.view], cs = cats();
  return cs.find(c => c[2].some(it => v ? it[0] === v : itemOn(it))) || cs[0];
}
// ใบเดียวกันอยู่ได้ทั้ง "งานของฉัน" และ "รออนุมัติ": นับครั้งเดียว
const catBadge = c => c[2].reduce((a, it) => a + (it[3] || 0), 0) - (c[0] === 'work' ? myTasks().filter(isAppr).length : 0);
// เมนูที่แต่ละบทบาทใช้บ่อย · ที่เหลืออยู่ใน "เมนูอื่นๆ" (ผู้ดูแลระบบเห็นครบ)
const MENU_MAIN = {
  member: ['home', 'new', 'duty', 'list', 'cal', 'checks', 'booking', 'parts', 'machine', 'guides'],
  foreman_shift: ['home', 'new', 'duty', 'list', 'checks', 'booking', 'parts', 'machine', 'crew'],
  foreman_day: ['dash', 'home', 'new', 'duty', 'approve', 'list', 'cal', 'checks', 'parts', 'machine', 'crew', 'report'],
  manager: ['dash', 'home', 'approve', 'list', 'cal', 'vendors', 'report'],
  admin: ['home', 'new', 'list', 'cal', 'parts', 'vendors', 'machine']
};
const isMain = it => isAdmin() || !MENU_MAIN[role()] || MENU_MAIN[role()].includes(itKey(it));
const menuSplit = cs => { const f = fn => cs.map(([k, l, it]) => [k, l, it.filter(fn)]).filter(c => c[2].length); return [f(isMain), f(it => !isMain(it))]; };
function sideMenu(cs) {
  const grp = gs => gs.map(c => `${c[0] === 'op' ? '' : `<p class="side-g">${c[1]}</p>`}${c[2].map(it => `<button ${navAttr(it)} class="sn ${itemOn(it) ? 'on' : ''}" title="${esc(it[2])}">${itIcon(it)}<span>${it[1]}</span>${it[3] ? `<i class="badge">${it[3]}</i>` : ''}</button>`).join('')}`).join('');
  const [a, b] = menuSplit(cs);
  return grp(a) + moreWrap(b, grp(b));
}
function moreWrap(b, html) {
  const its = b.flatMap(c => c[2]), n = its.reduce((x, it) => x + (it[3] || 0), 0);
  return its.length ? `<details class="side-more" ${S.moreMenu || its.some(itemOn) ? 'open' : ''}><summary>เมนูอื่นๆ <span class="sub">${its.length}</span>${n ? `<i class="badge">${n}</i>` : ''}</summary>${html}</details>` : '';
}
const navAttr = it => `data-hue="${CAT_OF[itKey(it)] || 'over'}" data-nav="${it[0]}"${it[4] ? ` data-navtab="${it[4]}"` : ''}`;
const CRUMBS = { sap: 'แจ้ง SAP / K2', crew: 'ทักษะทีมงาน', booking: 'จองเครื่อง', shift: 'ส่งต่อกะ', duty: 'ตารางกะ', vscore: 'ประเมินผู้ซ่อม', contracts: 'ประกัน / สัญญา', repeat: 'เครื่องเสียซ้ำ', budget: 'งบประมาณ', guides: 'คู่มือแก้เอง', map: 'แผนผังเครื่อง', checks: 'ตรวจเครื่องประจำวัน', vendors: 'Vendor', flow: 'Flow งาน', parts: 'คลังอะไหล่', home: 'หน้าหลัก', dash: 'ภาพรวม', new: 'แจ้งซ่อม / เปิดใบงาน', list: 'ใบงานทั้งหมด', approve: 'รออนุมัติ', machine: 'เครื่องจักร', cal: 'แผน PM / CAL', docs: 'คลังเอกสาร', report: 'รายงาน', admin: 'ผู้ใช้และสิทธิ์', detail: 'รายละเอียดใบงาน', scan: 'Dashboard เครื่องจักร' };
const navOn = k => S.view === k || (['detail', 'flow'].includes(S.view) && k === 'list') || (S.view === 'scan' && k === 'machine');
function render() {
  if (!S.me) return renderLogin();
  if (isOp() && !['home', 'scan', 'map', 'new', 'detail', 'booking', 'shift', 'crew'].includes(S.view)) S.view = 'home';
  dirty = false; lastSync = Date.now();
  const cc = curCat(), cs = cats();
  const sub = S.view === 'detail' ? S.sel : S.view === 'scan' ? S.scanNo : esc(roleText(S.me));
  const back = ['detail', 'scan'].includes(S.view), backTo = S.view === 'detail' ? 'list' : 'machine';
  const page = (cc[2].find(itemOn) || [])[1] || CRUMBS[S.view];
  const bmain = isOp() ? [] : [['home', 'งานซ่อม', IC.home, 'work'], ['cal', 'แผน PM', IC.cal, 'plan'], null, ['parts', 'อะไหล่', IC.parts, 'stock']];
  $('#app').innerHTML = `
  <div class="shell">
    <header class="topb">
      <div class="brand desk-only">${LOGO}<span>CAPD <b>Maintenance</b></span></div>
      <div class="tb-title">${back ? `<button class="iconbtn ghosty" data-nav="${backTo}" aria-label="กลับ">${IC.back}</button>` : `<span>${avatar(S.me.email)}</span>`}<div><b>${CRUMBS[S.view]}</b><small>${sub}</small></div></div>
      <label class="tb-search desk-only"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><span class="sr">ค้นหาเครื่องจักร</span><input id="tbSearch" placeholder="ค้นหาเลขเครื่อง / ชื่อเครื่อง" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="tbMf"><span class="mf-l" id="tbMf" role="listbox" hidden></span></label>
      <div class="sp"></div>
      ${TRIAL_USER ? '<span class="demo-flag" title="เข้าด้วยอีเมลอย่างเดียว ยังไม่ใช่ Login จริง">โหมดทดลอง</span>' : ''}
      ${canReport() && !isOp() ? `<button class="btn tb-cta desk-only" data-nav="new">${IC.new}<span>แจ้งซ่อม</span></button>` : ''}
      <button class="btn ghost tb-qr desk-only" data-scanqr>${IC.qr}<span>สแกน QR</span></button>
      ${C.WAREHOUSE_URL ? `<a class="btn ghost tb-qr desk-only" data-wh href="${esc(C.WAREHOUSE_URL)}" title="ไปเว็บคลัง RM/FG">${IC.wh}<span>คลัง RM/FG</span></a>${isOp() ? `<a class="iconbtn ghosty mob-only wh-ic" data-wh href="${esc(C.WAREHOUSE_URL)}" title="ไปเว็บคลัง RM/FG" aria-label="ไปเว็บคลัง RM/FG">${IC.wh}</a>` : ''}` : ''}
      <button class="iconbtn ghosty" id="themeBtn" title="สลับธีม" aria-label="สลับธีมสว่าง/มืด">${isDark() ? IC.sun : IC.moon}</button>
      <button class="iconbtn ghosty" id="refresh" title="รีเฟรชข้อมูล" aria-label="รีเฟรชข้อมูล">${IC.refresh}</button>
      <div class="who desk-only">${avatar(S.me.email)}<span class="nm"><b>${esc(S.me.full_name || S.me.email)}</b><small>${esc(roleText(S.me))}</small></span></div>
      <button class="iconbtn ghosty desk-only" id="logout" title="ออกจากระบบ" aria-label="ออกจากระบบ">${IC.out}</button>
    </header>
    <div class="frame">
    <nav class="side tnav desk-only" aria-label="เมนูหลัก">${sideMenu(cs)}</nav>
    <div class="content">
    <div class="crumbs desk-only">${back ? `<button class="btn ghost sm" data-nav="${backTo}">${IC.back}<span>กลับ</span></button>` : ''}<span>${cc[1]}</span><span aria-hidden="true">›</span><b>${page}</b>${back ? `<span class="sub">${sub}</span>` : ''}<span class="sp"></span><span class="sub">${esc(C.APP_NAME)}${window.APP_VERSION ? ' · v' + esc(window.APP_VERSION) : ''}</span></div>
    ${!back && cc[2].length > 1 ? `<nav class="subnav mob-only" aria-label="${cc[1]}">${cc[2].filter(it => isMain(it) || itemOn(it)).map(it => `<button ${navAttr(it)} class="chip ${itemOn(it) ? 'on' : ''}">${it[1]}${it[3] ? ` <span class="tn">${it[3]}</span>` : ''}</button>`).join('')}</nav>` : ''}
    <main class="main" id="main">${grpTabs()}${VIEWS[S.view]()}</main>
    </div></div>
  </div>
  <nav class="bnav ${isOp() ? (D.hasMap ? 'op op4' : 'op') : ''}" aria-label="เมนูหลัก">
    ${isOp() ? `<button data-nav="home" data-hue="work" class="${navOn('home') ? 'on' : ''}">${IC.house}<span>หน้าหลัก</span></button>${D.hasMap ? `<button data-nav="map" data-hue="plan" class="${navOn('map') ? 'on' : ''}">${IC.map}<span>แผนผัง</span></button>` : ''}<button data-scanqr class="fabw" aria-label="สแกน QR ที่เครื่อง"><span class="fab">${IC.qr}</span><span>สแกน</span></button>`
      : bmain.map(b => b ? (() => { const c = cs.find(x => x[0] === b[3]), n = c ? catBadge(c) : 0; return `<button data-nav="${b[0]}" data-hue="${b[3]}" class="${cc[0] === b[3] ? 'on' : ''}">${b[2]}<span>${b[1]}</span>${n ? `<i class="badge">${n}</i>` : ''}</button>`; })() : `<button data-scanqr class="fabw" aria-label="สแกน QR ที่เครื่อง"><span class="fab">${IC.qr}</span><span>สแกน</span></button>`).join('')
        + `<button id="moreBtn" class="${['master', 'report'].includes(cc[0]) ? 'on' : ''}">${IC.more}<span>เมนู</span></button>`}
  </nav>`;
  bind();
}
function moreSheet() {
  const grp = gs => gs.map(([, g, items]) => `<p class="side-g">${g}</p><div class="sheet-grid">${items.map(it => `<button ${navAttr(it)} class="${itemOn(it) ? 'on' : ''}">${itIcon(it)}<span>${it[1]}</span>${it[3] ? `<i class="badge">${it[3]}</i>` : ''}</button>`).join('')}</div>`).join('');
  const [a, b] = menuSplit(cats());
  modal(`<div class="sheet-head">${avatar(S.me.email)}<div><b>${esc(S.me.full_name || S.me.email)}</b><div class="sub">${esc(roleText(S.me))}</div></div></div>
    ${grp(a)}${moreWrap(b, grp(b))}
    <p class="sub" style="margin-top:12px">${esc(C.APP_NAME)}${window.APP_VERSION ? ' · v' + esc(window.APP_VERSION) : ''}</p>
    <div class="btns" style="margin-top:8px">${C.WAREHOUSE_URL ? `<a class="btn ghost" data-wh href="${esc(C.WAREHOUSE_URL)}">${IC.wh} ไปเว็บคลัง RM/FG</a>` : ''}<button class="btn ghost" id="logout2">${IC.out} ออกจากระบบ</button><button class="btn ghost" data-close>ปิด</button></div>`, 'sheet');
  $$('#modal [data-nav]').forEach(b => b.onclick = () => { closeModal(); goNav(b); });
  $('#logout2').onclick = async () => { closeModal(); await logout(); S.view = 'home'; renderLogin(); };
}
// ไปหน้าตามปุ่มเมนู (รองรับปุ่มที่เปิดแท็บย่อย เช่น แบบฟอร์ม Checklist)
function goNav(b) {
  if (b.dataset.navtab) { const [g, k] = b.dataset.navtab.split(':'); S.tab[g] = k; }
  if (S.rep) { S.rep = null; S.prefillSym = null; } S.view = b.dataset.nav; S.photos = []; render(); window.scrollTo(0, 0);
}

/* ---------- สแกน QR ในเว็บ (กล้องมือถือ) ---------- */
let scanStream = null;
function stopScan() { if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; } }
function loadJsQR() { return window.jsQR ? Promise.resolve() : new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); }); }
function handleCode(text) {
  let no = null;
  try { no = new URL(text, location.href).searchParams.get('m'); } catch (e) {}
  if (!no && D.machines.some(m => m.machine_no === String(text).trim())) no = String(text).trim();
  if (!no) return toast('QR นี้ไม่ใช่ของระบบ CAPD');
  const cur = resolveNo(no); if (!cur) return toast('ไม่พบเครื่อง ' + no + ' ในระบบ');
  stopScan(); closeModal(); openScan(cur);
}
async function openScanner() {
  modal(`<div class="h-row" style="margin-bottom:12px"><h1 style="font-size:20px">สแกน QR ที่เครื่อง</h1><button class="btn ghost" data-close>ปิด</button></div>
    <div class="scanbox"><video id="scanVideo" playsinline muted></video><div class="scanframe" aria-hidden="true"></div></div>
    <p class="sub" id="scanMsg">เล็งกล้องไปที่สติกเกอร์ QR บนเครื่องจักร</p>
    <div class="form" style="margin-top:6px"><div class="field"><label for="scanNo">หรือเลือกเครื่องเอง</label><select id="scanNo" class="inp"><option value="">— เลือกเครื่อง —</option>${D.machines.filter(m => m.status !== 'Inactive').map(m => `<option value="${esc(m.machine_no)}">${esc(m.machine_no)} · ${esc(m.machine_name)}</option>`).join('')}</select></div>
    <div class="field"><label for="scanImg">หรือถ่ายรูป QR</label><input id="scanImg" class="inp" type="file" accept="image/*" capture="environment"></div></div>`, 'scanner');
  const bg = $('#modal'); const obs = new MutationObserver(() => { if (!document.body.contains(bg)) { stopScan(); obs.disconnect(); } }); obs.observe(document.body, { childList: true });
  $('#scanNo').onchange = e => { if (e.target.value) { closeModal(); openScan(e.target.value); } };
  const detector = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  const decode = async src => {
    if (detector) { try { const r = await detector.detect(src); if (r[0]) return r[0].rawValue; } catch (e) {} }
    await loadJsQR(); const c = document.createElement('canvas'), w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height; if (!w) return null;
    c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, w, h); return window.jsQR(x.getImageData(0, 0, w, h).data, w, h)?.data || null;
  };
  $('#scanImg').onchange = async e => { const f = e.target.files[0]; if (!f) return; const img = new Image(); img.onload = async () => { const t = await decode(img).catch(() => null); t ? handleCode(t) : toast('อ่าน QR จากรูปไม่ได้ ลองถ่ายให้ชัดขึ้น'); }; img.src = URL.createObjectURL(f); };
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    const v = $('#scanVideo'); if (!v) return stopScan(); v.srcObject = scanStream; await v.play();
    if (!detector) loadJsQR().catch(() => {});
    const tick = async () => { if (!scanStream || !document.body.contains(v)) return; const t = v.readyState >= 2 ? await decode(v).catch(() => null) : null; if (t) return handleCode(t); setTimeout(tick, 250); };
    tick();
  } catch (e) { const m = $('#scanMsg'); if (m) m.textContent = 'เปิดกล้องไม่ได้ (ไม่ได้อนุญาต หรืออุปกรณ์ไม่มีกล้อง) · เลือกเครื่องหรือถ่ายรูป QR ด้านล่างแทน'; $('.scanbox')?.remove(); }
}

// ตัวเลือกความเร่งด่วน (ไม่เลือกไว้ล่วงหน้า ผู้แจ้งต้องเลือกเอง)
const urgPick = (name, withDays = true) => `<div class="urg urg3">${OPT.prio.map((p, i) => `<label class="u-${p}" for="${name}${i}"><input type="radio" name="${name}" id="${name}${i}" value="${p}"><b>${p}</b>${withDays ? `<span class="urg-d">ภายใน ${SLA_DAYS[p]} วัน</span>` : ''}<small>${URG_TXT[p]}</small></label>`).join('')}</div>`;
const pickedUrg = name => document.querySelector(`input[name=${name}]:checked`)?.value;
function jobCard(q) {
  const m = M(q.machine_no);
  return `<button class="jobc" data-open="${esc(q.id)}"><span class="jc-top"><b class="mono">${esc(q.id)}</b>${pill(q.status)}${holdPill(q)}${q.machine_down && OPEN(q.status) ? '<span class="pill s-rej">เครื่องหยุด</span>' : ''}<span class="sp"></span>${OPEN(q.status) ? dueBadge(q) : ''}<span class="u-${esc(q.urgency)}">● ${esc(q.urgency)}</span></span>
    <span class="jc-m">${q.machine_no ? `<b>${esc(q.machine_no)}</b> <span class="sub">${esc(m.machine_name || '')}</span>` : '<span class="sub">ไม่ระบุเครื่อง</span>'}</span>
    <span class="jc-s">${esc(q.symptom)}</span>
    <span class="jc-meta"><span>${esc(jobType(q))}</span><span>${fd(q.created_at)}</span>${OPEN(q.status) ? `<span>ถัดไป: <b>${esc(ownerText(q))}</b></span>` : ''}</span></button>`;
}
// สิ่งที่ฉันต้องทำต่อในใบงานนี้ (ชื่อปุ่มในการ์ดหน้าหลัก)
function nextAct(q) {
  switch (q.status) {
    case 'pending_fd': return q.job_type === 'purchase' ? 'พิจารณาคำขอซื้อ' : canFD(q.machine_no) ? 'อนุมัติซ่อม / ส่งกลับ' : 'อนุมัติซ่อมด่วน';
    case 'returned': return 'แก้ไขแล้วส่งใหม่';
    case 'wait_admin': return 'แจ้งซ่อม SAP / K2';
    case 'ext_repair': return !q.external_ref && isSap() && !canFD(q.machine_no) ? 'ใส่เลขที่ SAP / K2' : 'สรุปผลและปิดงาน';
    case 'quotation': return q.job_type === 'pmcal' && !q.action_at ? 'เริ่มดำเนินการ PM / CAL' : 'ใส่ใบเสนอราคา / MEMO';
    case 'memo_rejected': return 'แก้ MEMO แล้วส่งใหม่';
    case 'memo_approval': return 'พิจารณา MEMO';
    case 'po_vendor': return !q.po_no ? 'ออก PO' : q.job_type === 'purchase' ? 'รับของเข้า' : 'นัด Vendor / ปิดงาน';
    default: return 'เปิดดู';
  }
}
function taskCards(rows, empty) {
  if (!rows.length) return `<div class="empty">${empty}</div>`;
  return `<div class="tcards">${rows.map(q => { const m = M(q.machine_no); return `<article class="tcard u-b-${esc(q.urgency)}">
    <div class="tc-top"><span class="u-${esc(q.urgency)} tc-u">${esc(q.urgency)}</span>${q.machine_down ? '<span class="pill s-rej">เครื่องหยุด</span>' : ''}${holdPill(q)}${q.job_type === 'pmcal' && q.due_date ? `<span class="pill ${pmLate(q) ? 's-rej' : 's-wait'}">${pmLate(q) ? '' : 'ครบกำหนด'}${whenText(daysLeft(q.due_date))}</span>` : dueBadge(q)}<span class="sub">${esc(q.id)} · ${fd(q.created_at)}</span></div>
    <b class="tc-m">${q.machine_no ? esc(q.machine_no) + ' · ' : ''}${esc(String(q.symptom || '').slice(0, 80))}</b>
    <span class="sub">${q.machine_no ? esc(m.machine_name || '') + ' · ' : ''}${esc(jobType(q))}</span>
    <button class="btn tc-go" data-open="${esc(q.id)}" data-goact="1">${esc(nextAct(q))}</button></article>`; }).join('')}</div>`;
}
function taskTable(rows, empty = 'ไม่มีรายการ', cardsOnly = false) {
  if (!rows.length) return `<div class="empty">${empty}</div>`;
  const cards = `<div class="jobs ${cardsOnly ? '' : 'mob-only'}">${rows.map(jobCard).join('')}</div>`;
  if (cardsOnly) return cards;
  return cards + `<div class="tbl-wrap desk-only"><table><thead><tr><th>#</th><th>ใบงาน</th><th>ประเภท</th><th>สถานะ</th><th>ผู้ดำเนินการถัดไป</th><th>วันที่เปิด</th></tr></thead><tbody>
  ${rows.map((q, i) => { const m = M(q.machine_no); return `<tr class="click" data-open="${esc(q.id)}"><td class="num sub">${i + 1}</td><td><span class="folio">${esc(q.id)}</span> · <b>${esc(q.machine_no)}</b> <span class="sub">${esc(m.machine_name)}</span><br><span class="sub">${esc(q.symptom)}</span></td><td>${esc(jobType(q))}<br><span class="u-${esc(q.urgency)}">${esc(q.urgency)}</span> ${OPEN(q.status) ? dueBadge(q) : ''}</td><td>${pill(q.status)}${q.hold_reason ? '<br>' + holdPill(q) : ''}</td><td>${OPEN(q.status) ? esc(ownerText(q)) : '-'}</td><td class="num">${fd(q.created_at)}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}
// งานเข้า / ปิด รายสัปดาห์ (8 สัปดาห์ล่าสุด)
function weekChart(rq) {
  const wk = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.getTime(); };
  const now = wk(Date.now()), weeks = Array.from({ length: 8 }, (_, i) => now - (7 - i) * 7 * 864e5);
  const rows = weeks.map(w => ({ w, inn: rq.filter(q => wk(q.created_at) === w).length, out: rq.filter(q => q.status === 'closed' && q.end_at && wk(q.end_at) === w).length }));
  const mx = Math.max(1, ...rows.flatMap(r => [r.inn, r.out])), W = 340, base = 104, hgt = 82, gap = 40, bw = 13;
  const bars = rows.map((r, i) => { const x = 18 + i * gap, d = new Date(r.w); return `<rect x="${x}" y="${base - r.inn / mx * hgt}" width="${bw}" height="${r.inn / mx * hgt}" rx="2" class="c-in"><title>${r.inn} งานเข้า</title></rect><rect x="${x + bw + 2}" y="${base - r.out / mx * hgt}" width="${bw}" height="${r.out / mx * hgt}" rx="2" class="c-out"><title>${r.out} งานปิด</title></rect><text x="${x + bw}" y="${base + 16}" text-anchor="middle" class="c-lbl">${d.getDate()} ${TH[d.getMonth()]}</text>`; }).join('');
  const last = rows.at(-1);
  return `<svg class="wchart" viewBox="0 0 ${W} 126" role="img" aria-label="งานเข้าและงานปิดรายสัปดาห์"><line x1="10" x2="${W - 6}" y1="${base}" y2="${base}" class="c-axis"/>${bars}</svg>
    <div class="legend"><span><i class="c-in"></i>งานเข้า</span><span><i class="c-out"></i>งานปิด</span><span class="sub">สัปดาห์นี้ เข้า ${last.inn} · ปิด ${last.out}</span></div>`;
}

// เอกสารที่มีวันหมดอายุ
const validPill = v => { const d = daysLeft(v); return d < 0 ? `<span class="pill s-rej">หมดอายุ ${dmy(v)}</span>` : d <= 30 ? `<span class="pill s-wait">หมดอายุ ${dmy(v)} · อีก ${d} วัน</span>` : `<span class="pill s-confirm">ใช้ได้ถึง ${dmy(v)}</span>`; };
const canDocWrite = () => is('admin', 'foreman_day', 'manager');
// สถานะเครื่องตอนนี้ (เกณฑ์เดียวกับหน้าภาพรวม)
function mState(m) {
  const open = D.requests.filter(q => q.machine_no === m.machine_no && OPEN(q.status) && !['pmcal', 'purchase'].includes(q.job_type));
  const down = open.find(q => q.machine_down), ban = calBan(m.machine_no);
  if (m.status === 'Inactive') return { k: 'off', t: 'ยกเลิกใช้งาน', d: 'ไม่นับในภาพรวม' };
  if (ban) return { k: 'ban', t: 'ห้ามใช้', d: 'สอบเทียบไม่ผ่าน ' + dmy(ban.cal_date) };
  if (down) return { k: 'down', t: 'หยุดซ่อม', d: `${daysSince(down.down_since || down.created_at)} วัน · ${down.hold_reason ? 'พักงาน · ' + down.hold_reason : SL[down.status]}` };
  if (planList().some(x => x.m.machine_no === m.machine_no && x.kind === 'CAL' && x.days < 0)) return { k: 'cal', t: 'CAL เกินกำหนด', d: 'งดใช้ผลทดสอบจนกว่าจะสอบเทียบ' };
  if (open.length) return { k: 'issue', t: 'ใช้ได้ มีงานค้าง', d: `แจ้งซ่อมค้าง ${open.length} ใบ` };
  return { k: 'ok', t: 'พร้อมใช้งาน', d: 'ไม่มีงานซ่อมค้าง' };
}
// แถบสรุปบนสุดของหน้าเครื่อง
function mSummary(m, open, plan, docs) {
  const st = mState(m), late = open.filter(q => sla(q)?.state === 'late').length;
  const t = ckOf(m), r = t ? ckToday(m.machine_no) : null;
  const pk = k => plan.find(x => x.kind === k);
  const due = x => x ? `<b>${dmy(x.next)}</b><small class="${x.days < 0 ? 'bad-t' : 'sub'}">${x.days < 0 ? 'เกินกำหนด ' + -x.days + ' วัน' : 'อีก ' + x.days + ' วัน'}</small>` : '<b class="sub">ไม่มีแผน</b><small class="sub">ตั้งรอบได้ที่แก้ไขข้อมูลเครื่อง</small>';
  const cert = docs.filter(d => d.kind === 'Certificate' && d.valid_until).sort((a, b) => a.valid_until < b.valid_until ? 1 : -1)[0];
  const cell = (attr, label, body, tone = '') => `<button class="ms-c ${tone}" ${attr}><span class="ms-l">${label}</span>${body}</button>`;
  return `<div class="msum">
    ${cell('data-goto="mInfo"', 'สถานะตอนนี้', `<b><i class="dot ms-${st.k}"></i>${st.t}</b><small class="sub">${esc(st.d)}</small>`, 'ms-' + st.k + '-c')}
    ${cell('data-tabgo="mach:open"', 'ใบงานค้าง', `<b>${open.length} ใบ</b><small class="${late ? 'bad-t' : 'sub'}">${late ? 'เกินกำหนด ' + late + ' ใบ' : 'ไม่มีงานเกินกำหนด'}</small>`)}
    ${cell(t ? 'data-tabgo="mach:ck"' : 'data-goto="mInfo"', 'ตรวจก่อนใช้งานวันนี้', !t ? '<b class="sub">ไม่มีแบบฟอร์ม</b><small class="sub">ผู้ดูแลระบบผูกแบบฟอร์มได้</small>' : r ? (r.ng_count ? `<b class="bad-t">NG ${r.ng_count} ข้อ</b>` : '<b class="ok-t">ปกติทุกข้อ</b>') + `<small class="sub">${esc(ckWho(r))} · ${hhmm(r.created_at)} น.</small>` : ckIdleBy(m.machine_no) ? '<b>วันนี้ไม่ใช้เครื่อง</b><small class="sub">ไม่นับเป็นขาดตรวจ</small>' : '<b>ยังไม่ตรวจ</b><small class="sub">สแกน QR ที่เครื่องเพื่อตรวจ</small>')}
    ${cell('data-goto="mInfo"', 'PM ครั้งถัดไป', due(pk('PM')))}
    ${cell(calShow(m) ? 'data-goto="mCal"' : 'data-goto="mDocs"', 'CAL / Certificate', pk('CAL') ? due(pk('CAL')) : cert ? `<b>${dmy(cert.valid_until)}</b><small class="sub">ใบ Cert ใช้ได้ถึง</small>` : '<b class="sub">ไม่มีแผน CAL</b><small class="sub">-</small>')}
  </div>`;
}
// ข้อมูลเครื่องทั้งหมด
function mInfo(m, plan) {
  const v = x => x == null || x === '' ? '<span class="sub">-</span>' : esc(x);
  const pl = k => { const x = plan.find(y => y.kind === k); const iv = m[k === 'PM' ? 'pm_interval_month' : 'cal_interval_month'], last = m[k === 'PM' ? 'pm_last_date' : 'cal_last_date'];
    return iv || last ? `ล่าสุด ${last ? dmy(last) : '-'} · ทุก ${iv || '-'} เดือน${x ? ` · ครบ <b>${dmy(x.next)}</b>` : ''}` : '<span class="sub">ไม่มีแผน</span>'; };
  const rows = [
    ['Machine number', `<b class="mono">${esc(m.machine_no)}</b>${(m.former_nos || []).length ? ` <span class="sub">เลขเดิม ${esc(m.former_nos.join(', '))}</span>` : ''}`],
    ['Machine Name', v(m.machine_name)], ['Machine Type', v(m.machine_type)], ['Model', v(m.model)], ['Serial Number', v(m.serial_number)], ['Location', v(m.location)],
    ['Status', `<span class="pill ${m.status === 'Active' ? 's-confirm' : m.status === 'Maintenance' ? 's-wait' : 's-done'}">${esc(m.status || '-')}</span>`],
    ['Priority', m.priority ? `<b class="u-${esc(m.priority)}">${esc(m.priority)}</b>` : v('')], ['Maintenance Type', v(m.maintenance_type)],
    ['Member ผู้รับผิดชอบ', m.responsibility ? esc(nm(m.responsibility)) : v('')], ['Eng, Foreman', m.eng_foreman ? esc(nm(m.eng_foreman)) : v('')],
    ['PM', pl('PM')], ['CAL', pl('CAL')],
    ['แบบฟอร์มตรวจประจำวัน', ckOf(m) ? esc(ckOf(m).name) + (isAdmin() ? ` <button class="lnk" data-cktpl="${esc(ckOf(m).id)}">แก้ไข</button>` : '') : `<span class="sub">ไม่มี</span>${isAdmin() ? ' <button class="lnk" data-nav="checks">ผูกแบบฟอร์ม</button>' : ''}`],
    ['Vendor', (() => { const vs = [...new Set([m.supplier, ...D.vendors.filter(x => (x.machines || []).includes(m.machine_no)).map(x => x.name)].filter(Boolean))]; return vs.length ? esc(vs.join(', ')) : v(''); })()],
    m.parent_machine ? ['เป็นอุปกรณ์ของ', `<a href="?m=${encodeURIComponent(m.parent_machine)}" class="folio" data-scan="${esc(m.parent_machine)}">${esc(m.parent_machine)}</a> ${esc(M(m.parent_machine).machine_name || '')}`] : null
  ].filter(Boolean);
  return `<section class="box minfo" id="mInfo"><div class="dash-h"><h3>ข้อมูลเครื่อง</h3>${isAdmin() ? `<button class="btn ghost sm" data-medit="${esc(m.machine_no)}">แก้ไขข้อมูลเครื่อง</button>` : ''}</div>
    <dl class="kv mkv">${rows.map(([k, x]) => `<dt>${k}</dt><dd>${x}</dd>`).join('')}</dl></section>`;
}
// เอกสารของเครื่อง แยกตามประเภท · WI และ Certificate แสดงเสมอ
// เลขที่ / Revision · ปุ่มเปิด WI และคู่มือบนหน้าเครื่อง
const docRef = d => [d.doc_no, d.rev ? 'Rev. ' + d.rev : ''].filter(Boolean).join(' · ');
const DOC_USE = ['SOP/WI', 'คู่มือ PDF', 'วิดีโอ', 'วิธีแก้ปัญหาเบื้องต้น'];
const wiBtns = m => { const ds = D.docs.filter(d => d.machine_no === m.machine_no && !d.replaced_by && !d.restricted && DOC_USE.includes(d.kind)).sort((a, b) => DOC_USE.indexOf(a.kind) - DOC_USE.indexOf(b.kind) || a.title.localeCompare(b.title));
  return ds.length ? `<section class="box wi"><b class="gd-h">WI / คู่มือของเครื่อง</b><div class="gd-list">${ds.map(d => `<button type="button" class="gd-b" data-doc="${d.id}"><span>${esc(d.title)}<small class="sub">${esc([d.kind === 'SOP/WI' ? 'WI / SOP' : d.kind, docRef(d)].filter(Boolean).join(' · '))}</small></span><b class="wi-o">เปิด</b></button>`).join('')}</div></section>` : ''; };
const noWi = () => { const has = new Set(D.docs.filter(d => d.kind === 'SOP/WI' && !d.replaced_by).map(d => d.machine_no)); return D.machines.filter(m => m.status !== 'Inactive' && !m.parent_machine && !has.has(m.machine_no)); };
function mDocs(m, docs) {
  const w = canDocWrite(), order = ['SOP/WI', 'Certificate', ...OPT.docKind.filter(k => !['SOP/WI', 'Certificate'].includes(k))];
  const kinds = [...order, ...new Set(docs.map(d => d.kind).filter(k => !order.includes(k)))].filter(k => ['SOP/WI', 'Certificate'].includes(k) || docs.some(d => d.kind === k));
  const add = k => w ? `<button class="lnk" data-docadd="${esc(m.machine_no)}|${esc(k)}">+ เพิ่ม</button>` : '';
  return `<section class="box mdocs" id="mDocs"><div class="dash-h"><h3>เอกสารของเครื่อง (${docs.length})</h3>${w ? `<button class="btn ghost sm" data-docadd="${esc(m.machine_no)}|">+ เพิ่มเอกสาร</button>` : ''}</div>
    <div class="md-grid">${kinds.map(k => { const ds = docs.filter(d => d.kind === k); return `<div class="md-g"><div class="md-h"><b>${esc(k === 'SOP/WI' ? 'WI / SOP' : k)}</b><span class="sub">${ds.length}</span>${add(k)}</div>
      ${ds.length ? ds.map(d => `<div class="md-d"><a href="#" class="folio" data-doc="${d.id}">${esc(d.title)}</a>${d.restricted ? ' <span class="lock">จำกัดสิทธิ์</span>' : ''}<span class="sub">${esc(docRef(d))}${docRef(d) ? ' · ' : ''}${fd(d.created_at, false)}</span>${d.valid_until ? validPill(d.valid_until) : ''}${w ? `<button class="lnk" data-docrev="${d.id}">ออกฉบับใหม่</button><button class="lnk" data-docedit="${d.id}">แก้ไข</button>` : ''}</div>`).join('') : `<div class="sub">ยังไม่มี${k === 'Certificate' ? ' · แนบใบ Cert พร้อมวันหมดอายุ' : k === 'SOP/WI' ? ' · แนบ WI วิธีใช้ / วิธีตรวจเครื่อง' : ''}</div>`}</div>`; }).join('')}</div></section>`;
}
/* =================== VIEWS =================== */
const VIEWS = {
  home() {
    if (isOp()) return opHome();
    // เฉพาะเรื่องของคนที่ล็อกอิน · ตัวเลขทั้งแผนกอยู่หน้าภาพรวม
    const lateQ = q => sla(q)?.state === 'late' || pmLate(q), t = myTasks().sort((a, b) => lateQ(b) - lateQ(a)), plan = myPlan(t);
    const late = t.filter(lateQ).length + plan.own.filter(x => x.days < 0).length, ckNg = D.hasChecklist && canReport() ? ckNgOpen().length : 0;
    const sc = (ic, label, sub, attr, n, tone = '') => `<button class="sc ${tone}" data-hue="work" ${attr}><span class="sc-i">${ic}</span><span class="sc-t"><b>${label}</b><small>${sub}</small></span>${n ? `<i class="sc-n" data-count="${n}">${n}</i>` : ''}</button>`;
    const fdRows = D.requests.filter(q => q.status === 'pending_fd').sort((a, b) => canFD(b.machine_no) - canFD(a.machine_no)), memoRows = D.requests.filter(q => q.status === 'memo_approval' && (isAdmin() || q.memo_approvers[q.memo_step] === S.me.email));
    const appr = isAdmin() || is('foreman_day', 'manager') ? ['appr', 'รออนุมัติทั้งหมด', `<h3 class="sec" style="margin-top:4px">ใบแจ้งซ่อมรอ Foreman Day อนุมัติ (${fdRows.length})</h3>${taskTable(fdRows, 'ไม่มีใบงานรออนุมัติ', true)}<h3 class="sec">MEMO รอ${isAdmin() ? ' Manager' : 'คุณ'}อนุมัติ (${memoRows.length})</h3>${taskTable(memoRows, 'ไม่มี MEMO รออนุมัติ', true)}`, fdRows.length + memoRows.length] : null;
    // มือถือเรียงตาม hm-1..9 (style.css) · คอมแบ่งซ้าย: งาน / ขวา: กะและแผน
    const at = (n, h) => h ? `<div class="hm hm-${n}">${h}</div>` : '';
    return `<div class="hello"><h1>สวัสดี, ${esc(String(S.me.full_name || S.me.email).split(' ')[0])}</h1><span class="sub">${esc(roleText(S.me))}${t.length ? ` · มี ${t.length} งานรอคุณ` : ' · ไม่มีงานค้าง'}${late ? ` · <b class="u-Critical">เกินกำหนด ${late}</b>` : ''}</span></div>
    <div class="shortcuts hm-sc">${sc(IC.qr, 'สแกน QR', 'แจ้งซ่อม · ตรวจ · ดูเครื่อง', 'data-scanqr', 0, 'sc-main')}${canCreate() ? sc(IC.new, 'แจ้งซ่อม', 'เปิดใบงานใหม่', 'data-nav="new"', 0) : ''}${ckNg ? sc(IC.warn, 'NG รอแจ้งซ่อม', 'ผลตรวจก่อนใช้งานวันนี้', 'data-nav="checks"', ckNg, 'sc-bad') : ''}</div>
    ${confirmHome()}${canCrew() ? repBox() : ''}${sapHome()}
    <div class="home-grid">
      <div class="stack">
        <section class="hm hm-1" id="homeTasks">${tabs('home', [['mine', 'สิ่งที่ต้องทำตอนนี้', taskCards(t, 'ไม่มีงานค้างสำหรับคุณ', true), t.length], appr])}</section>
        ${at(3, reportedBox(t))}${at(6, reviewHome())}${at(7, partsHome())}${at(8, myMachBox())}
      </div>
      <div class="stack">${at(2, dutyHome() + notesHome())}${at(4, planHome(plan))}${at(5, bookHome())}${at(9, ckBox())}</div>
    </div>`;
  },

  list() {
    let rows = D.requests.slice();
    if (S.filter === 'open') rows = rows.filter(q => OPEN(q.status)); else if (S.filter === 'hold') rows = rows.filter(q => OPEN(q.status) && q.hold_reason); else if (S.filter === 'down') rows = rows.filter(q => OPEN(q.status) && q.machine_down); else if (S.filter !== 'all') rows = rows.filter(q => q.status === S.filter);
    if (S.q) { rows = rows.filter(q => seek([q.id, q.machine_no, M(q.machine_no).machine_name, q.symptom, q.reporter, q.assignee, q.external_ref, q.memo_no, q.po_no, jobType(q)].join(' '), S.q)); }
    const chips = [['open', 'ยังเปิด', D.requests.filter(q => OPEN(q.status)).length], ['all', 'ทั้งหมด', D.requests.length], ['down', 'เครื่องหยุด', D.requests.filter(q => OPEN(q.status) && q.machine_down).length], ['hold', 'พักงาน', D.requests.filter(q => OPEN(q.status) && q.hold_reason).length], ...STATUS_ORDER.map(s => [s, SL[s], D.requests.filter(q => q.status === s).length])].filter(x => x[2] || ['open', 'all'].includes(x[0]));
    if (S.listView === 'flow') return VIEWS.flow();
    return `<div class="h-row"><h1>ใบงานทั้งหมด</h1><span class="sub">${rows.length} รายการ</span>${listToggle()}${moreMenu(['<button class="mi" id="expReq">Export Excel</button>'])}</div>
    <div class="fbar"><div class="fchips">${chips.map(([k, l, n]) => `<button class="chip ${S.filter === k ? 'on' : ''}" data-filter="${k}">${l} <span class="sub">${n}</span></button>`).join('')}</div>
    <div class="sp"></div><label class="sr" for="q">ค้นหา</label><input id="q" class="search" placeholder="ค้นหา เลขที่ / เครื่อง / SAP / MEMO / PO" value="${esc(S.q)}"></div>
    ${taskTable(rows)}`;
  },

  approve() {
    const fdRows = D.requests.filter(q => q.status === 'pending_fd').sort((a, b) => canFD(b.machine_no) - canFD(a.machine_no));
    const memoRows = D.requests.filter(q => q.status === 'memo_approval' && (isAdmin() || q.memo_approvers[q.memo_step] === S.me.email));
    return `<div class="h-row"><h1>รออนุมัติ</h1></div>
    <h3 class="sec">ใบแจ้งซ่อมรอ Foreman Day อนุมัติ (${fdRows.length})</h3>
    <p class="sub">${isFD() ? 'เครื่องจักร / Mold / อื่นๆ → ' + esc(nm(fdOfType('เครื่องจักร'))) + ' · เครื่องทดสอบ → ' + esc(nm(fdOfType('เครื่องทดสอบ'))) + ' · FD ที่ไม่ระบุประเภทอนุมัติแทนได้ทุกประเภท' : 'ดูได้อย่างเดียว เฉพาะ Foreman Day ตามประเภทเครื่อง และผู้ดูแลระบบ ที่อนุมัติได้'}</p>
    ${taskTable(fdRows, 'ไม่มีใบงานรออนุมัติ')}
    <h3 class="sec">MEMO รอ${isAdmin() ? ' Manager' : 'คุณ'}อนุมัติ (${memoRows.length})</h3>
    ${taskTable(memoRows, 'ไม่มี MEMO รออนุมัติ')}`;
  },

  new() {
    if (!canReport()) return `<div class="h-row"><h1>แจ้งซ่อม</h1></div><div class="empty">บทบาท ${ROLES[role()]} ไม่ได้เปิดใบงาน (เปิดได้เฉพาะ Member, Foreman Shift, Foreman Day, Admin)</div>`;
    const ms = D.machines.filter(m => m.status !== 'Inactive');
    if (!ms.length) return `<div class="h-row"><h1>แจ้งซ่อม</h1></div><div class="empty">ยังไม่มีเครื่องจักรในระบบ</div>`;
    return `<div class="h-row"><h1>แจ้งซ่อม / เปิดใบงาน</h1><span class="sub">ผู้เปิด: ${esc(S.me.email)}</span></div>
    ${S.rep ? `<div class="gd-warn">แจ้งจาก QR โดย ${esc(S.rep.reporter_name)} ${fd(S.rep.created_at)}${S.rep.photos.length ? ` · รูป ${S.rep.photos.length} รูปจะแนบกับใบงานให้` : ''}</div>` : ''}
    <form id="fNew" class="form">
      <div class="field full"><label for="nMachine">เครื่องจักร *</label>
        <div class="mf"><input id="nMachineQ" class="inp" type="search" placeholder="พิมพ์บางส่วนก็ได้ เช่น 016, แอร์, carrier" autocomplete="off" aria-label="ค้นหาเครื่องจักร" role="combobox" aria-expanded="false" aria-controls="nMf"><div class="mf-l" id="nMf" role="listbox" hidden></div></div>
        <select id="nMachine" class="inp" required><option value="">— เลือกจากทะเบียนเครื่องจักร —</option>${ms.map(m => `<option value="${esc(m.machine_no)}" ${m.machine_no === S.prefill ? 'selected' : ''}>${esc(m.machine_no)} · ${esc(m.machine_name)} (${esc(m.location || '-')})</option>`).join('')}</select></div>
      <div class="full" id="mInfo"></div>
      <div class="full" id="nHints"></div>
      <div class="full" id="nGuides"></div>
      <div class="field full"><label for="nSym">อาการที่พบ *</label><textarea id="nSym" class="inp" rows="3" required>${esc(S.prefillSym || '')}</textarea></div>
      <div class="field full"><label for="nFirst">วิธีแก้ไขเบื้องต้นที่ทำไปแล้ว</label><textarea id="nFirst" class="inp" rows="2"></textarea></div>
      <div class="field full"><span class="flabel">ความเร่งด่วน *</span>${urgPick('nUrg')}<span class="hint" id="nUrgDue">เลือกระดับ แล้วระบบบอกกำหนดเสร็จ</span></div>
      <div class="field"><label for="nPhoto">รูปภาพ</label><input id="nPhoto" type="file" accept="image/*" multiple class="inp"></div>
      <div class="field"><span class="flabel">เครื่องหยุดหรือไม่</span><label><input type="checkbox" id="nDown"> เครื่องหยุดใช้งาน</label>
        <div id="nDownBox" hidden style="margin-top:6px"><label for="nDownAt" class="sub">หยุดตั้งแต่ (ใช้คำนวณ Downtime)</label><input id="nDownAt" class="inp" type="datetime-local" value="${localInput(Date.now())}"></div></div>
      ${isOp() ? '<input type="radio" name="nMode" value="request" checked hidden><p class="sub full" style="margin:0">ใบงานจะส่งให้ Foreman Day อนุมัติ · ถ้าเร่งด่วนให้แจ้ง Foreman Shift ด้วย</p>' : `<div class="field full choice">
        <label><input type="radio" name="nMode" value="request" id="nModeReq" checked> <b>แก้ไขเองไม่ได้</b> · ส่งให้ Foreman Day อนุมัติซ่อม</label>
        <label><input type="radio" name="nMode" value="self" id="nModeSelf"> <b>แก้ไขเองได้แล้ว</b> · บันทึกวิธีแก้และปิดงานทันที</label>
      </div>`}
      <div class="full" id="selfBox" hidden>${closeFields('sf', null)}</div>
      <div class="full btns"><button class="btn" type="submit" id="bSubmit">ส่งใบงาน</button><button class="btn ghost" type="button" data-nav="home">ยกเลิก</button></div>
    </form>`;
  },

  detail() {
    const q = D.requests.find(x => x.id === S.sel); if (!q) return '<div class="empty">ไม่พบรายการ</div>';
    const m = M(q.machine_no);
    const kv = (k, v) => v == null || v === '' ? '' : `<dt>${k}</dt><dd>${v}</dd>`;
    const att = S.att.length ? Object.entries(ATT).map(([k, label]) => { const a = S.att.filter(x => x.kind === k); return a.length ? `<div class="attg"><span class="sub">${label}</span>${a.map(x => `<span class="attw">${/\.(jpe?g|png|gif|webp)$/i.test(x.name) ? `<a href="${esc(x.url)}" target="_blank" rel="noopener"><img src="${esc(x.url)}" alt="${esc(x.name)}"></a>` : `<a class="file" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>`}${canRemoveAtt(q, x) ? `<button class="attx" data-attdel="${esc(x.path)}" title="ลบไฟล์ ${esc(x.name)}" aria-label="ลบไฟล์ ${esc(x.name)}">×</button>` : ''}</span>`).join('')}</div>` : ''; }).join('') : '';
    const nAtt = S.att.length, nLog = S.logs.length;
    return `<div class="h-row"><h1>${esc(q.id)}</h1>${pill(q.status)}${holdPill(q)}<span class="sp"></span>${moreMenu([
        canEdit(q) ? '<button class="mi" id="qEdit">แก้ไขใบงาน</button>' : '',
        D.hasGuides && !isOp() && q.status === 'closed' && q.fix_detail && !['pmcal', 'purchase'].includes(q.job_type) && !D.guides.some(g => g.source_request === q.id) ? `<button class="mi" data-guidejob="${esc(q.id)}">ทำเป็นคู่มือแก้เอง</button>` : '',
        canReview(q) ? `<button class="mi" data-review="${esc(q.id)}">${reviewOf(q) ? 'แก้ผลประเมินผู้ซ่อม' : 'ประเมินผู้ซ่อม'}</button>` : '',
        OPEN(q.status) && canHold(q) && !q.hold_reason ? '<button class="mi" id="qHold">พักงาน (รออะไหล่ / รอ Vendor)</button>' : '',
        q.job_type === 'pmcal' && q.machine_no ? `<button class="mi" data-tagjob="1">พิมพ์ Tag ${esc(q.pmcal_kind || '')}${q.status === 'closed' ? '' : ' (ร่าง)'}</button>` : '',
        q.memo_doc && !['quotation'].includes(q.status) ? `<button class="mi" data-memo="1">เปิด MEMO ${esc(q.memo_no || '')}</button>` : '',
        canCancel(q) ? '<button class="mi bad-t" id="qCancel">ยกเลิกใบงาน</button>' : '',
        isAdmin() ? '<button class="mi bad-t" id="qDel">ลบใบงาน</button>' : ''])}</div>
    <div class="jsum">
      <div><span>เครื่องจักร</span>${q.machine_no ? `<a href="?m=${encodeURIComponent(m.machine_no)}" class="folio" data-scan="${esc(m.machine_no)}">${esc(m.machine_no)}</a> ${esc(m.machine_name || '')}` : '<span class="sub">ไม่ระบุ (ใช้ทั่วไป)</span>'}</div>
      <div class="wide"><span>${q.job_type === 'purchase' ? 'รายการ' : 'อาการ'}</span>${esc(q.symptom)}</div>
      <div><span>ความเร่งด่วน</span><b class="u-${esc(q.urgency)}">${esc(q.urgency)}</b>${q.machine_down && OPEN(q.status) ? ' · <b class="u-Critical">เครื่องหยุด</b>' : ''}${sla(q) ? ` · ${dueBadge(q)}` : ''}</div>
      <div><span>${OPEN(q.status) ? 'รอ' : 'สถานะ'}</span><b>${OPEN(q.status) ? esc(ownerText(q)) : q.status === 'closed' ? 'ปิดงานแล้ว' : 'ยกเลิกแล้ว'}</b></div>
    </div>
    ${confirmBox(q)}${jobFlow(q)}${reviewBox(q)}
    <div class="detail1">
        ${OPEN(q.status) ? holdBox(q) : ''}${actionArea(actions(q))}
        ${tabs('job', [['info', 'ข้อมูลใบงาน', `<div class="stack">
        <div class="box"><h3>ข้อมูลใบงาน</h3><dl class="kv">
          ${kv('เครื่องจักร', q.machine_no ? `<b>${esc(m.machine_no)}</b> · ${esc(m.machine_name)} <span class="sub">${esc(m.location || '')}</span>` : '<span class="sub">ไม่ระบุ (ใช้ทั่วไป)</span>')}
          ${kv('ประเภทงาน', esc(jobType(q)))}
          ${kv('ความเร่งด่วน', `<span class="u-${esc(q.urgency)}">${esc(q.urgency)}</span>`)}
          ${sla(q) ? kv('กำหนดเสร็จ', `${fdt(sla(q).due)} ${dueBadge(q)}${q.held_min ? ` <span class="sub">(รวมพักงาน ${dur(q.held_min * 6e4)})</span>` : ''}`) : ''}
          ${kv('ผู้เปิดใบงาน', esc(nm(q.reporter)) + ' · ' + fd(q.created_at))}
          ${kv('อาการที่พบ', esc(q.symptom))}
          ${kv('ต่อจากใบงาน', q.redo_of ? jobLink(q.redo_of) : '')}
          ${kv('วิธีแก้ไขเบื้องต้น', esc(q.first_fix))}
          ${kv('เครื่องหยุด', q.machine_down ? '<span class="u-Critical">หยุดใช้งาน</span>' + (q.down_since ? ' ตั้งแต่ ' + fd(q.down_since) + (OPEN(q.status) ? ` (${daysSince(q.down_since)} วัน)` : '') : '') : '')}
          ${kv('พักงาน', q.hold_reason ? esc(q.hold_reason) + (q.hold_note ? ' · ' + esc(q.hold_note) : '') + ' · ตั้งแต่ ' + fd(q.hold_since) : '')}
          ${kv('ครบกำหนด', q.due_date ? fd(q.due_date) + ` (${daysLeft(q.due_date) < 0 ? 'เกิน ' + -daysLeft(q.due_date) : 'อีก ' + daysLeft(q.due_date)} วัน)` : '')}
          ${kv('อนุมัติโดย', q.approved_by ? esc(nm(q.approved_by)) + ' · ' + fd(q.approved_at) : '')}
          ${kv('ผู้รับผิดชอบ', q.assignee ? esc(nm(q.assignee)) : '')}
          ${kv('เริ่มดำเนินการ', q.action_at ? fd(q.action_at) : '')}
          ${kv('เลขที่แจ้ง SAP / K2', esc(q.external_ref))}
          ${kv('Vendor', esc(q.vendor))}
          ${kv('ใบเสนอราคา', q.quotation_amount != null ? money(q.quotation_amount) : '')}
          ${kv('เลขที่ MEMO', esc(q.memo_no))}
          ${kv('เลขที่ PO', esc(q.po_no))}
          ${kv('วันนัด Vendor', q.vendor_date ? fd(q.vendor_date) : '')}
          ${kv(q.status === 'cancelled' ? 'เหตุผลที่ยกเลิก' : 'หมายเหตุส่งกลับ', q.return_note ? `<span class="u-Critical">${esc(q.return_note)}</span>` : '')}
          ${q.status === 'cancelled' ? kv('ยกเลิกโดย', esc(nm(q.closed_by))) : ''}
          ${OPEN(q.status) ? kv('ผู้ดำเนินการถัดไป', `<b>${esc(ownerText(q))}</b>`) : ''}
        </dl></div>
        ${q.job_type === 'purchase' && q.items?.length ? `<div class="box"><h3>รายการขอซื้อ (${q.items.length})</h3>${itemsTable(q)}</div>` : ''}
        ${q.quotes?.length && !(OPEN(q.status) && ['quotation', 'memo_rejected', 'memo_approval'].includes(q.status) && isMine(q)) ? `<div class="box"><h3>เทียบใบเสนอราคา (${q.quotes.length})</h3>${quoteTable(q)}</div>` : ''}
        ${q.memo_approvers?.length ? memoChain(q) : ''}
        ${q.status === 'closed' ? `<div class="box"><h3>สรุปผลการซ่อม</h3><dl class="kv">
          ${kv('วิธีการแก้ไข', esc(q.fix_detail))}${kv('สาเหตุ', esc(q.root_cause))}${kv('อะไหล่ที่ใช้', esc(q.parts_used))}
          ${kv('ค่าใช้จ่าย', costMiss(q) ? '<span class="u-Critical">ยังไม่ได้กรอก</span>' : money(q.cost_thb))}${kv('เริ่ม', fd(q.start_at))}${kv('เสร็จ', fd(q.end_at))}${kv('ระยะเวลา / Downtime', q.downtime_min != null ? q.downtime_min + ' นาที' : '')}
          ${kv('ปิดงานโดย', esc(nm(q.closed_by)))}${kv('ผู้แจ้งยืนยัน', confirmText(q) + (q.confirm === 'bad' ? D.requests.filter(x => x.redo_of === q.id).map(x => ' · ใบใหม่ ' + jobLink(x.id)).join('') : ''))}</dl></div>` : ''}
        ${(() => { const r = (D.cal || []).find(x => x.request_id === q.id); return r ? `<div class="box"><div class="dash-h"><h3>ผลสอบเทียบ</h3>${calPill(r)}</div>${calDetail(r)}</div>` : ''; })()}
        </div>`],
          ['files', 'ไฟล์แนบ', att ? `<div class="box"><div class="atts">${att}</div></div>` : '<div class="empty">ยังไม่มีไฟล์แนบ</div>', nAtt || null],
          ['log', 'ประวัติ', `<div class="box"><ul class="timeline">${S.logs.map(l => `<li>${avatar(l.actor, 's')}<div>${esc(l.action)}<small>${esc(nm(l.actor))} · ${fd(l.at)}</small></div></li>`).join('') || '<li><div class="sub">—</div></li>'}</ul></div>`, nLog || null]])}
    </div>`;
  },

  machine() {
    let rows = D.machines;
    if (S.mq) rows = rows.filter(m => seek(Object.values(m).join(' '), S.mq));
    return `<div class="h-row"><h1>Machine Master</h1><span class="sub">${D.machines.length} เครื่อง</span>${D.hasParts ? '<button class="btn ghost" data-nav="vendors">Vendor</button>' : ''}
      ${isAdmin() ? `<button class="btn" id="mAdd">+ เพิ่มเครื่อง</button><button class="btn ghost" id="qrAll">พิมพ์ QR ทั้งหมด</button><button class="btn ghost" id="mTplX">แบบฟอร์ม Excel กรอกข้อมูลเครื่อง</button><label class="btn ghost" for="mImport" style="cursor:pointer">นำเข้าจาก Excel</label><input id="mImport" type="file" accept=".xlsx,.xls" hidden>` : ''}</div>
    <div class="fbar"><span class="sub">${isAdmin() ? 'นำเข้าแบบฟอร์ม CAPD-Maintenance-Data-Template.xlsx หรือไฟล์แผนเดิม (ชีท LAB EQUIP.PLAN) · กดรหัสเครื่องเพื่อดู Dashboard' : 'แก้ไขได้เฉพาะผู้ดูแลระบบ'}</span><div class="sp"></div><label class="sr" for="mq">ค้นหาเครื่อง</label><input id="mq" class="search" placeholder="ค้นหาเครื่อง / Location" value="${esc(S.mq)}"></div>
    ${rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>Machine no.</th><th>Machine Name</th><th>Model</th><th>Serial</th><th>Type</th><th>Location</th><th>Status</th><th>Priority</th><th>Maint. Type</th><th>Responsibility</th><th>Vendor</th><th>Contact</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>
    ${rows.map(m => `<tr><td class="mono"><span class="mrow">${mPhotos(m.machine_no)[0] ? imgTag(mPhotos(m.machine_no)[0].path, '', 'mthumb') : ''}<a class="folio" href="?m=${encodeURIComponent(m.machine_no)}" data-scan="${esc(m.machine_no)}">${esc(m.machine_no)}</a></span></td><td>${esc(m.machine_name)}${m.parent_machine ? '<br>' + parentTag(m) : ''}${kidsOf(m.machine_no).length ? `<br><span class="sub">อุปกรณ์ประกอบ ${kidsOf(m.machine_no).length} รายการ</span>` : ''}</td><td>${esc(m.model)}</td><td class="mono">${esc(m.serial_number)}</td><td>${esc(m.machine_type)}</td><td>${esc(m.location)}</td><td><span class="pill ${m.status === 'Active' ? 's-confirm' : m.status === 'Maintenance' ? 's-wait' : 's-done'}">${esc(m.status)}</span></td><td class="u-${esc(m.priority)}">${esc(m.priority)}</td><td>${esc(m.maintenance_type)}</td><td>${esc(nm(m.responsibility))}</td><td>${esc(m.supplier)}</td><td>${esc(m.contact_person)}<br><span class="sub">${esc(m.phone)}</span></td>${isAdmin() ? `<td class="row-actions"><button class="btn ghost sm" data-medit="${esc(m.machine_no)}">แก้ไข</button><button class="btn ghost sm" data-qr="${esc(m.machine_no)}">QR</button><button class="btn ghost sm bad-t" data-mdel="${esc(m.machine_no)}">ลบ</button></td>` : ''}</tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">ยังไม่มีข้อมูลเครื่องจักร</div>'}`;
  },

  cal() {
    if (S.calView === 'month') return calMonth();
    if (S.calView === 'week') return calWeek();
    const all = planList(), stf = (CAL_ST.find(c => c[0] === (S.calSt || 'all')) || CAL_ST[0])[2], p = all.filter(x => calMatch(x) && stf(x));
    const st = d => d < 0 ? `<span class="pill s-rej">เกินกำหนด ${-d} วัน</span>` : d <= 90 ? `<span class="pill s-wait">อีก ${d} วัน · ขั้น ${tierOf(d)}</span>` : `<span class="pill s-confirm">อีก ${d} วัน</span>`;
    return `<div class="h-row"><h1>แผน PM / CAL</h1>${calToggle()}${D.pmAuto === false ? '<span class="pill s-wait" title="ผู้ดูแลระบบปิดไว้ · กดปุ่ม “เปิดใบงาน” ในแต่ละแถวเมื่อพร้อมเริ่มงาน">เปิดใบงานอัตโนมัติ: ปิด</span>' : '<span class="sub">ระบบเปิดใบงานอัตโนมัติเมื่อเหลือ 90 วัน และแจ้งเตือน 3 ขั้น</span>'}${calMenu()}</div>
    <div class="note" style="margin-bottom:14px">ขั้น 1 (≤ 3 เดือน): Member ผู้รับผิดชอบ · ขั้น 2 (≤ 2 เดือน): + Foreman Day · ขั้น 3 (≤ 1 เดือน): + Manager · เตือนทุกวันจนกว่า Member จะกด “เริ่มดำเนินการ” ในใบงาน</div>
    ${all.length ? calFilterBar(all, true) + `<p class="sub" style="margin:0 0 8px">แสดง ${p.length} จาก ${all.length} รายการ</p>` : ''}
    ${p.length ? `<div class="tbl-wrap"><table><thead><tr><th>Machine</th><th>ประเภท</th><th>ครั้งล่าสุด</th><th>Interval</th><th>ครบกำหนด</th><th>สถานะ</th><th>Member</th><th>ใบงาน</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>
    ${p.map(x => `<tr><td><b class="mono">${esc(x.m.machine_no)}</b> ${esc(x.m.machine_name)}<br><span class="sub">${esc(x.m.location)}</span>${x.m.parent_machine ? ' · ' + parentTag(x.m) : ''}</td><td>${x.kind}<br><button class="btn ghost sm" data-tag="${esc(x.m.machine_no)}|${x.kind}" title="พิมพ์ Tag ${x.kind}">Tag</button></td><td class="num">${fd(x.last)}</td><td class="num">${x.iv} เดือน</td><td class="num">${fd(x.next)}</td><td>${st(x.days)}</td><td>${esc(nm(x.m.responsibility))}</td><td>${x.job ? `<a class="folio" href="#" data-open="${esc(x.job.id)}">${esc(x.job.id)}</a><br>${pill(x.job.status)}${x.job.action_at ? '' : '<br><span class="sub">ยังไม่เริ่มดำเนินการ</span>'}` : `<span class="sub">-</span>${canOpenPm(x.m) ? `<br><button class="btn ghost sm" data-pmopen="${esc(x.m.machine_no)}|${x.kind}">เปิดใบงาน</button>` : ''}`}</td>${isAdmin() ? `<td><button class="btn ghost sm" data-done="${esc(x.m.machine_no)}|${x.kind}" title="แก้วันที่ทำล่าสุดเป็นวันนี้">ทำแล้ววันนี้</button></td>` : ''}</tr>`).join('')}
    </tbody></table></div>` : (all.length ? '<div class="empty">ไม่พบรายการตามตัวกรอง</div>' : '<div class="empty">ยังไม่มีแผน PM/CAL — ใส่วันที่ล่าสุดและ Interval ในหน้าเครื่องจักร</div>')}`;
  },

  parts() {
    if (!D.hasParts) return `<div class="h-row"><h1>คลังอะไหล่</h1></div><div class="empty">ยังไม่ได้เปิดคลังอะไหล่ · ผู้ดูแลระบบ รัน supabase/install.sql ใน Supabase</div>`;
    let rows = D.parts;
    if (S.pfilter === 'off') rows = rows.filter(x => x.active === false); else rows = rows.filter(x => x.active !== false);
    const match = x => seek([x.part_no, x.name, x.spec, x.location, x.vendor, ...(x.machines || [])].join(' '), S.pq);
    rows = rows.filter(match);
    const value = D.parts.reduce((a, x) => a + Number(x.stock || 0) * Number(x.unit_price || 0), 0), low = lowParts();
    const openPR = D.requests.filter(q => q.job_type === 'purchase' && OPEN(q.status));
    const table = list => list.length ? `<div class="tbl-wrap"><table class="cardtbl"><thead><tr><th>Part no</th><th>ชื่อ / Spec</th><th class="num">คงเหลือ</th><th class="num">Min / Max</th><th>ที่เก็บ</th><th class="num">ราคา/หน่วย</th><th>ใช้กับเครื่อง</th><th></th></tr></thead><tbody>
      ${list.map(x => { const lo = x.min_qty != null && Number(x.stock) <= Number(x.min_qty); return `<tr class="prow" data-pdetail="${esc(x.part_no)}"><td class="mono" data-label="Part no"><a href="#" class="folio">${esc(x.part_no)}</a></td><td class="c-main">${esc(x.name)}<br><span class="sub">${esc(x.spec || '')}${x.vendor ? ' · ' + esc(x.vendor) : ''}</span></td>
      <td class="num" data-label="คงเหลือ"><span class="pill ${lo ? 's-rej' : 's-confirm'}">${qty(x.stock)} ${esc(x.unit)}${lo ? ' · ต่ำกว่า Min' : ''}</span></td><td class="num" data-label="Min / Max">${x.min_qty ?? '-'} / ${x.max_qty ?? '-'}</td><td data-label="ที่เก็บ">${esc(x.location || '-')}</td><td class="num" data-label="ราคา/หน่วย">${x.unit_price != null ? num2(x.unit_price) : '-'}</td>
      <td data-label="เครื่อง">${(x.machines || []).map(no => `<a href="#" class="folio" data-scan="${esc(no)}">${esc(no)}</a>`).join(', ') || '-'}</td>
      <td class="row-actions">${canCreate() ? (Number(x.stock) > 0 ? `<button class="btn ghost sm" data-pissue="${esc(x.part_no)}">เบิก</button>` : `<button class="btn ghost sm" data-pbuy="${esc(x.part_no)}">ขอซื้อ</button>`) : ''}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<div class="empty">ไม่พบอะไหล่</div>';
    return `<div class="h-row"><h1>คลังอะไหล่</h1><span class="sub">${D.parts.length} รายการ · มูลค่าคงคลัง ${num2(value)} บาท</span><span class="sp"></span>
      ${canCreate() ? '<button class="btn" id="prNew">+ คำขอซื้อ</button>' : ''}${moreMenu([canCreate() ? '<button class="mi" id="ptIssue">เบิกอะไหล่ (ไม่มีใบงาน)</button>' : '', canParts() ? '<button class="mi" id="ptAdd">+ เพิ่มอะไหล่ใหม่</button>' : ''])}</div>
    ${tabs('parts', [
      ['reg', 'ทะเบียนอะไหล่', `<div class="fbar">${[['all', 'ใช้งาน', D.parts.filter(x => x.active !== false).length], ['off', 'เลิกใช้', D.parts.filter(x => x.active === false).length]].map(([k, l, n]) => `<button class="chip ${(S.pfilter === 'off' ? 'off' : 'all') === k ? 'on' : ''}" data-pfilter="${k}">${l} <span class="sub">${n}</span></button>`).join('')}
        <div class="sp"></div><label class="sr" for="pq">ค้นหาอะไหล่</label><input id="pq" class="search" placeholder="ค้นหา Part no / ชื่อ / เครื่อง / Rack" value="${esc(S.pq || '')}"></div>
        <p class="sub" style="margin:0 0 8px">กดที่รายการเพื่อดูประวัติ ปรับยอด หรือแก้ไข</p>${table(rows)}`],
      ['low', 'ต่ำกว่า Min', `${low.length && canCreate() ? '<div class="btns" style="margin-bottom:10px"><button class="btn" id="prLow">ขอซื้อทุกรายการที่ต่ำกว่า Min</button></div>' : ''}${low.length ? table(low) : '<div class="empty">ไม่มีอะไหล่ที่ต่ำกว่า Min</div>'}`, low.length],
      ['pr', 'คำขอซื้อที่ยังไม่ปิด', openPR.length ? taskTable(openPR) : '<div class="empty">ไม่มีคำขอซื้อค้าง</div>', openPR.length]])}`;
  },

  checks() { return ckPage(); },
  map() { return mapPage(); },
  sap() { return sapPage(); },
  guides() { return guidePage(); },
  booking() { return bookingPage(); },
  crew() { return crewPage(); },
  shift() { return shiftPage(); },
  duty() { return dutyPage(); },
  vscore() { return vscorePage(); },
  contracts() { return contractPage(); },
  repeat() { return repeatPage(); },
  budget() { return budgetPage(); },
  docs() {
    const cur = D.docs.filter(d => !d.replaced_by), old = D.docs.filter(d => d.replaced_by), miss = noWi(), kinds = ['all', ...new Set(cur.map(d => d.kind))], isMiss = S.docKind === '#nowi';
    let rows = S.docKind === '#old' ? old : cur;
    if (S.docKind !== 'all' && S.docKind[0] !== '#') rows = rows.filter(d => d.kind === S.docKind);
    if (S.docQ) rows = rows.filter(d => seek([d.title, d.doc_no, d.machine_no, d.tags, M(d.machine_no).machine_name].join(' '), S.docQ));
    const canWrite = is('admin', 'foreman_day', 'manager');
    const hist = S.docQ ? D.requests.filter(q => q.status === 'closed' && seek([q.machine_no, q.symptom, q.root_cause, q.fix_detail].join(' '), S.docQ)) : [];
    return `<div class="h-row"><h1>คลังเอกสารและความรู้</h1><span class="sub">${cur.length} รายการ</span>${canWrite ? '<button class="btn" id="dAdd">+ เพิ่มเอกสาร</button>' : ''}</div>
    <div class="fbar">${kinds.map(k => `<button class="chip ${S.docKind === k ? 'on' : ''}" data-kind="${esc(k)}">${k === 'all' ? 'ทั้งหมด' : esc(k)}</button>`).join('')}${old.length ? `<button class="chip ${S.docKind === '#old' ? 'on' : ''}" data-kind="#old">ฉบับเก่า <span class="sub">${old.length}</span></button>` : ''}<button class="chip ${isMiss ? 'on' : ''}" data-kind="#nowi">เครื่องที่ยังไม่มี WI <span class="sub">${miss.length}</span></button><div class="sp"></div><label class="sr" for="dq">ค้นหาเอกสาร</label><input id="dq" class="search" placeholder="ค้นหา รหัสเครื่อง / อาการ" value="${esc(S.docQ)}"></div>
    ${isMiss ? noWiList(miss, canWrite) : rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>เอกสาร</th><th>ประเภท</th><th>เครื่องจักร</th><th>อัปเดต</th><th></th></tr></thead><tbody>
    ${rows.map(d => `<tr><td><span class="folio">${esc(d.title)}</span> ${d.restricted ? '<span class="lock">จำกัดสิทธิ์</span>' : ''}<br><span class="sub">${esc([docRef(d), d.tags].filter(Boolean).join(' · '))}</span></td><td>${esc(d.kind)}</td><td class="mono">${esc(d.machine_no || '-')}</td><td class="num">${fd(d.created_at, false)}${d.valid_until ? `<br>${validPill(d.valid_until)}` : ''}</td><td class="row-actions"><button class="btn ghost sm" data-doc="${d.id}">เปิด</button>${canWrite ? `${d.replaced_by ? '' : `<button class="btn ghost sm" data-docrev="${d.id}">ออกฉบับใหม่</button>`}<button class="btn ghost sm" data-docedit="${d.id}">แก้ไข</button><button class="btn ghost sm" data-docdel="${d.id}">ลบ</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">ไม่พบเอกสาร</div>'}
    ${hist.length ? `<h3 class="sec">ประวัติการซ่อมที่เกี่ยวข้อง (${hist.length})</h3>${taskTable(hist)}` : ''}`;
  },

  vendors() {
    if (!D.hasParts) return '<div class="empty">ยังไม่ได้เปิดใช้ทะเบียน Vendor · ผู้ดูแลระบบ รัน supabase/install.sql</div>';
    let rows = D.vendors.slice();
    if (S.vq) rows = rows.filter(v => seek([v.name, v.work_type, v.contact_person, v.phone, v.email, ...(v.machines || [])].join(' '), S.vq));
    return `<div class="h-row"><h1>Vendor</h1><span class="sub">${D.vendors.length} ราย · 1 ราย ผูกได้หลายเครื่อง กดชื่อเพื่อแก้ไข</span>${canCreate() ? '<button class="btn" id="vAdd">+ เพิ่ม Vendor</button>' : ''}</div>
    <div class="fbar"><span class="sub">นำเข้าหลายรายพร้อมกันได้จากชีท Vendors ในไฟล์ Excel (เมนู เครื่องจักร → นำเข้าจาก Excel)</span><div class="sp"></div><label class="sr" for="vq">ค้นหา Vendor</label><input id="vq" class="search" placeholder="ค้นหา ชื่อ / เครื่อง / เบอร์" value="${esc(S.vq || '')}"></div>
    ${rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>Vendor</th><th>ประเภทงาน</th><th>ผู้ติดต่อ</th><th>ติดต่อ</th><th>ใช้กับเครื่อง</th></tr></thead><tbody>${rows.map(v => `<tr class="${v.active === false ? 'off' : ''}"><td><a href="#" class="folio" data-vedit="${esc(v.name)}">${esc(v.name)}</a></td><td>${esc(v.work_type || '-')}</td><td>${esc(v.contact_person || '-')}</td>
      <td>${v.phone ? String(v.phone).split(/[,/]/).map(p => `<a href="${esc(telHref(p.trim()))}">${esc(p.trim())}</a>`).join('<br>') : ''}${v.email ? `${v.phone ? '<br>' : ''}<a href="mailto:${esc(v.email)}">${esc(v.email)}</a>` : ''}${!v.phone && !v.email ? '-' : ''}</td>
      <td>${(v.machines || []).length ? `<span class="pill s-queue">${v.machines.length} เครื่อง</span> <span class="sub">${v.machines.slice(0, 4).map(esc).join(', ')}${v.machines.length > 4 ? ' …' : ''}</span>` : '<span class="sub">ยังไม่ได้เลือกเครื่อง</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มี Vendor</div>'}`;
  },

  flow() {
    if (!D.logsAll) ensureLogs();
    const kinds = [['all', 'ทั้งหมด'], ['repair', 'งานซ่อม'], ['pmcal', 'PM / CAL'], ['purchase', 'คำขอซื้อ']];
    const cnt = k => D.requests.filter(q => OPEN(q.status) && (k === 'all' || flowKind(q) === k)).length;
    const b = flowBoard();
    return `<div class="h-row"><h1>ใบงาน · Flow</h1>${listToggle()}<span class="sub">งานที่ยังไม่ปิด ${cnt('all')} ใบ · กดกล่องเพื่อดูรายการ${D.logsAll ? '' : ' · กำลังโหลดเวลาในแต่ละขั้น…'}</span></div>
    <div class="fbar">${kinds.map(([k, l]) => `<button class="chip ${(S.fkind || 'all') === k ? 'on' : ''}" data-fkind="${k}">${l} <span class="sub">${cnt(k)}</span></button>`).join('')}</div>
    ${b.html}
    <div class="note" style="margin-bottom:14px">สีเขียว = มีงานอยู่ในขั้นนี้ · สีส้ม = มีงานค้าง (อยู่ในขั้นเดิมเกิน 3 วัน · PM/CAL เหลือ ≤ 30 วันแล้วยังไม่เริ่ม) · ตัวเลข = จำนวนใบงานตอนนี้</div>
    ${b.pick ? `<h3 class="sec">${esc(b.pickLabel)} (${b.pick.length})</h3>${taskTable(b.pick.slice().sort((x, y) => isStuck(y) - isStuck(x) || stageAge(y) - stageAge(x)), 'ไม่มีใบงานในขั้นนี้')}` : ''}`;
  },

  // ภาพรวมสำหรับหัวหน้า / ผู้บริหาร: สถานะเครื่อง · งานซ่อม (กำหนดเสร็จ) · PM / CAL
  dash() {
    const f = S.dashType || 'all', inF = m => f === 'all' || (f === 'test' ? m.machine_type === 'เครื่องทดสอบ' : m.machine_type !== 'เครื่องทดสอบ');
    const ms = D.machines.filter(m => m.status !== 'Inactive' && inF(m)), mset = new Set(ms.map(m => m.machine_no));
    const inSet = q => f === 'all' || mset.has(q.machine_no);
    const repair = q => !['pmcal', 'purchase'].includes(q.job_type);
    const open = D.requests.filter(q => OPEN(q.status) && repair(q) && (!q.machine_no || mset.has(q.machine_no)) && (f === 'all' || q.machine_no));
    const plan = planList().filter(x => mset.has(x.m.machine_no));
    const calLate = new Set(plan.filter(x => x.kind === 'CAL' && x.days < 0).map(x => x.m.machine_no));
    const st = m => { const js = open.filter(q => q.machine_no === m.machine_no); return calBan(m.machine_no) ? 'ban' : js.some(q => q.machine_down) ? 'down' : calLate.has(m.machine_no) ? 'cal' : js.length ? 'issue' : 'ok'; };
    const cnt = { ok: 0, issue: 0, down: 0, cal: 0, ban: 0 }; ms.forEach(m => cnt[st(m)]++);
    const SM = [['ok', 'พร้อมใช้งาน', 'ไม่มีงานซ่อมค้าง'], ['issue', 'ใช้ได้ มีงานค้าง', 'แจ้งซ่อมแล้ว เครื่องยังใช้งานได้'], ['down', 'หยุดซ่อม', 'เครื่องหยุด รอซ่อมหรือกำลังซ่อม'], ['cal', 'CAL เกินกำหนด', 'งดใช้ผลทดสอบจนกว่าจะสอบเทียบ'], ...(cnt.ban ? [['ban', 'ห้ามใช้', 'สอบเทียบไม่ผ่าน']] : [])];
    const banRows = ms.map(m => calBan(m.machine_no)).filter(Boolean);
    const waitOf = q => q.hold_reason ? 'พักงาน · ' + q.hold_reason : SL[q.status];
    const downRows = open.filter(q => q.machine_down).sort((a, b) => new Date(a.down_since || a.created_at) - new Date(b.down_since || b.created_at));
    const now = new Date(), d30 = now - 30 * 864e5, mon0 = new Date(now.getFullYear(), now.getMonth(), 1);
    const closedR = D.requests.filter(q => q.status === 'closed' && repair(q) && q.job_type !== 'self_fix' && (!q.machine_no || mset.has(q.machine_no)));
    const late = open.filter(q => sla(q)?.state === 'late');
    const closedMon = closedR.filter(q => new Date(q.end_at || q.updated_at) >= mon0).length;
    const slaDone = closedR.filter(q => sla(q) && new Date(q.end_at || q.updated_at) >= d30);
    const avgD = slaDone.length ? slaDone.reduce((a, q) => a + (new Date(q.end_at || q.updated_at) - new Date(q.created_at)) / 864e5, 0) / slaDone.length : 0;
    const stg = ['pending_fd', 'returned', 'wait_admin', 'ext_repair', 'quotation', 'memo_approval', 'memo_rejected', 'po_vendor'].map(k => { const r = open.filter(q => q.status === k); return [k, r.length, r.filter(q => sla(q)?.state === 'late').length, r.filter(q => q.hold_reason).length]; }).filter(x => x[1]);
    const mx = Math.max(1, ...stg.map(x => x[1]));
    const y = now.getFullYear(), pmc = D.requests.filter(q => q.job_type === 'pmcal' && (!q.machine_no || mset.has(q.machine_no)));
    const doneY = k => pmc.filter(q => q.pmcal_kind === k && q.status === 'closed' && new Date(q.end_at || q.updated_at).getFullYear() === y);
    const kpi = k => { const dn = doneY(k), ok = dn.filter(q => !q.due_date || localDay(q.end_at || q.updated_at) <= q.due_date).length, pk = plan.filter(x => x.kind === k);
      return { k, done: dn.length, pct: dn.length ? Math.round(ok / dn.length * 100) : null, late: pk.filter(x => x.days < 0).length, soon: pk.filter(x => x.days >= 0 && x.days <= 30).length }; };
    // ครบกำหนดรายเดือน = งานที่ปิดแล้ว (ตาม due_date) + รอบที่ยังไม่ถึง (ต่อรอบตาม Interval จนสิ้นปี) · ทำแล้ว = ปิดงานในเดือนนั้น
    const due = Array(12).fill(0), done = Array(12).fill(0);
    pmc.filter(q => q.status === 'closed').forEach(q => { const e = new Date(q.end_at || q.updated_at); if (e.getFullYear() === y) done[e.getMonth()]++; if (q.due_date && +q.due_date.slice(0, 4) === y) due[+q.due_date.slice(5, 7) - 1]++; });
    plan.forEach(x => { for (let d = x.next; +d.slice(0, 4) <= y; d = addMonths(d, x.iv)) { if (+d.slice(0, 4) === y) due[+d.slice(5, 7) - 1]++; if (!x.iv) break; } });
    const cmx = Math.max(1, ...due, ...done);
    const sel = (k, l) => `<button class="btn ${f === k ? '' : 'ghost'} sm" data-dash="${k}">${l}</button>`;
    return `<div class="h-row"><h1>ภาพรวมงานบำรุงรักษา</h1><span class="sub">ข้อมูล ณ ${fdt(now)} · อัปเดตเองทุก 1 นาที</span>
      <span class="dash-f">${sel('all', 'ทั้งหมด')}${sel('test', 'เครื่องทดสอบ')}${sel('mc', 'เครื่องจักร / Mold / อื่นๆ')}<button class="btn ghost sm" id="dashPrint">พิมพ์ / PDF</button></span></div>
    ${memoBox()}
    <section class="box dash-sec"><div class="dash-h"><h2>สถานะเครื่องจักร</h2><span class="sub">${ms.length} เครื่องที่ใช้งาน · ไม่นับเครื่อง Inactive</span></div>
      <div class="dash-bar" role="img" aria-label="${SM.map(([k, l]) => l + ' ' + cnt[k]).join(' · ')}">${SM.map(([k]) => cnt[k] ? `<i class="ms-${k}" style="flex:${cnt[k]} 1 0"></i>` : '').join('')}</div>
      <div class="dash-tiles">${SM.map(([k, l, h]) => `<div class="dash-tile"><span><i class="dot ms-${k}"></i>${l}</span><b data-count="${cnt[k]}">${cnt[k]}</b><small>${h}</small></div>`).join('')}</div>
      ${banRows.length ? `<h3 class="sec">ห้ามใช้ · สอบเทียบไม่ผ่าน (${banRows.length})</h3><div class="tbl-wrap"><table><thead><tr><th>เครื่อง</th><th>วันที่สอบเทียบ</th><th>จุดที่ไม่ผ่าน</th><th>หมายเหตุ</th></tr></thead><tbody>${banRows.map(r => `<tr class="click" data-scan="${esc(r.machine_no)}"><td><b class="mono">${esc(r.machine_no)}</b><br><span class="sub">${esc(M(r.machine_no).machine_name || '')}</span></td><td class="num">${dmy(r.cal_date)}</td><td>${esc(calNgText(r) || '-')}</td><td>${esc(r.note || '-')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <h3 class="sec">เครื่องที่หยุดอยู่ตอนนี้ · รออะไร (${downRows.length})</h3>
      ${downRows.length ? `<div class="tbl-wrap"><table><thead><tr><th>เครื่อง</th><th>อาการ</th><th>หยุดมาแล้ว</th><th>กำลังรอ</th><th>ผู้ดำเนินการถัดไป</th><th>ความเร่งด่วน</th><th>กำหนดเสร็จ</th></tr></thead><tbody>
      ${downRows.map(q => `<tr class="click" data-open="${esc(q.id)}"><td><b class="mono">${esc(q.machine_no)}</b><br><span class="sub">${esc(M(q.machine_no).machine_name || '')}</span></td><td>${esc(String(q.symptom || '').slice(0, 70))}<br><span class="sub folio">${esc(q.id)}</span></td><td class="num">${dur(now - new Date(q.down_since || q.created_at))}</td><td><span class="pill s-wait">${esc(waitOf(q))}</span></td><td>${esc(ownerText(q))}</td><td><span class="u-${esc(q.urgency)}">${esc(q.urgency)}</span></td><td>${dueBadge(q) || '<span class="sub">ไม่นับกำหนด</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ไม่มีเครื่องหยุดตอนนี้</div>'}
    </section>
    ${ckDash(ms)}
    <div class="dash-2">
      <section class="box dash-sec"><h2>งานแจ้งซ่อม</h2>
        <div class="dash-kpi"><div><span>เปิดอยู่</span><b>${open.length}</b></div><div><span>เกินกำหนด</span><b class="${late.length ? 'u-Critical' : ''}">${late.length}</b></div><div><span>ปิดเดือนนี้</span><b>${closedMon}</b></div><div><span>เวลาซ่อมเฉลี่ย 30 วัน</span><b>${avgD ? avgD.toFixed(1) + ' วัน' : '-'}</b></div></div>
        <div class="dash-h"><h3>ใบงานเปิดอยู่ แยกตามขั้น</h3><span class="legend"><span><i class="lg-ok"></i>ทันกำหนด / ไม่นับ</span><span><i class="lg-late"></i>เกินกำหนด</span></span></div>
        ${stg.length ? stg.map(([k, n, l, h]) => `<div class="stg"><span>${SL[k]}${h ? ` <small class="sub">(พัก ${h})</small>` : ''}</span><span class="stg-b"><i class="lg-ok" style="width:${(n - l) / mx * 100}%"></i><i class="lg-late" style="width:${l / mx * 100}%"></i></span><b class="num">${n}</b></div>`).join('') : '<div class="empty">ไม่มีใบงานค้าง</div>'}
        <h3 class="sec">กำหนดเสร็จตามความเร่งด่วน</h3>
        <div class="dash-sla">${OPT.prio.map(u => { const o = open.filter(q => q.urgency === u && sla(q)), c = slaDone.filter(q => q.urgency === u); return `<div><span class="u-${u}">${u} · ภายใน ${SLA_DAYS[u]} วัน</span><span>เปิดอยู่ <b>${o.length}</b> · เกิน <b class="u-Critical">${o.filter(q => sla(q).state === 'late').length}</b></span><small class="sub">ทันกำหนด 30 วันล่าสุด ${c.length ? Math.round(c.filter(q => !isLate(q)).length / c.length * 100) + '%' : '-'}</small></div>`; }).join('')}</div>
        <p class="sub" style="margin:8px 0 0">นับเฉพาะงานซ่อม Normal · ไม่นับงานจ้าง Vendor (Special), PM / CAL, คำขอซื้อ และช่วงพักงาน</p>
      </section>
      <section class="box dash-sec"><h2>PM / CAL ปี ${y}</h2>
        <div class="dash-pm">${['PM', 'CAL'].map(k => { const x = kpi(k); return `<div><div class="dash-h"><b>${k}</b><b class="pm-pct">${x.pct == null ? '-' : x.pct + '%'}</b></div><small class="sub">ทำตรงเวลา ${x.done} งานที่ปิดปีนี้</small><span>เกินกำหนด <b class="${x.late ? 'u-Critical' : ''}">${x.late}</b> · ครบใน 30 วัน <b>${x.soon}</b></span></div>`; }).join('')}</div>
        <div class="dash-h"><h3>ครบกำหนด กับ ทำแล้ว รายเดือน</h3><span class="legend"><span><i class="lg-plan"></i>ครบกำหนด</span><span><i class="lg-ok"></i>ทำแล้ว</span></span></div>
        <div class="pmchart" role="img" aria-label="PM / CAL ครบกำหนดกับทำแล้วรายเดือน ปี ${y}">${TH.map((t, i) => `<div><span class="mc-b"><i class="lg-plan" style="height:${Math.round(due[i] / cmx * 104)}px" title="ครบกำหนด ${due[i]}"></i><i class="lg-ok" style="height:${Math.round(done[i] / cmx * 104)}px" title="ทำแล้ว ${done[i]}"></i></span><small>${t}</small></div>`).join('')}</div>
        <h3 class="sec">ต้องตามต่อ</h3>
        ${plan.filter(x => x.days <= 30).slice(0, 8).map(x => `<div class="dash-up" ${x.job ? `data-open="${esc(x.job.id)}"` : ''}><span class="pill ${x.kind === 'CAL' ? 's-wait' : 's-queue'}">${x.kind}</span><b class="mono">${esc(x.m.machine_no)}</b><span class="sub">${esc(x.m.machine_name || '')}</span><span class="${x.days < 0 ? 'u-Critical' : 'sub'}">${x.days < 0 ? 'เกินกำหนด ' + (-x.days) + ' วัน' : 'ครบ ' + fd(x.next)}</span></div>`).join('') || '<div class="empty">ไม่มีงานใน 30 วันข้างหน้า</div>'}
      </section>
      <section class="box dash-sec dial-box"><h2>PM / CAL ไม่เกินกำหนด</h2>${plan.length ? dial(plan.filter(x => x.days >= 0).length, plan.length, 'ตรงเวลา', `${plan.filter(x => x.days >= 0).length} จาก ${plan.length} แผน · เกินกำหนด ${plan.filter(x => x.days < 0).length}`) : '<div class="empty">ยังไม่มีแผน PM / CAL</div>'}</section>
      <section class="box dash-sec"><h2>งานเข้า / ปิด รายสัปดาห์</h2>${weekChart(D.requests.filter(inSet))}</section>
      ${visitsCard(inSet)}
    </div>`;
  },

  report() {
    const c = D.requests.filter(q => q.status === 'closed');
    const timed = c.filter(q => q.start_at && q.end_at);
    const mttr = timed.length ? timed.reduce((a, q) => a + (new Date(q.end_at) - new Date(q.start_at)) / 36e5, 0) / timed.length : 0;
    const dt = c.reduce((a, q) => a + (q.downtime_min || 0), 0), cost = c.reduce((a, q) => a + Number(q.cost_thb || 0), 0);
    const p = planList(); const onTime = p.length ? Math.round(p.filter(x => x.days >= 0).length / p.length * 100) : 0;
    const byType = {}; D.requests.forEach(q => { const k = jobType(q); byType[k] = (byType[k] || 0) + 1; });
    const byCost = {}; c.forEach(q => { byCost[q.machine_no] = (byCost[q.machine_no] || 0) + Number(q.cost_thb || 0); });
    const cnt = {}; D.requests.forEach(q => { cnt[q.machine_no] = (cnt[q.machine_no] || 0) + 1; });
    const bars = (o, unit, label = k => `<b class="mono">${esc(k)}</b> <span class="sub">${esc(M(k).machine_name || '')}</span>`) => { const e = Object.entries(o).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 8); if (!e.length) return '<div class="empty">ยังไม่มีข้อมูล</div>'; const mx = Math.max(...e.map(x => x[1])); return `<div class="bars">${e.map(([k, v]) => `<div class="bar"><span>${label(k)}</span><div class="tr"><div class="fl" style="width:${v / mx * 100}%"></div></div><span class="v">${v.toLocaleString()} ${unit}</span></div>`).join('')}</div>`; };
    return `<div class="h-row"><h1>รายงาน</h1><span class="sub">ข้อมูลทั้งหมดในระบบ</span><button class="btn ghost" id="expReq">Export Excel</button></div>
    <div class="tiles">
      <div class="tile"><b>${D.requests.filter(q => OPEN(q.status)).length}</b><span>ใบงานค้าง</span></div>
      <div class="tile"><b>${mttr.toFixed(1)}</b><span>MTTR (ชม./งาน)</span></div>
      <div class="tile"><b>${dt.toLocaleString()}</b><span>Downtime (นาที)</span></div>
      <div class="tile"><b>${cost.toLocaleString()}</b><span>ค่าซ่อม (บาท)${c.some(costMiss) ? ` · <b class="u-Critical">ยังไม่กรอก ${c.filter(costMiss).length} ใบ</b>` : ''}</span></div>
      <div class="tile"><b data-count="${onTime}" data-suffix="%">${onTime}%</b><span>PM/CAL ไม่เกินกำหนด</span></div>
    </div>
    <div class="grid2">
      <div class="box"><h3>จำนวนใบงานตามประเภท</h3>${bars(byType, 'ใบ', k => esc(k))}</div>
      <div class="box"><h3>ค่าซ่อมตามเครื่อง (บาท)</h3>${bars(byCost, '')}</div>
      <div class="box"><h3>เครื่องที่แจ้งซ่อมบ่อย</h3>${bars(cnt, 'ครั้ง')}</div>
    </div>
    ${stageStatsHtml()}`;
  },

  admin() {
    const hasNotify = D.profiles.some(p => 'notify_email' in p);
    const fdSel = (id, v, dis) => `<select id="${id}" class="inp" ${dis ? 'disabled' : ''}><option value="">สำรองทุกประเภท</option>${opts(OPT.fdType, v)}</select>`;
    return `<div class="h-row"><h1>ผู้ใช้และสิทธิ์</h1><span class="sub">${D.profiles.length} คน · ใช้งาน ${activeUsers().length}</span><button class="btn" id="uAdd">+ เพิ่มผู้ใช้</button>
      <label class="btn ghost" for="uImport" style="cursor:pointer">นำเข้าผู้ใช้จาก Excel</label><input id="uImport" type="file" accept=".xlsx,.xls" hidden><button class="btn" id="backupBtn">สำรองข้อมูลทั้งหมด</button></div>
    <div class="note" style="margin-bottom:14px">กด <b>สำรองข้อมูลทั้งหมด</b> สัปดาห์ละครั้ง แล้วเก็บไฟล์ไว้ในโฟลเดอร์ของแผนก (ใบงาน, ประวัติ, เครื่องจักร, ผู้ใช้, เอกสาร อยู่ในไฟล์ Excel เดียว) · ไฟล์รูปและเอกสารแนบไม่รวมอยู่ในไฟล์นี้</div>
    <div class="note" style="margin-bottom:14px">ผู้ใช้เข้าระบบด้วยบัญชี Microsoft 365 ของบริษัท เฉพาะอีเมลในรายการนี้ที่ติ๊ก “ใช้งาน” เท่านั้นที่เข้าได้ · Foreman Day รับใบงานตามประเภทเครื่อง (Mold / อื่นๆ ใช้ของเครื่องจักร) · <b>บทบาท Admin</b> = รับงานจาก Foreman ไปแจ้งซ่อมใน SAP / K2 และออก PO เท่านั้น · <b>ผู้ดูแลระบบ</b> = ติ๊กเพิ่ม ได้สิทธิ์ทุกอย่าง (ผู้ใช้ เครื่องจักร ตั้งค่า แก้ / ลบใบงาน)</div>
    <div class="fbar"><label class="sr" for="uq">ค้นหาผู้ใช้</label><input id="uq" class="search" placeholder="ค้นหา ชื่อ / อีเมล / ชื่อย่อ / บทบาท" value="${esc(S.uq || '')}"><span class="sub" id="uqN" role="status"></span></div>
    <div class="tbl-wrap"><table><thead><tr><th>อีเมล</th><th>ชื่อที่แสดง</th>${hasShort() ? '<th title="อักษรย่อ/ชื่อเล่นในไฟล์ Excel เดิม ใส่ได้หลายชื่อคั่นด้วย , · ใช้จับคู่ตอนนำเข้า หน้าเว็บแสดงชื่อจริง">ชื่อย่อ</th>' : ''}<th>บทบาท</th><th>FD ดูแลประเภท</th><th title="สิทธิ์ทุกอย่าง: ผู้ใช้ เครื่องจักร ตั้งค่า แก้ / ลบใบงาน">ผู้ดูแลระบบ</th><th>อนุมัติ MEMO</th><th>ใช้งาน</th>${hasNotify ? '<th>รับอีเมล</th>' : ''}<th></th></tr></thead><tbody>
    ${D.profiles.map((p, i) => `<tr class="${p.active === false ? 'off' : ''}" data-uq="${esc([p.email, p.full_name, p.short_name, roleText(p)].join(' ').toLowerCase())}"><td>${esc(p.email)}</td>
      <td><label class="sr" for="pn${i}">ชื่อ</label><input id="pn${i}" class="inp" value="${esc(p.full_name || '')}"></td>${hasShort() ? `<td><label class="sr" for="psn${i}">ชื่อย่อ</label><input id="psn${i}" class="inp short-inp" maxlength="20" value="${esc(p.short_name || '')}" placeholder="เช่น MM หรือ TON, Pang"></td>` : ''}
      <td><label class="sr" for="pr${i}">บทบาท</label><select id="pr${i}" class="inp" data-rolesel="${i}">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${p.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td><label class="sr" for="pf${i}">Foreman Day ดูแลประเภท</label>${fdSel('pf' + i, p.fd_type, p.role !== 'foreman_day')}</td>
      <td class="c"><label class="sr" for="pa${i}">ผู้ดูแลระบบ</label><input id="pa${i}" type="checkbox" ${p.is_admin ? 'checked' : ''}></td>
      <td class="c"><label class="sr" for="pm${i}">อนุมัติ MEMO</label><input id="pm${i}" type="checkbox" ${p.memo_approver ? 'checked' : ''}>${'memo_level' in p ? `<select id="pml${i}" class="inp lv-inp" aria-label="ระดับอนุมัติ"><option value="">ไม่ระบุระดับ</option>${AUTH.map(([, l], k) => `<option value="${k + 1}" ${p.memo_level === k + 1 ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}</td>
      <td class="c"><label class="sr" for="pact${i}">ใช้งาน</label><input id="pact${i}" type="checkbox" ${p.active !== false ? 'checked' : ''}></td>${hasNotify ? `<td class="c"><label class="sr" for="pne${i}">รับอีเมลแจ้งเตือน</label><input id="pne${i}" type="checkbox" ${p.notify_email !== false ? 'checked' : ''}></td>` : ''}
      <td class="row-actions"><button class="btn sm" data-psave="${i}">บันทึก</button><button class="btn ghost sm" data-pdel="${esc(p.email)}">ลบ</button></td></tr>`).join('')}
    </tbody></table></div>
    <h3 class="sec">เพิ่มผู้ใช้</h3>
    <form id="fPreset" class="form" style="max-width:900px">
      <div class="field"><label for="psEmail">อีเมล *</label><input id="psEmail" class="inp" type="email" required placeholder="name@${esc(C.ALLOWED_DOMAIN)}"></div>
      <div class="field"><label for="psName">ชื่อที่แสดง</label><input id="psName" class="inp"></div>
      ${hasShort() ? '<div class="field"><label for="psShort">ชื่อย่อ (ในไฟล์ Excel เดิม)</label><input id="psShort" class="inp" maxlength="20" placeholder="เช่น MM หรือ TON, Pang"></div>' : ''}
      <div class="field"><label for="psRole">บทบาท</label><select id="psRole" class="inp" data-rolesel="ps">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
      <div class="field"><label for="psFd">Foreman Day ดูแลประเภท</label>${fdSel('psFd', '', true)}</div>
      <div class="field"><span class="flabel">สิทธิ์เพิ่มเติม</span><label><input id="psAdmin" type="checkbox"> ผู้ดูแลระบบ (สิทธิ์ทุกอย่าง)</label><label><input id="psMemo" type="checkbox"> อนุมัติ MEMO ได้ (Manager App)</label></div>
      <div class="full"><button class="btn" type="submit">เพิ่มผู้ใช้</button></div>
    </form>`;
  },

  scan() {
    const m = M(S.scanNo);
    if (!m.machine_no) return '<div class="empty">ไม่พบเครื่องจักรนี้ในระบบ</div>';
    if (isOp()) return opScan(m);
    const js = D.requests.filter(q => q.machine_no === m.machine_no);
    const open = js.filter(q => OPEN(q.status));
    const closed = js.filter(q => q.status === 'closed');
    const repairs = closed.filter(q => q.job_type !== 'pmcal');
    const since = new Date(); since.setMonth(since.getMonth() - 12);
    const in12 = q => new Date(q.end_at || q.created_at) >= since;
    const r12 = repairs.filter(in12), p12 = closed.filter(q => q.job_type === 'pmcal' && in12(q));
    const sum = (a, k) => a.reduce((t, q) => t + Number(q[k] || 0), 0);
    const timed = repairs.filter(q => q.start_at && q.end_at);
    const mttr = timed.length ? timed.reduce((t, q) => t + (new Date(q.end_at) - new Date(q.start_at)) / 36e5, 0) / timed.length : null;
    const plan = planList().filter(x => x.m.machine_no === m.machine_no);
    const docs = D.docs.filter(d => d.machine_no === m.machine_no && !d.replaced_by);
    // 12 เดือนล่าสุด: จำนวนงานซ่อม + ค่าใช้จ่าย (ซ่อม / PM-CAL)
    const months = []; for (let i = 11; i >= 0; i--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); months.push({ y: d.getFullYear(), m: d.getMonth(), n: 0, rc: 0, pc: 0 }); }
    closed.forEach(q => { const d = new Date(q.end_at || q.created_at), x = months.find(k => k.y === d.getFullYear() && k.m === d.getMonth()); if (!x) return; if (q.job_type === 'pmcal') x.pc += Number(q.cost_thb || 0); else { x.n++; x.rc += Number(q.cost_thb || 0); } });
    const mx = Math.max(1, ...months.map(x => x.rc + x.pc)), mn = Math.max(1, ...months.map(x => x.n));
    const chart = `<div class="mchart" role="img" aria-label="ค่าใช้จ่ายและจำนวนงานซ่อม 12 เดือนล่าสุด">${months.map(x => `<div class="mcol" title="${TH[x.m]} ${x.y}: ซ่อม ${x.n} ครั้ง · ค่าซ่อม ${x.rc.toLocaleString()} · PM/CAL ${x.pc.toLocaleString()} บาท">
      <div class="mbar"><i class="pc" style="height:${x.pc / mx * 100}%"></i><i class="rc" style="height:${x.rc / mx * 100}%"></i></div>
      <span class="mcnt">${x.n || ''}</span><span class="mlbl">${TH[x.m]}</span></div>`).join('')}</div>
      <div class="legend"><span><i class="rc"></i>ค่าซ่อม</span><span><i class="pc"></i>ค่า PM/CAL</span><span class="sub">ตัวเลข = จำนวนครั้งที่ซ่อม</span></div>`;
    const stp = d => d < 0 ? `<span class="pill s-rej">เกิน ${-d} วัน</span>` : d <= 90 ? `<span class="pill s-wait">อีก ${d} วัน</span>` : `<span class="pill s-confirm">อีก ${d} วัน</span>`;
    return `<div class="h-row"><h1>${esc(m.machine_no)} · ${esc(m.machine_name)}</h1><span class="pill ${m.status === 'Active' ? 's-confirm' : m.status === 'Maintenance' ? 's-wait' : 's-done'}">${esc(m.status)}</span><span class="sp"></span>
      ${canCreate() ? `<button class="btn hide-phone" data-newfor="${esc(m.machine_no)}" data-primary="1">+ แจ้งซ่อมเครื่องนี้</button>` : ''}${moreMenu([
        isAdmin() ? `<button class="mi" data-medit="${esc(m.machine_no)}">แก้ไขข้อมูลเครื่อง</button>` : '',
        isAdmin() ? `<button class="mi" data-qr="${esc(m.machine_no)}">พิมพ์ QR / ออก QR ใหม่</button>` : '',
        m.pm_interval_month || m.cal_interval_month ? `<button class="mi" data-tag="${esc(m.machine_no)}">พิมพ์ Tag PM / CAL</button>` : '',
        D.hasMPhotos ? `<label class="mi" for="mpAdd">เพิ่มรูปเครื่อง</label>` : '',
        D.hasParts ? `<button class="mi" data-vlink="${esc(m.machine_no)}">+ Vendor</button>` : '',
        D.hasParts && canCreate() ? `<button class="mi" data-missue="${esc(m.machine_no)}">เบิกอะไหล่ใช้กับเครื่องนี้</button>` : ''])}</div>
    ${calBanBox(m, true)}
    ${stateCard(m)}${repBox(m.machine_no)}${repeatBox(m)}
    ${wiBtns(m)}
    ${mSummary(m, open, plan, docs)}
    <div class="mtop">${machineGallery(m)}${mInfo(m, plan)}</div>
    ${guideCard(m)}
    ${contractBox(m)}${crewCard(m)}${bookCard(m)}
    ${calCard(m)}
    ${mDocs(m, docs)}
    ${ckCard(m)}
    ${machineContacts(m)}
    ${(() => { const ks = kidsOf(m.machine_no); if (!ks.length) return ''; const pl = planList(); return `<h3 class="sec">อุปกรณ์ประกอบ (${ks.length})</h3><div class="tbl-wrap"><table><thead><tr><th>รหัส</th><th>ชื่อ</th><th>สถานะ</th><th>PM / CAL ครบกำหนด</th><th>ใบงานค้าง</th></tr></thead><tbody>${ks.map(k => { const ps = pl.filter(x => x.m.machine_no === k.machine_no), oj = D.requests.filter(q => q.machine_no === k.machine_no && OPEN(q.status)).length; return `<tr><td class="mono"><a href="?m=${encodeURIComponent(k.machine_no)}" class="folio" data-scan="${esc(k.machine_no)}">${esc(k.machine_no)}</a></td><td>${esc(k.machine_name)}<br><span class="sub">${esc(k.model || '')}${k.serial_number ? ' · S/N ' + esc(k.serial_number) : ''}</span></td><td><span class="pill ${k.status === 'Active' ? 's-confirm' : k.status === 'Maintenance' ? 's-wait' : 's-done'}">${esc(k.status)}</span></td><td>${ps.length ? ps.map(x => `${x.kind} ${fd(x.next, false)} ${stp(x.days)}`).join('<br>') : '<span class="sub">ไม่มีแผน</span>'}</td><td class="num">${oj || '-'}</td></tr>`; }).join('')}</tbody></table></div>`; })()}
    ${tabs('mach', [['open', 'ใบงานค้าง', `${open.length ? `<div class="jobs">${open.map(jobCard).join('')}</div>` : '<div class="empty">ไม่มีใบงานค้างของเครื่องนี้</div>'}`, open.length],
      ['dash', 'ภาพรวม 12 เดือน', `
    <div class="tiles">
      <div class="tile"><b>${r12.length}</b><span>ครั้งที่ซ่อม</span></div>
      <div class="tile"><b>${sum(r12, 'downtime_min').toLocaleString()}</b><span>Downtime (นาที)</span></div>
      <div class="tile"><b>${mttr == null ? '-' : mttr.toFixed(1)}</b><span>MTTR (ชม./งาน) ทั้งหมด</span></div>
      <div class="tile"><b>${sum(r12, 'cost_thb').toLocaleString()}</b><span>ค่าซ่อม (บาท)</span></div>
      <div class="tile"><b>${sum(p12, 'cost_thb').toLocaleString()}</b><span>ค่า PM/CAL (บาท)</span></div>
    </div>
    <div class="grid2">
      <div class="box"><h3>ค่าใช้จ่ายรายเดือน</h3>${closed.length ? chart : '<div class="empty">ยังไม่มีงานที่ปิดแล้ว</div>'}</div>
      <div class="box"><h3>แผน PM / CAL</h3>${plan.length ? `<dl class="kv">${plan.map(x => `<dt>${x.kind}</dt><dd>ล่าสุด ${fd(x.last)} · ทุก ${x.iv} เดือน<br>ครบกำหนด <b>${fd(x.next)}</b> ${stp(x.days)}${x.job ? ` · <a class="folio" href="#" data-open="${esc(x.job.id)}">${esc(x.job.id)}</a>` : ''}</dd>`).join('')}</dl>` : `<div class="empty">ไม่มีแผน (${esc(m.maintenance_type)})</div>`}
        ${vendorBox(m.machine_no)}
        ${(() => { const ps = D.parts.filter(x => (x.machines || []).includes(m.machine_no)); return `<h3 style="margin-top:14px">อะไหล่ / อุปกรณ์ของเครื่อง (${ps.length})</h3>${D.hasParts ? `<div class="btns" style="margin:6px 0">${canCreate() ? `<button class="btn ghost sm" data-missue="${esc(m.machine_no)}">เบิกใช้กับเครื่องนี้</button>` : ''}<button class="btn ghost sm" data-muse="${esc(m.machine_no)}">ประวัติเบิกใช้</button></div>` : ''}${ps.length ? `<div class="tbl-wrap"><table><thead><tr><th>Part no</th><th>ชื่อ</th><th class="num">คงเหลือ</th><th>ที่เก็บ</th></tr></thead><tbody>${ps.map(x => `<tr><td class="mono">${esc(x.part_no)}</td><td>${esc(x.name)}</td><td class="num"><span class="pill ${x.min_qty != null && Number(x.stock) <= Number(x.min_qty) ? 's-rej' : 's-confirm'}">${qty(x.stock)} ${esc(x.unit)}</span></td><td>${esc(x.location || '-')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="sub">ยังไม่มีอะไหล่ที่ผูกกับเครื่องนี้</div>'}`; })()}
    </div>
`],
      D.hasChecklist && (ckOf(m) || D.ckRuns.some(r => r.machine_no === m.machine_no)) ? ['ck', 'ตรวจประจำวัน', ckHistory(m.machine_no)] : null,
      (() => { const jp = jobPhotos(m.machine_no); return jp.length ? ['photos', 'รูปจากใบงาน', `<div class="mg-strip jp">${jp.map((x, i) => `<button class="mg-th" data-jpview="${i}" aria-label="รูปจาก ${esc(x.q.id)}">${imgTag(x.path, 'รูปจาก ' + x.q.id)}<span class="mg-cap">${esc(x.q.id)}</span></button>`).join('')}</div>`, jp.length] : null; })(),
      ['hist', 'ประวัติ', `
    ${closed.length ? `<div class="tbl-wrap"><table><thead><tr><th>เลขที่</th><th>ประเภท</th><th>อาการ / วิธีแก้</th><th>สาเหตุ</th><th>อะไหล่</th><th>Downtime</th><th>ค่าใช้จ่าย</th><th>เสร็จ</th></tr></thead><tbody>
      ${closed.map(q => `<tr class="click" data-open="${esc(q.id)}"><td class="mono">${esc(q.id)}</td><td>${esc(jobType(q))}</td><td>${esc(q.symptom)}<br><span class="sub">${esc(q.fix_detail || '')}</span></td><td>${esc(q.root_cause || '-')}</td><td>${esc(q.parts_used || '-')}</td><td class="num">${q.downtime_min ?? '-'}</td><td class="num">${q.cost_thb != null ? Number(q.cost_thb).toLocaleString() : '-'}</td><td class="num">${fd(q.end_at, false)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">ยังไม่มีประวัติ</div>'}`, closed.length]])}`;
  }
};

/* ---------- steps + memo chain ---------- */
/* ---------- ส่วนประกอบหน้าจอ: เมนู ⋯ · แท็บ · แถบปุ่มล่างจอ ---------- */
// เมนู ⋯ รวมปุ่มที่ใช้ไม่บ่อย (items = ปุ่ม html ที่ว่างได้)
// คำสั่งของหน้า: แสดงเป็นปุ่มให้เห็นทั้งหมด (เดิมซ่อนใน ⋯ แล้วผู้ใช้หาไม่เจอ)
const moreMenu = items => { const it = items.filter(Boolean); return it.length ? `<div class="tools ${it.length > 2 ? 'tools-row' : ''}" role="group" aria-label="คำสั่งของหน้านี้">${it.join('')}</div>` : ''; };
// แท็บ: list = [[key, label, html, count?]] · จำแท็บที่เลือกไว้ต่อกลุ่ม
S.tab = S.tab || {};
// รายการ: [key, ชื่อ, html, ตัวเลข, view] · มี view = แท็บที่พาไปอีกหน้า
function tabs(group, list) {
  const L = list.filter(Boolean); if (!L.length) return '';
  const cur = L.some(x => x[0] === S.tab[group]) ? S.tab[group] : L[0][0];
  return `<div class="tabs" role="tablist" data-tabs="${group}">${L.map(([k, l, , n, nav]) => `<button role="tab" class="${k === cur ? 'on' : ''}" aria-selected="${k === cur}" ${nav ? `data-nav="${nav}"` : `data-tabbtn="${group}:${k}"`}>${l}${n != null ? ` <span class="tn">${n}</span>` : ''}</button>`).join('')}</div>
    ${L.filter(x => !x[4]).map(([k, , h]) => `<div class="tpane ${k === cur ? 'on' : ''}" role="tabpanel" data-pane="${group}:${k}">${h}</div>`).join('')}`;
}
function bindTabs() {
  $$('[data-tabbtn]').forEach(b => b.onclick = () => {
    const [g, k] = b.dataset.tabbtn.split(':'); S.tab[g] = k;
    if (b.dataset.tabbtn === 'ck:sum') { const y = window.scrollY; render(); window.scrollTo(0, y); return; }   // หน้าสรุปคำนวณเมื่อเปิดดูเท่านั้น
    $$(`[data-tabbtn^="${g}:"]`).forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
    $$(`[data-pane^="${g}:"]`).forEach(x => x.classList.toggle('on', x.dataset.pane === b.dataset.tabbtn));
    buildActbar();
  });
}
// งานของฉันในใบงาน: หลายกล่องรวมเป็นกล่องเดียวแบบแท็บ · ปุ่มหลักของแต่ละกล่องติดป้าย mainbtns
function actionArea(html) {
  const t = document.createElement('template'); t.innerHTML = html;
  const boxes = [...t.content.children].filter(e => e.classList.contains('action'));
  boxes.forEach(b => { const rows = b.querySelectorAll('.btns'); if (rows.length) rows[rows.length - 1].classList.add('mainbtns'); });
  if (boxes.length < 2) return `<div id="actArea">${t.innerHTML}</div>`;
  const items = boxes.map((b, i) => { const h = b.querySelector('h3'); const label = h ? h.textContent.replace(/^ขั้นตอนของคุณ/, '').trim() : 'งาน ' + (i + 1); if (h) h.remove(); b.querySelector('.eyebrow-step')?.remove(); return [String(i), esc(label), b.innerHTML]; });
  return `<div id="actArea" class="box action multi"><p class="act-eyebrow">ขั้นตอนของคุณ · ${boxes.length} งาน</p>${tabs('act', items)}</div>`;
}
// แถบปุ่มล่างจอ (มือถือ): ปุ่มหลักของงานที่เปิดอยู่ หรือปุ่มที่ติด data-primary
function buildActbar() {
  $('#actbar')?.remove(); document.body.classList.remove('has-actbar');
  if (!['detail', 'scan'].includes(S.view)) return;
  let src = [...$$('#actArea .tpane.on .mainbtns button, #actArea:not(.multi) .mainbtns button')];
  if (!src.length) src = [...$$('[data-primary]')];
  if (!src.length) return;
  const bar = document.createElement('div'); bar.id = 'actbar'; bar.className = 'actbar';
  src.slice(0, 3).forEach(o => { const c = document.createElement('button'); c.type = 'button'; c.className = o.className.replace(/\bsm\b|\bbig\b|\bhide-phone\b/g, ''); c.textContent = o.textContent.trim(); c.onclick = () => o.click(); bar.appendChild(c); });
  document.body.appendChild(bar); document.body.classList.add('has-actbar');
}
function holdForm(q) {
  modal(`<h2>พักงาน ${esc(q.id)}</h2><p class="sub" style="margin-top:0">ใช้เมื่อต้องรออะไหล่หรือรอ Vendor · ระบบบันทึกเวลาเริ่มพักให้</p>
    <div class="form"><div class="field"><label for="hdReason">เหตุผล</label><select id="hdReason" class="inp">${opts(HOLD_REASONS)}</select></div>
    <div class="field"><label for="hdNote">รายละเอียด</label><input id="hdNote" class="inp" placeholder="เช่น สั่ง Bearing แล้ว คาดว่าได้ 20 พ.ย."></div></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="hdGo">พักงาน</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#hdGo').onclick = async () => { await act('hold_on'); closeModal(); };
}

/* ---------- Flow: ขั้นตอนของใบงาน (ภาพรวม · รายใบ · เวลาเฉลี่ย) ---------- */
// ขั้นในแผนภาพ: สถานะใดอยู่ขั้นไหน
const FST = {
  fd: { l: 'FD อนุมัติ', st: ['pending_fd', 'returned'] },
  admin: { l: 'Admin แจ้ง SAP / K2', st: ['wait_admin'] },
  repair: { l: 'RMT / FM ซ่อม', st: ['ext_repair'] },
  quote: { l: 'ใบเสนอราคา / MEMO', st: ['quotation', 'memo_rejected'] },
  memo: { l: 'Manager อนุมัติ', st: ['memo_approval'] },
  po: { l: 'PO / Vendor / รับของ', st: ['po_vendor'] }
};
const stageOf = s => Object.keys(FST).find(k => FST[k].st.includes(s)) || (s === 'closed' ? 'closed' : s === 'cancelled' ? 'cancelled' : null);
const flowKind = q => q.job_type === 'pmcal' ? 'pmcal' : q.job_type === 'purchase' ? 'purchase' : 'repair';
// สถานะที่ใบงานเข้าไปหลังบันทึกในประวัติ (ข้อความประวัติเขียนโดยหน้าเว็บนี้)
function statusFromLog(a) {
  if (/^Admin ส่งกลับให้ Foreman Day/.test(a)) return 'pending_fd';
  if (/^เปลี่ยนช่องทางซ่อม/.test(a)) return /→ Special/.test(a) ? 'quotation' : 'wait_admin';
  if (/^กลับไปขอราคาใหม่/.test(a)) return 'quotation';
  if (/^Foreman Day อนุมัติ/.test(a)) return /Normal/.test(a) ? 'wait_admin' : 'quotation';
  if (/^Foreman Day ไม่อนุมัติ/.test(a)) return 'returned';
  if (/^ส่งให้ Foreman Day อนุมัติอีกครั้ง/.test(a)) return 'pending_fd';
  if (/^Admin แจ้งซ่อม/.test(a)) return 'ext_repair';
  if (/^ส่ง MEMO/.test(a)) return 'memo_approval';
  if (/ไม่อนุมัติ MEMO/.test(a)) return 'memo_rejected';
  if (/อนุมัติ MEMO.*ครบทุกคน/.test(a)) return 'po_vendor';
  if (/^ยกเลิกใบงาน/.test(a)) return 'cancelled';
  if (/^รับของและปิดคำขอซื้อ|ปิดงาน/.test(a)) return 'closed';
  return null;
}
// ลำดับสถานะของใบงาน พร้อมเวลาเข้าแต่ละขั้น ผู้ทำ และระยะเวลาที่อยู่ในขั้นนั้น
function jobTimeline(q, logs) {
  const ls = (logs || []).slice().sort((a, b) => new Date(a.at) - new Date(b.at));
  const first = q.job_type === 'self_fix' ? 'closed' : q.job_type === 'pmcal' && !ls.some(l => /^Foreman Day/.test(l.action)) ? 'quotation' : 'pending_fd';
  const t = [{ status: first, at: q.created_at, by: q.job_type === 'pmcal' ? 'system' : q.reporter }];
  for (const l of ls) { const s = statusFromLog(l.action); if (s && s !== t[t.length - 1].status) t.push({ status: s, at: l.at, by: l.actor }); }
  if (t[t.length - 1].status !== q.status) t.push({ status: q.status, at: q.updated_at, by: null });
  t.forEach((x, i) => { const end = t[i + 1] ? new Date(t[i + 1].at) : OPEN(x.status) ? new Date() : new Date(x.at); x.ms = Math.max(0, end - new Date(x.at)); x.doneBy = t[i + 1]?.by || null; });
  return t;
}
const durText = ms => { const h = ms / 36e5; return h < 1 ? Math.max(1, Math.round(ms / 6e4)) + ' นาที' : h < 24 ? h.toFixed(h < 10 ? 1 : 0) + ' ชม.' : (h / 24).toFixed(h < 240 ? 1 : 0) + ' วัน'; };
const logsOf = id => (D.logsAll || []).filter(l => l.request_id === id);
async function ensureLogs(force = false) {
  if (S.logsLoading || (D.logsAll && !force)) return;
  S.logsLoading = true;
  try { const { data, error } = await pageAll('request_logs', undefined, 'id, request_id, at, action, actor'); if (!error) D.logsAll = data.sort(byAt('at')); }
  finally { S.logsLoading = false; }
  if (['flow', 'report'].includes(S.view)) render();
}
// เวลาที่ใบงานอยู่ในขั้นปัจจุบัน
function stageAge(q) {
  if (!D.logsAll) return Date.now() - new Date(q.updated_at);
  const t = jobTimeline(q, logsOf(q.id)); return t[t.length - 1].ms;
}

// 1) หน้า Flow: ภาพรวมงานทุกใบตามขั้น
const FLANES = {
  all: [['self', 'แก้ไขเอง', []], ['normal', 'Normal · RMT / FM', ['admin', 'repair']], ['quote', 'Special · PM/CAL · คำขอซื้อ', ['quote', 'memo', 'po']]],
  repair: [['self', 'แก้ไขเอง', []], ['normal', 'Normal · RMT / FM', ['admin', 'repair']], ['quote', 'Special · Vendor', ['quote', 'memo', 'po']]],
  pmcal: [['quote', 'PM / CAL', ['quote', 'memo', 'po']]],
  purchase: [['quote', 'คำขอซื้อ', ['quote', 'memo', 'po']]]
};
// งานค้าง: อยู่ในขั้นเดิมเกิน 3 วัน · ใบงาน PM/CAL ที่ระบบเปิดล่วงหน้า 90 วัน นับว่าค้างเมื่อเหลือ ≤ 30 วันแล้วยังไม่เริ่ม
const isStuck = q => q.job_type === 'pmcal' && q.status === 'quotation' && q.due_date ? (!q.action_at && daysLeft(q.due_date) <= 30) : stageAge(q) > 3 * 864e5;
function flowNode(key, label, jobs, sub) {
  const stale = jobs.filter(isStuck).length, hold = jobs.filter(q => q.hold_reason).length, down = jobs.filter(q => q.machine_down).length;
  const avg = jobs.length ? jobs.reduce((a, q) => a + stageAge(q), 0) / jobs.length : 0;
  const cls = !jobs.length ? 'empty' : stale ? 'warn' : 'ok';
  return `<button class="fnode ${cls} ${S.fsel === key ? 'sel' : ''}" data-fnode="${key}" aria-pressed="${S.fsel === key}">
    <span class="fl">${label}</span><b class="fc">${jobs.length}</b>
    <span class="fs">${sub || (jobs.length ? 'อยู่ในขั้นนี้เฉลี่ย ' + durText(avg) : 'ไม่มีงานค้าง')}</span>
    ${stale || hold || down ? `<span class="ftags">${stale ? `<i class="ft-warn">ค้าง ${stale}</i>` : ''}${hold ? `<i class="ft-hold">พัก ${hold}</i>` : ''}${down ? `<i class="ft-bad">เครื่องหยุด ${down}</i>` : ''}</span>` : ''}</button>`;
}
function flowBoard() {
  const kind = S.fkind || 'all';
  const pool = D.requests.filter(q => kind === 'all' || flowKind(q) === kind);
  const inSt = k => pool.filter(q => FST[k].st.includes(q.status) && (k === 'fd' || true));
  const laneJobs = (lane, k) => inSt(k).filter(q => lane === 'normal' ? q.job_type === 'normal' : lane === 'quote' ? q.job_type !== 'normal' : false);
  const m0 = new Date(); m0.setDate(1); m0.setHours(0, 0, 0, 0);
  const closedM = pool.filter(q => q.status === 'closed' && new Date(q.end_at || q.updated_at) >= m0);
  const lanes = FLANES[kind];
  const sel = {};
  const fdNode = kind === 'pmcal' ? '' : flowNode('fd', FST.fd.l, (sel.fd = inSt('fd')));
  const laneHtml = lanes.map(([lane, label, ks]) => {
    if (lane === 'self') { const c = closedM.filter(q => q.job_type === 'self_fix'); sel.self = c; return `<div class="flane"><span class="flabel">${label}</span><div class="frow">${flowNode('self', 'แก้แล้วปิดทันที', c, 'เดือนนี้ ' + c.length + ' งาน')}</div></div>`; }
    return `<div class="flane"><span class="flabel">${label}</span><div class="frow">${ks.map((k, i) => { const js = laneJobs(lane, k); sel[lane + ':' + k] = js; return (i ? '<span class="farr" aria-hidden="true"></span>' : '') + flowNode(lane + ':' + k, FST[k].l, js); }).join('')}</div></div>`;
  }).join('');
  sel.closed = closedM;
  const closedNode = flowNode('closed', 'ปิดงานเดือนนี้', closedM, closedM.length ? 'เฉลี่ยเปิด → ปิด ' + durText(closedM.reduce((a, q) => a + (new Date(q.end_at || q.updated_at) - new Date(q.created_at)), 0) / closedM.length) : 'ยังไม่มี');
  const pick = S.fsel && sel[S.fsel] ? sel[S.fsel] : null;
  const pickLabel = S.fsel ? (S.fsel === 'fd' ? FST.fd.l : S.fsel === 'closed' ? 'ปิดงานเดือนนี้' : S.fsel === 'self' ? 'แก้ไขเอง (เดือนนี้)' : FST[S.fsel.split(':')[1]]?.l) : '';
  return { html: `<div class="fboard ${kind === 'pmcal' ? 'nofd' : ''}">
      ${fdNode ? `<div class="fcol fstart">${fdNode}</div><span class="farr big" aria-hidden="true"></span>` : ''}
      <div class="fcol flanes">${laneHtml}</div>
      <span class="farr big" aria-hidden="true"></span>
      <div class="fcol fend">${closedNode}</div></div>`, pick, pickLabel };
}

// 2) Flow ของใบงานแต่ละใบ
function jobFlow(q) {
  const plans = {
    self_fix: [['เปิดใบงาน + แก้ไขเอง', ['closed']]],
    normal: [['FD อนุมัติ', ['pending_fd', 'returned']], ['Admin แจ้ง SAP / K2', ['wait_admin']], ['RMT / FM ซ่อม', ['ext_repair']]],
    special: [['FD อนุมัติ', ['pending_fd', 'returned']], ['ใบเสนอราคา / MEMO', ['quotation', 'memo_rejected']], ['Manager อนุมัติ', ['memo_approval']], ['PO / นัด Vendor', ['po_vendor']]],
    pmcal: q.in_house ? [['ทำเองในแผนก', ['quotation', 'memo_rejected', 'memo_approval', 'po_vendor']]] : [['ใบเสนอราคา / MEMO', ['quotation', 'memo_rejected']], ['Manager อนุมัติ', ['memo_approval']], ['PO / นัด Vendor', ['po_vendor']]],
    purchase: [['FD อนุมัติ', ['pending_fd', 'returned']], ['ใบเสนอราคา / MEMO', ['quotation', 'memo_rejected']], ['Manager อนุมัติ', ['memo_approval']], ['PO / รับของ', ['po_vendor']]],
    none: [['FD อนุมัติ', ['pending_fd', 'returned']], ['ดำเนินการ', []]]
  };
  const plan = (plans[q.job_type] || plans.none).concat(q.job_type === 'self_fix' ? [] : [['ปิดงาน', ['closed']]]);
  const tl = jobTimeline(q, S.logs);
  const steps = plan.map(([label, sts], i) => {
    const hits = tl.filter(x => sts.includes(x.status));
    const ms = hits.reduce((a, x) => a + x.ms, 0);
    const cur = sts.includes(q.status) && OPEN(q.status);
    const idx = plan.findIndex(p => p[1].includes(q.status));
    const done = q.status === 'closed' || (idx >= 0 ? i < idx : hits.length > 0 && !cur);
    const last = hits[hits.length - 1];
    let meta = '';
    if (label === 'ปิดงาน' || (q.job_type === 'self_fix')) meta = q.status === 'closed' ? `${esc(nm(q.closed_by || last?.by))} · ${fd(q.end_at || last?.at, false)}` : '';
    else if (cur) meta = `<b>รอ: ${esc(ownerText(q))}</b> · ${durText(ms)}${q.hold_reason ? ' · พัก: ' + esc(q.hold_reason) : ''}`;
    else if (done && last) meta = `${esc(nm(last.doneBy))} · ${durText(ms)}`;
    const back = hits.some(x => x.status === 'returned' || x.status === 'memo_rejected') ? '<span class="fback">มีส่งกลับแก้ไข</span>' : '';
    return `<li class="${q.status === 'cancelled' && !done ? 'skip' : cur ? 'now' : done ? 'done' : ''}"><span class="c">${done && !cur ? '✓' : i + 1}</span><span class="t">${label}</span>${meta ? `<span class="m">${meta}</span>` : ''}${back}</li>`;
  }).join('');
  const total = q.status === 'closed' ? new Date(q.end_at || q.updated_at) - new Date(q.created_at) : Date.now() - new Date(q.created_at);
  const routes = q.job_type === 'pmcal' || q.job_type === 'purchase' ? '' : `<div class="froutes" aria-label="เส้นทางของใบงาน">${[['self_fix', 'แก้ไขเอง'], ['normal', 'Normal · RMT / FM'], ['special', 'Special · Vendor']].map(([k, l]) => `<span class="${q.job_type === k ? 'on' : q.job_type ? 'off' : ''}">${l}</span>`).join('')}</div>`;
  return `<div class="jflow box">
    <div class="jflow-h"><h3>Flow ของใบงาน</h3><span class="sub">${q.status === 'cancelled' ? 'ยกเลิกแล้ว' : q.status === 'closed' ? 'ใช้เวลาทั้งหมด ' + durText(total) : 'เปิดมาแล้ว ' + durText(total)}</span></div>
    ${routes}<ol class="steps jsteps">${steps}</ol></div>`;
}

// 3) เวลาเฉลี่ยแต่ละขั้น (งานที่ปิดแล้ว)
function stageStats(days) {
  const since = Date.now() - days * 864e5;
  const done = D.requests.filter(q => q.status === 'closed' && new Date(q.end_at || q.updated_at) >= since && q.job_type !== 'self_fix');
  const acc = {}; Object.keys(FST).forEach(k => acc[k] = { ms: 0, n: 0 });
  let lead = 0;
  done.forEach(q => {
    const tl = jobTimeline(q, logsOf(q.id)); const per = {};
    tl.forEach(x => { const k = stageOf(x.status); if (FST[k]) per[k] = (per[k] || 0) + x.ms; });
    Object.entries(per).forEach(([k, ms]) => { acc[k].ms += ms; acc[k].n++; });
    lead += new Date(q.end_at || q.updated_at) - new Date(q.created_at);
  });
  return { rows: Object.entries(acc).filter(([, v]) => v.n).map(([k, v]) => ({ k, label: FST[k].l, avg: v.ms / v.n, n: v.n })), jobs: done.length, lead: done.length ? lead / done.length : 0 };
}
function stageStatsHtml() {
  const days = S.fdays || 90;
  if (!D.logsAll) { ensureLogs(); return '<div class="box"><h3>เวลาเฉลี่ยแต่ละขั้น</h3><div class="sub">กำลังโหลดประวัติ…</div></div>'; }
  const s = stageStats(days), mx = Math.max(1, ...s.rows.map(r => r.avg)), slow = s.rows.reduce((a, r) => !a || r.avg > a.avg ? r : a, null);
  return `<div class="box fstats"><div class="jflow-h"><h3>เวลาเฉลี่ยแต่ละขั้น</h3><div class="chips">${[30, 90, 365].map(d => `<button class="chip ${days === d ? 'on' : ''}" data-fdays="${d}">${d === 365 ? '1 ปี' : d + ' วัน'}</button>`).join('')}</div></div>
    <p class="sub" style="margin-top:0">จากใบงานที่ปิดแล้ว ${s.jobs} ใบ (ไม่รวมงานแก้ไขเอง) · เปิด → ปิดเฉลี่ย <b>${s.jobs ? durText(s.lead) : '-'}</b></p>
    ${s.rows.length ? `<div class="bars">${s.rows.map(r => `<div class="bar ${r === slow && s.rows.length > 1 ? 'slow' : ''}"><span>${esc(r.label)}${r === slow && s.rows.length > 1 ? ' <b class="ft-warn">ช้าที่สุด</b>' : ''}</span><div class="tr"><div class="fl" style="width:${r.avg / mx * 100}%"></div></div><span class="v">${durText(r.avg)} <span class="sub">(${r.n} ใบ)</span></span></div>`).join('')}</div>` : '<div class="empty">ยังไม่มีงานที่ปิดในช่วงนี้</div>'}</div>`;
}

function memoChain(q) {
  const allDone = ['po_vendor', 'closed'].includes(q.status);
  return `<div class="box"><h3>ลำดับการอนุมัติ MEMO ${q.memo_round > 1 ? `<span class="sub">(ส่งครั้งที่ ${q.memo_round})</span>` : ''}</h3><ol class="chain">${q.memo_approvers.map((e, i) => {
    const st = allDone || (q.status === 'memo_approval' && i < q.memo_step) ? ['ok', 'อนุมัติแล้ว'] : q.status === 'memo_approval' && i === q.memo_step ? ['now', 'รออนุมัติ'] : q.status === 'memo_rejected' ? ['bad', 'ส่งกลับแก้ไข'] : ['', 'รอคิว'];
    return `<li class="${st[0]}"><b>App ${i + 1}</b> ${esc(nm(e))} <span class="sub">${st[1]}</span></li>`;
  }).join('')}</ol></div>`;
}

/* ---------- action forms ---------- */
// งานที่ช่างภายนอกหรือ Vendor ทำ ต้องใส่ค่าใช้จ่าย หรือบอกว่ายังไม่ทราบ (ไม่เดาเป็น 0)
const needCost = p => ['ex', 'pv'].includes(p);
const costMiss = q => q.status === 'closed' && q.cost_thb == null && !['self_fix', 'purchase'].includes(q.job_type) && !q.in_house;
function closeFields(p, q) {
  const own = p === 'ph', start = own ? '' : q?.down_since ? localInput(q.down_since) : q?.vendor_date ? q.vendor_date + 'T08:00' : q?.start_at ? localInput(q.start_at) : q ? localInput(q.created_at) : localInput(Date.now());
  return `<div class="form">
    <div class="field full"><label for="${p}Fix">${own ? 'สิ่งที่ทำ' : 'วิธีการแก้ไข'} *</label><textarea id="${p}Fix" class="inp" rows="2"></textarea></div>
    <div class="field"><label for="${p}Cause">สาเหตุ</label><input id="${p}Cause" class="inp"></div>
    <div class="field"><label for="${p}Parts">อะไหล่ที่ใช้</label><input id="${p}Parts" class="inp"></div>
    <div class="field"><label for="${p}Cost">ค่าใช้จ่าย (บาท)${needCost(p) ? ' *' : ''}</label><input id="${p}Cost" class="inp" type="number" min="0" step="0.01" value="${q?.quotation_amount ?? ''}" placeholder="ไม่มีค่าใช้จ่ายให้ใส่ 0">${needCost(p) ? `<label class="hint"><input type="checkbox" id="${p}NoCost"> ยังไม่ทราบค่าใช้จ่าย</label>` : ''}</div>
    <div class="field"><label for="${p}Start">เริ่ม</label><input id="${p}Start" class="inp" type="datetime-local" value="${start}"></div>
    <div class="field"><label for="${p}End">เสร็จ</label><input id="${p}End" class="inp" type="datetime-local" value="${localInput(Date.now())}"></div>
    <div class="field"><label for="${p}Down">ระยะเวลา / Downtime (นาที)</label><input id="${p}Down" class="inp" type="number" min="0" placeholder="ว่าง = คำนวณจากเวลาเริ่ม–เสร็จ"></div>
    <div class="field"><label for="${p}Files">รูป / เอกสารหลังซ่อม</label><input id="${p}Files" class="inp" type="file" multiple></div>
    ${issueRows(p, q?.machine_no)}
  </div>`;
}
// เบิกอะไหล่จาก Stock ตอนปิดงาน (อะไหล่ของเครื่องนี้ขึ้นก่อน)
function issueRows(p, mno, hint = 'ตัดยอดคลังให้อัตโนมัติ และบวกค่าอะไหล่เข้าค่าใช้จ่าย · ★ = อะไหล่ของเครื่องนี้') {
  const list = D.parts.filter(x => x.active !== false && Number(x.stock) > 0).sort((a, b) => ((b.machines || []).includes(mno) - (a.machines || []).includes(mno)) || a.part_no.localeCompare(b.part_no));
  if (!list.length) return '';
  const o = list.map(x => `<option value="${esc(x.part_no)}">${esc(x.part_no)} · ${esc(x.name)} (คงเหลือ ${qty(x.stock)} ${esc(x.unit)})${(x.machines || []).includes(mno) ? ' ★' : ''}</option>`).join('');
  return `<div class="field full"><span class="flabel">เบิกอะไหล่จาก Stock</span><span class="hint">${hint}</span>
    ${[0, 1, 2].map(i => `<div class="issue-row"><select id="${p}Pt${i}" class="inp" aria-label="อะไหล่รายการที่ ${i + 1}"><option value="">— ไม่เบิก —</option>${o}</select><input id="${p}Pq${i}" class="inp" type="number" min="0" step="any" placeholder="จำนวน" aria-label="จำนวนรายการที่ ${i + 1}"></div>`).join('')}</div>`;
}
function readIssues(p) {
  const out = [];
  for (const i of [0, 1, 2]) {
    const pn = ($('#' + p + 'Pt' + i)?.value || ''), n = parseFloat($('#' + p + 'Pq' + i)?.value);
    if (!pn) continue;
    if (!(n > 0)) { toast('ใส่จำนวนอะไหล่ที่เบิก (' + pn + ')'); return null; }
    if (n > Number(PT(pn).stock)) { toast(`${pn} คงเหลือ ${qty(PT(pn).stock)} ไม่พอเบิก ${n}`); return null; }
    out.push({ part_no: pn, qty: n });
  }
  return out;
}
const issueText = issues => issues.map(it => `${it.part_no} ${PT(it.part_no).name || ''} × ${qty(it.qty)}`).join(', ');
const issueCost = issues => issues.reduce((a, it) => a + Number(PT(it.part_no).unit_price || 0) * it.qty, 0);
function readClose(p) {
  const v = id => ($('#' + p + id)?.value || '').trim();
  if (!v('Fix')) { toast(p === 'ph' ? 'กรอกสิ่งที่ทำ' : 'กรอกวิธีการแก้ไข'); return null; }
  if (needCost(p) && v('Cost') === '' && !$('#' + p + 'NoCost')?.checked) { toast('ใส่ค่าใช้จ่าย ถ้าไม่มีให้ใส่ 0 หรือติ๊ก “ยังไม่ทราบ”'); $('#' + p + 'Cost')?.focus(); return null; }
  const s = v('Start') ? new Date(v('Start')) : null, e = v('End') ? new Date(v('End')) : new Date();
  const mins = v('Down') !== '' ? parseInt(v('Down')) : s ? Math.max(0, Math.round((e - s) / 6e4)) : null;
  const issues = readIssues(p); if (!issues) return null;
  const used = [v('Parts'), issueText(issues)].filter(Boolean).join(', ');
  return { fix_detail: v('Fix'), root_cause: v('Cause') || null, parts_used: used || null, cost_thb: v('Cost') === '' ? issueCost(issues) || null : (parseFloat(v('Cost')) || 0) + issueCost(issues), start_at: s ? s.toISOString() : null, end_at: e.toISOString(), downtime_min: mins, closed_by: S.me.email, status: 'closed', ...(issues.length ? { parts_issue: issues } : {}) };
}
const box = (t, inner) => `<div class="box action"><h3>${t}</h3>${inner}</div>`;
// ---------- ใบเสนอราคา (เทียบราคา 3 ใบ) + ฟอร์ม MEMO ----------
const num2 = v => Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const attUrl = path => S.att.find(x => x.path === path)?.url;
function vendorNames(no) {
  const own = new Set(), all = new Set();
  if (M(no).supplier) own.add(M(no).supplier);
  D.requests.forEach(r => { (r.quotes || []).forEach(x => (r.machine_no === no ? own : all).add(x.vendor)); if (r.vendor) (r.machine_no === no ? own : all).add(r.vendor); });
  D.machines.forEach(m => m.supplier && all.add(m.supplier));
  (D.vendors || []).forEach(v => (v.machines || []).includes(no) ? own.add(v.name) : all.add(v.name));
  return [...own, ...[...all].filter(v => !own.has(v))].filter(Boolean);
}
function quoteRows(q) {
  const qs = q.quotes?.length ? q.quotes : (M(q.machine_no).supplier ? [{ vendor: M(q.machine_no).supplier, chosen: true }] : []);
  const hasChosen = qs.some(x => x.chosen);
  return `<datalist id="vlist">${vendorNames(q.machine_no).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
  <div class="tbl-wrap q-wrap"><table class="qtbl"><thead><tr><th>เลือก</th><th>Vendor</th><th>เลขที่ใบเสนอราคา</th><th>ราคารวม VAT (บาท)</th><th>ส่งของ (วัน)</th><th>ยืนราคาถึง</th><th>ไฟล์ใบเสนอราคา *</th></tr></thead><tbody>${[0, 1, 2].map(i => { const x = qs[i] || {}; return `<tr>
    <td class="c" data-l="เลือกใบที่ ${i + 1}"><input type="radio" name="qC" value="${i}" ${x.chosen || (!hasChosen && !i) ? 'checked' : ''} aria-label="เลือกใบที่ ${i + 1}"></td>
    <td data-l="Vendor"><input class="inp" id="qV${i}" list="vlist" value="${esc(x.vendor || '')}" placeholder="Vendor ${i + 1}" aria-label="Vendor ${i + 1}"></td>
    <td data-l="เลขที่ใบเสนอราคา"><input class="inp" id="qN${i}" value="${esc(x.no || '')}" aria-label="เลขที่ใบเสนอราคา ${i + 1}"></td>
    <td data-l="ราคารวม VAT (บาท)"><input class="inp" id="qA${i}" type="number" min="0" step="0.01" value="${x.amount ?? ''}" aria-label="ราคา ${i + 1}"></td>
    <td data-l="ส่งของ (วัน)"><input class="inp" id="qL${i}" type="number" min="0" value="${x.lead ?? ''}" aria-label="ส่งของ ${i + 1}"></td>
    <td data-l="ยืนราคาถึง"><input class="inp" id="qX${i}" type="date" value="${esc(x.valid || '')}" aria-label="ยืนราคาถึง ${i + 1}"></td>
    <td data-l="ไฟล์ใบเสนอราคา (ใบที่เลือกต้องแนบ)">${x.file ? `<span class="attw"><a class="file" href="${esc(attUrl(x.file) || '#')}" target="_blank" rel="noopener">แนบแล้ว</a><button class="attx" type="button" data-attdel="${esc(x.file)}" title="ลบไฟล์ใบเสนอราคาแถว ${i + 1}" aria-label="ลบไฟล์ใบเสนอราคาแถว ${i + 1}">×</button></span><br>` : ''}<input class="inp" id="qF${i}" type="file" aria-label="ไฟล์ใบเสนอราคา ${i + 1}"></td></tr>`; }).join('')}</tbody></table></div>
  <span class="hint">พิมพ์ชื่อ Vendor ใหม่ได้ · แนะนำ 3 ใบ · วิธี “เปรียบเทียบราคา” ต้องมีอย่างน้อย 2 ราย · ใบที่เลือกต้องแนบไฟล์</span>`;
}
function memoDefaults(q) {
  return { to: MEMO_TO, via: '', subject: 'ขออนุมัติจัดหาโดยตรงจากหน่วยงาน', item: q.job_type === 'pmcal' ? `${q.pmcal_kind} เครื่อง ${q.machine_no} ${M(q.machine_no).machine_name || ''}` : q.job_type === 'purchase' ? (q.items || []).map(x => `${x.name} ${qty(x.qty)} ${x.unit || ''}`).join(', ') : q.symptom, reasons: [2], reasonOther: '', method: (q.quotes?.length || 0) >= 2 ? 'compare' : 'special', special: [0], io: '', ce: '523074', cc: '6141-08000', pr: '' };
}
function memoFields(q) {
  const md = { ...memoDefaults(q), ...(q.memo_doc || {}) };
  return `<div class="field full"><span class="flabel">ข้อมูล MEMO (แบบฟอร์ม SC-F-0030 · Direct Purchase Memo)</span><span class="hint" id="authHint"></span></div>
    <div class="field"><span class="flabel">เรียน</span><div style="padding:8px 0">${esc(MEMO_TO)}</div></div>
    <div class="field"><label for="mdVia">ผ่าน (ถ้ามี)</label><input id="mdVia" class="inp" value="${esc(md.via)}"></div>
    <div class="field"><label for="mdSub">เรื่อง</label><input id="mdSub" class="inp" value="${esc(md.subject)}"></div>
    <div class="field"><label for="mfMemoNo">เลขที่ MEMO *</label><input id="mfMemoNo" class="inp" value="${esc(q.memo_no || '')}"></div>
    <div class="field full"><label for="mdItem">รายการที่จัดหา *</label><input id="mdItem" class="inp" value="${esc(md.item)}"></div>
    <div class="field full"><span class="flabel">เหตุผลการจัดหาโดยตรง *</span>${MREASON.map((r, i) => `<label><input type="checkbox" name="mdR" value="${i}" ${md.reasons.includes(i) ? 'checked' : ''}> ${r}</label>`).join('')}
      <input id="mdRo" class="inp" placeholder="ระบุ (เร่งด่วนเนื่องจาก… / เหตุผลอื่น)" value="${esc(md.reasonOther)}" aria-label="ระบุเหตุผลเพิ่มเติม"></div>
    <div class="field full"><span class="flabel">วิธีการจัดหา *</span>${MMETHOD.map(([k, l, d]) => `<label><input type="radio" name="mdM" value="${k}" ${md.method === k ? 'checked' : ''}> ${l} <span class="sub">${d}</span></label>`).join('')}
      <div id="mdSp" style="padding-left:22px" ${md.method === 'special' ? '' : 'hidden'}>${MSPECIAL.map((r, i) => `<label style="display:block"><input type="checkbox" name="mdS" value="${i}" ${md.special.includes(i) ? 'checked' : ''}> ${r}</label>`).join('')}</div></div>
    <div class="field"><label for="mdIo">I/O No.</label><input id="mdIo" class="inp" value="${esc(md.io)}"></div>
    <div class="field"><label for="mdCe">Cost element</label><input id="mdCe" class="inp" value="${esc(md.ce)}"></div>
    <div class="field"><label for="mdCc">Cost center</label><input id="mdCc" class="inp" value="${esc(md.cc)}"></div>
    <div class="field"><label for="mdPr">PR No. (ถ้ามี)</label><input id="mdPr" class="inp" value="${esc(md.pr)}"></div>`;
}
function memoForm(q) {
  const apps = memoApprovers().filter(p => p.email !== S.me.email && p.email !== q.assignee);
  const sel = i => `<div class="field"><label for="mfApp${i}">App ${i + 1}${i === 0 ? ' *' : ''}</label><select id="mfApp${i}" class="inp">${userOpts(apps, q.memo_approvers[i], i === 0 ? '— เลือกผู้อนุมัติ —' : '— ไม่มี —')}</select></div>`;
  return `<div class="form">
    <div class="field full"><span class="flabel">ใบเสนอราคา (แนะนำ 3 ใบเพื่อเทียบราคา · เลือกใบที่จะใช้)</span>${quoteRows(q)}</div>
    <div class="field"><label for="qS">เหตุผลที่เลือก</label><input id="qS" class="inp" value="${esc(q.select_reason || 'ราคาต่ำสุด')}"></div>
    <div class="field"><label for="qR">ถ้ามีน้อยกว่า 3 ใบ เพราะ</label><input id="qR" class="inp" value="${esc(q.quote_reason || '')}" placeholder="เช่น อะไหล่แท้มีตัวแทนเจ้าเดียว"></div>
    ${memoFields(q)}
    <div class="field"><label for="mfMemo">ไฟล์ MEMO ที่ลงนามแล้ว (ถ้ามี)</label><input id="mfMemo" class="inp" type="file" multiple></div>
    <div class="field full"><span class="flabel">ผู้อนุมัติ MEMO ตามลำดับ</span><span class="hint">อนุมัติทีละคน App 1 → App 2 → App 3 · รายชื่อมาจากผู้ใช้ที่ผู้ดูแลระบบติ๊ก “อนุมัติ MEMO ได้” · อนุมัติงานของตัวเองไม่ได้</span></div>
    ${sel(0)}${sel(1)}${sel(2)}
  </div>`;
}
// อ่านแถวใบเสนอราคาจากฟอร์ม (null = ข้อมูลไม่ครบ)
function readQuotes(q) {
  const v = id => ($('#' + id)?.value || '').trim(), ci = +(document.querySelector('input[name=qC]:checked')?.value || 0);
  const out = [];
  for (const i of [0, 1, 2]) {
    const vendor = v('qV' + i), amt = v('qA' + i);
    if (!vendor && amt === '') continue;
    if (!vendor || amt === '' || isNaN(parseFloat(amt))) { toast(`ใบเสนอราคาแถว ${i + 1}: กรอกทั้ง Vendor และราคา`); return null; }
    out.push({ i, vendor, no: v('qN' + i) || null, amount: parseFloat(amt), lead: v('qL' + i) === '' ? null : parseInt(v('qL' + i)), valid: v('qX' + i) || null, file: (q.quotes || [])[i]?.vendor === vendor ? (q.quotes[i].file || null) : null, chosen: i === ci });
  }
  return out;
}
function readMemo() {
  const v = id => ($('#' + id)?.value || '').trim(), all = n => [...document.querySelectorAll(`input[name=${n}]:checked`)].map(x => +x.value);
  return { to: MEMO_TO, via: v('mdVia'), subject: v('mdSub'), item: v('mdItem'), reasons: all('mdR'), reasonOther: v('mdRo'), method: document.querySelector('input[name=mdM]:checked')?.value || null, special: all('mdS'), io: v('mdIo'), ce: v('mdCe'), cc: v('mdCc'), pr: v('mdPr') };
}
function authHint() {
  const h = $('#authHint'); if (!h) return;
  const ci = +(document.querySelector('input[name=qC]:checked')?.value || 0), amt = parseFloat($('#qA' + ci)?.value);
  h.innerHTML = isNaN(amt) ? '' : `ราคาที่เลือก ${num2(amt)} บาท · ตามอำนาจดำเนินการ GSC ต้องให้ <b>${authLevel(amt)}</b> อนุมัติ` + (() => { const ok = memoApprovers().filter(p => p.memo_level >= authNeed(amt)).map(p => esc(nm(p.email))); return ok.length ? ` · ผู้ที่ระดับถึง: ${ok.join(', ')}` : ' · ยังไม่ได้ระบุว่าใครมีระดับนี้ (ผู้ดูแลระบบตั้งในหน้าผู้ใช้และสิทธิ์)'; })();
}
function quoteTable(q) {
  const qs = q.quotes || []; if (!qs.length) return '';
  const min = Math.min(...qs.map(x => Number(x.amount))), today = todayStr();
  const prev = D.requests.filter(x => x.id !== q.id && x.machine_no === q.machine_no && x.job_type === q.job_type && (x.job_type !== 'pmcal' || x.pmcal_kind === q.pmcal_kind) && x.status === 'closed' && x.quotation_amount != null).sort((a, b) => String(b.end_at).localeCompare(String(a.end_at)))[0];
  const cur = Number(q.quotation_amount ?? qs.find(x => x.chosen)?.amount ?? 0);
  return `<div class="tbl-wrap"><table><thead><tr><th>Vendor</th><th>เลขที่</th><th class="num">ราคารวม VAT (บาท)</th><th class="num">ส่งของ</th><th>ยืนราคาถึง</th><th>ไฟล์</th><th></th></tr></thead><tbody>${qs.map(x => `<tr class="${x.chosen ? 'chosen' : ''}"><td>${esc(x.vendor)}</td><td class="mono">${esc(x.no || '-')}</td><td class="num">${num2(x.amount)}${Number(x.amount) === min && qs.length > 1 ? ' <span class="pill s-confirm">ต่ำสุด</span>' : ''}</td><td class="num">${x.lead != null ? x.lead + ' วัน' : '-'}</td><td>${x.valid ? fd(x.valid) + (x.valid < today && OPEN(q.status) ? ' <span class="pill s-rej">หมดอายุ</span>' : '') : '-'}</td><td>${x.file && attUrl(x.file) ? `<a class="file" href="${esc(attUrl(x.file))}" target="_blank" rel="noopener">เปิด</a>` : '-'}</td><td>${x.chosen ? '<b>เลือก</b>' : ''}</td></tr>`).join('')}</tbody></table></div>
  ${qs.length < 3 ? `<p class="sub" style="margin:6px 0 0">มี ${qs.length} ใบ (แนะนำ 3 ใบ)${q.quote_reason ? ' · ' + esc(q.quote_reason) : ''}</p>` : ''}${q.select_reason ? `<p class="sub" style="margin:4px 0 0">เหตุผลที่เลือก: ${esc(q.select_reason)}</p>` : ''}
  ${prev ? `<p class="sub" style="margin:4px 0 0">ครั้งก่อน ${esc(prev.id)} (${fd(prev.end_at, false)}): ${esc(prev.vendor || '-')} ${money(prev.quotation_amount)}${cur && Number(prev.quotation_amount) ? ' · ครั้งนี้' + (cur >= Number(prev.quotation_amount) ? 'แพงขึ้น ' : 'ถูกลง ') + Math.abs((cur - prev.quotation_amount) / prev.quotation_amount * 100).toFixed(0) + '%' : ''}</p>` : ''}`;
}
// เวลาที่ App แต่ละคนอนุมัติ (จากประวัติ หลังการส่ง MEMO ครั้งล่าสุด)
function memoApprovedAt(i) {
  let start = -1; S.logs.forEach((l, k) => { if (/^ส่ง MEMO /.test(l.action)) start = k; });
  return S.logs.slice(start + 1).find(l => l.action.startsWith(`App ${i + 1} อนุมัติ MEMO`));
}
function memoHtml(q, md, qs, apps, preview) {
  const ch = qs.find(x => x.chosen) || qs[0] || {}, bx = on => on ? '☑' : '☐', m = M(q.machine_no);
  const done = st => !preview && (['po_vendor', 'closed'].includes(q.status) || (q.status === 'memo_approval' && st < q.memo_step));
  const sig = (who, i) => { const l = i == null ? null : done(i) && memoApprovedAt(i); return `<div class="msig">${i == null ? (preview ? '<span class="sub">ส่งในระบบเมื่อกดส่ง MEMO</span>' : `<span class="ok-t">ส่งในระบบ ${fd(md.date)}</span>`) : done(i) ? `<span class="ok-t">อนุมัติในระบบ${l ? ' ' + fd(l.at) : ''}</span>` : '<span class="sub">รออนุมัติ</span>'}</div><b>( ${esc(nm(who))} )</b>`; };
  return `<div class="memo-doc">
    <div class="memo-title">DIRECT PURCHASE MEMO</div>
    <table class="memo-hd"><tbody>
      <tr><td class="lab">เรียน</td><td><b>${esc(md.to || MEMO_TO)}</b></td><td style="width:34%">DATE : ${fd(md.date || todayStr())}</td></tr>
      <tr><td class="lab">ผ่าน</td><td>${esc(md.via || '')}</td><td>PR No : ${esc(md.pr || '')}</td></tr>
      <tr><td class="lab">จาก</td><td><b>${esc(nm(md.from || S.me.email))}</b></td><td>MEMO No : ${esc(q.memo_no || md.no || '')}</td></tr>
      <tr><td colspan="3"><b>เรื่อง : ${esc(md.subject)}</b></td></tr></tbody></table>
    <div class="memo-body">
      <p class="ind">ตามที่หน่วยงาน CaPD${m.machine_no ? ' ซึ่งเป็นผู้ดูแลเครื่อง ' + esc(m.machine_no) + ' ' + esc(m.machine_name) : ''} ได้รับมอบหมายให้ดำเนินการจัดหา ${esc(md.item)} มูลค่า ${num2(ch.amount)} บาท (รวม VAT) นั้น</p>
      <p class="ind">การจัดซื้อจัดจ้างดังกล่าวมีความจำเป็นต้องดำเนินการโดยวิธีเฉพาะเจาะจง จาก ${esc(ch.vendor || '')} ${ch.no ? '(ใบเสนอราคา ' + esc(ch.no) + ')' : ''} ด้วยเหตุผลดังต่อไปนี้</p>
      ${MREASON.map((r, i) => `<div>${bx(md.reasons.includes(i))} ${r}${(i === 0 || i === 3) && md.reasons.includes(i) && md.reasonOther ? ' ' + esc(md.reasonOther) : ''}</div>`).join('')}
      <div style="margin-top:6px">ด้วยเหตุผลดังกล่าวจึงขออนุมัติจัดหาโดยตรงด้วยวิธี</div>
      ${MMETHOD.map(([k, l, d]) => `<div>${bx(md.method === k)} ${l} <span class="sub">${d}</span></div>`).join('')}
      ${md.method === 'special' ? `<div style="padding-left:2em">เนื่องจาก${MSPECIAL.map((r, i) => `<div>${bx(md.special.includes(i))} ${r}</div>`).join('')}</div>` : ''}
      ${qs.length > 1 ? `<div style="margin-top:6px"><b>ราคาเปรียบเทียบ:</b> ${qs.map(x => `${esc(x.vendor)} ${num2(x.amount)} บาท${x.chosen ? ' (เลือก)' : ''}`).join(' · ')}</div>` : ''}
      <div style="margin-top:8px"><b>งบประมาณที่ใช้ในการดำเนินการ</b> I/O No. ${esc(md.io || '…………')} &nbsp; Cost element ${esc(md.ce || '…………')} &nbsp; Cost center ${esc(md.cc || '…………')}</div>
    </div>
    <div class="memo-sign">
      <div>จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ${sig(md.from || S.me.email, null)}<div>ผู้ขออนุมัติ</div></div>
      <div>อนุมัติ${apps.map((e, i) => `<div style="margin-top:6px">${sig(e, i)}<div>App ${i + 1}</div></div>`).join('') || '<div class="sub">ยังไม่ได้เลือกผู้อนุมัติ</div>'}</div>
    </div>
    <table class="memo-auth"><tbody><tr><td colspan="3"><b>อำนาจดำเนินการ GSC</b></td></tr>${AUTH.map(([lim, l], i) => `<tr class="${authLevel(ch.amount) === l ? 'hit' : ''}"><td>${i < 3 ? 'ไม่เกิน' : 'เกิน'}</td><td>${i < 3 ? lim.toLocaleString() + ' บาท' : '1 ล้านบาท'}</td><td>${l}</td></tr>`).join('')}</tbody></table>
    <div class="memo-note">หมายเหตุ : ระดับการอนุมัติในตารางไว้ใช้สำหรับอ้างอิงเบื้องต้นเท่านั้น สามารถตรวจสอบรายละเอียดได้จากอนก.ของแต่ละบริษัท</div>
    <div class="memo-rev">SC-F-0030 - REV0</div></div>`;
}
function memoModal(q, md, qs, apps, preview) {
  modal(`<div class="btns noprint" style="justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0">${preview ? 'ตัวอย่าง ' : ''}MEMO ${esc(q.memo_no || '')}</h2><div class="btns"><button class="btn" id="memoPrint">พิมพ์ / บันทึก PDF</button><button class="btn ghost" data-close>ปิด</button></div></div>
    ${preview ? '<p class="sub noprint" style="margin-top:0">ตัวอย่างจากข้อมูลที่กรอก ยังไม่ได้บันทึก</p>' : ''}${memoHtml(q, md, qs, apps, preview)}`);
  document.body.classList.add('printing-memo');
  const bg = $('#modal'); const obs = new MutationObserver(() => { if (!document.body.contains(bg)) { document.body.classList.remove('printing-memo'); obs.disconnect(); } });
  obs.observe(document.body, { childList: true });
  $('#memoPrint').onclick = () => window.print();
}
function openMemo(q) { memoModal(q, { ...memoDefaults(q), ...(q.memo_doc || {}) }, q.quotes || [], q.memo_approvers || [], false); }
function previewMemo(q) {
  const qs = readQuotes(q); if (!qs) return;
  memoModal({ ...q, memo_no: ($('#mfMemoNo')?.value || '').trim() }, readMemo(), qs, [0, 1, 2].map(i => ($('#mfApp' + i)?.value || '')).filter(Boolean), true);
}
// Dashboard เครื่อง: Vendor ที่เคยเสนอราคา
function vendorBox(no) {
  const js = D.requests.filter(r => r.machine_no === no), st = {};
  js.forEach(r => (r.quotes || []).forEach(x => { const o = st[x.vendor] ||= { n: 0, won: 0, last: null, leads: [] }; o.n++; if (x.chosen && r.status !== 'memo_rejected') o.won++; if (x.lead != null) o.leads.push(x.lead); if (!o.last || r.created_at > o.last.at) o.last = { amount: x.amount, at: r.created_at, id: r.id }; }));
  const sup = M(no).supplier; if (sup && !st[sup]) st[sup] = { n: 0, won: 0, last: null, leads: [] };
  (D.vendors || []).filter(v => (v.machines || []).includes(no) && v.active !== false).forEach(v => { st[v.name] ||= { n: 0, won: 0, last: null, leads: [] }; });
  const rows = Object.entries(st).sort((a, b) => b[1].won - a[1].won || b[1].n - a[1].n);
  return `<h3 style="margin-top:14px">Vendor และราคา <span class="pill ${rows.length >= 3 ? 's-confirm' : 's-wait'}">${rows.length} ราย${rows.length < 3 ? ' · แนะนำอย่างน้อย 3 ราย' : ''}</span></h3>
    ${rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>Vendor</th><th class="num">เสนอราคา</th><th class="num">ได้งาน</th><th class="num">ราคาล่าสุด</th><th class="num">ส่งของเฉลี่ย</th></tr></thead><tbody>${rows.map(([v, o]) => `<tr><td>${esc(v)}${v === sup ? ' <span class="sub">(Machine Master)</span>' : ''}</td><td class="num">${o.n}</td><td class="num">${o.won}</td><td class="num">${o.last ? num2(o.last.amount) + `<br><span class="sub">${esc(o.last.id)}</span>` : '-'}</td><td class="num">${o.leads.length ? Math.round(o.leads.reduce((a, b) => a + b, 0) / o.leads.length) + ' วัน' : '-'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="sub">ยังไม่มีข้อมูล Vendor</div>'}`;
}
// ข้อมูลสำหรับคีย์ใน SAP / K2: คัดลอกทั้งหมดหรือทีละช่อง · หัวข้อไม่เกิน 40 ตัว (ช่อง Short text ของ SAP)
const SAP_LEN = 40;
function sapRows(q) {
  const m = M(q.machine_no), one = v => String(v || '').replace(/\s+/g, ' ').trim();
  return [['หัวข้อ', one(`${q.machine_no || ''} ${one(q.symptom)}`).slice(0, SAP_LEN).trim()], ['เลขเครื่อง', q.machine_no], ['ชื่อเครื่อง', m.machine_name], ['Serial Number', m.serial_number], ['สถานที่', m.location],
    ['อาการ', q.symptom], ['แก้ไขเบื้องต้น', q.first_fix], ['ความเร่งด่วน', q.urgency], ['เครื่องหยุด', q.machine_down ? 'หยุดใช้งาน' + (q.down_since ? ' ตั้งแต่ ' + fdt(q.down_since) : '') : 'ยังใช้งานได้'],
    ['ผู้แจ้ง', nm(q.reporter)], ['วันที่แจ้ง', fdt(q.created_at)], ['เลขใบงานในเว็บ', q.id]].map(([l, v]) => [l, one(v)]).filter(x => x[1] && x[1] !== '-');
}
const sapText = q => sapRows(q).map(([l, v]) => `${l}: ${v}`).join('\n');
const sapCopy = q => `<div class="sapc">${q.repair_unit === 'RMT' ? '<button type="button" class="btn" data-noti>แจ้งใน SAP</button> ' : ''}<button type="button" class="btn ghost" data-sapc="all">คัดลอกข้อมูลสำหรับ ${q.repair_unit === 'FM' ? 'K2' : 'SAP'}</button>
    <details open><summary>คัดลอกทีละช่อง</summary>${sapRows(q).map(([l, v], i) => `<button type="button" class="sapc-r" data-sapc="${i}" aria-label="คัดลอก ${esc(l)}"><small>${esc(l)}</small><span>${esc(v)}</span><i>คัดลอก</i></button>`).join('')}</details></div>`;
/* ---------- รวมงานแจ้ง SAP / K2: ส่งหลายใบลง Excel · รับเลขที่ใบแจ้งกลับมาทีเดียว ---------- */
// ลำดับคอลัมน์นี้ใช้กับชีทรับข้อมูลใน Excel (SAP Connect): เพิ่มคอลัมน์ใหม่ก่อน "เลขที่ใบแจ้ง" เท่านั้น และต้องแจ้งคนดูแลไฟล์
const SAP_COLS = ['เลขใบงานในเว็บ', 'หน่วยซ่อม', 'หัวข้อ', 'เลขเครื่อง', 'ชื่อเครื่อง', 'Serial Number', 'สถานที่', 'อาการ', 'แก้ไขเบื้องต้น', 'ความเร่งด่วน', 'เครื่องหยุด', 'วันที่หยุด', 'เวลาหยุด', 'ผู้แจ้ง', 'วันที่แจ้ง', 'เวลาแจ้ง', 'เลขที่ใบแจ้ง'];
const sapD = v => { const d = new Date(v); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`; };
function sapLine(q) {
  const m = M(q.machine_no), one = v => String(v || '').replace(/\s+/g, ' ').trim(), dn = q.machine_down ? q.down_since || q.created_at : null;
  return [q.id, q.repair_unit, one(`${q.machine_no || ''} ${one(q.symptom)}`).slice(0, SAP_LEN).trim(), q.machine_no, m.machine_name, m.serial_number, m.location === '-' ? '' : m.location, q.symptom, q.first_fix, q.urgency, dn ? 'X' : '', dn ? sapD(dn) : '', dn ? hhmm(dn) : '', nm(q.reporter), sapD(q.created_at), hhmm(q.created_at), q.external_ref].map(one);
}
// วางใน Excel: ข้อความที่ขึ้นต้นด้วย = + - @ จะกลายเป็นสูตร จึงเว้นวรรคนำไว้
const tsv = rows => rows.map(l => l.map(c => /^[=+\-@]/.test(c) ? ' ' + c : c).join('\t')).join('\r\n');
// ปุ่ม "แจ้งใน SAP": แบบเดียวกับปุ่ม "หาใน SAP" ของเว็บคลัง · มาโคร sap/SapNotif.bas ใน Excel รับต่อด้วย Ctrl+Shift+M
const notiClip = qs => `SAPNOTI_BATCH\tRMT\t${qs.length}\r\n` + tsv(qs.map(sapLine));
async function notiSend(qs) {
  const ok = await copyText(notiClip(qs));
  toast(ok ? `คัดลอก ${qs.length === 1 ? qs[0].id : qs.length + ' ใบ'} แล้ว · ไปที่ Excel กดปุ่ม 1 รับจากเว็บ (Ctrl+Shift+M)` : 'คัดลอกไม่ได้ · ลองกดอีกครั้ง'); return ok;
}
const sapUnit = () => S.sapU === 'FM' ? 'FM' : 'RMT', sapSys = () => sapUnit() === 'FM' ? 'K2' : 'SAP';
const sapNew = u => D.requests.filter(q => q.status === 'wait_admin' && q.job_type === 'normal' && (!u || q.repair_unit === u)).sort((a, b) => a.created_at < b.created_at ? -1 : 1);
// ส่งช่างไปก่อนแล้ว ยังไม่มีเลขที่ · ใบที่ปิดแล้วแก้ได้เฉพาะผู้ดูแลระบบ (60 วันล่าสุด)
const sapNoRef = u => D.requests.filter(q => q.job_type === 'normal' && !q.external_ref && (!u || q.repair_unit === u) && (q.status === 'ext_repair' || (isAdmin() && q.status === 'closed' && Date.now() - new Date(q.end_at || q.updated_at) < 60 * 864e5)));
const sapSent = u => D.requests.filter(q => q.job_type === 'normal' && q.external_ref && q.repair_unit === u && q.status === 'ext_repair').sort((a, b) => a.created_at < b.created_at ? -1 : 1);
const sapPick = () => { const off = S.sapOff ||= {}; return [...sapNew(sapUnit()), ...sapNoRef(sapUnit())].filter(q => !off[q.id]); };
function sapPage() {
  if (!isSap()) return '<div class="h-row"><h1>แจ้ง SAP / K2</h1></div><div class="empty">หน้านี้สำหรับ Admin ที่แจ้ง SAP / K2</div>';
  const u = sapUnit(), sys = sapSys(), a = sapNew(u), b = sapNoRef(u), c = sapSent(u), n = sapPick().length, inp = S.sapIn ||= {}, off = S.sapOff ||= {};
  const row = q => `<div class="sq-r" data-sq="${esc(q.id)}"><label class="sq-c"><input type="checkbox" data-sqc="${esc(q.id)}" ${off[q.id] ? '' : 'checked'} aria-label="เลือก ${esc(q.id)}"></label>
      <button type="button" class="sq-t" data-open="${esc(q.id)}"><b>${esc(q.machine_no || '-')} · ${esc(String(q.symptom || '').slice(0, 80))}</b><small>${esc(q.id)} · ${esc(nm(q.reporter))} · แจ้ง ${dmy(q.created_at)} <span class="u-${esc(q.urgency)}">${esc(q.urgency)}</span>${q.machine_down ? ' · เครื่องหยุด' : ''}</small></button>
      ${u === 'RMT' ? `<button type="button" class="btn ghost sm sq-n" data-sqn="${esc(q.id)}" aria-label="แจ้งใน SAP ${esc(q.id)}">แจ้งใน SAP</button>` : ''}
      <input class="inp" data-sqi="${esc(q.id)}" value="${esc(inp[q.id] || '')}" placeholder="เลขที่ ${sys}" aria-label="เลขที่ ${sys} ของ ${esc(q.id)}" autocomplete="off"></div>`;
  const sec = (l, h) => l.length ? `<h3 class="sec">${h} (${l.length})</h3><div class="sq">${l.map(row).join('')}</div>` : '';
  return `<div class="h-row"><h1>แจ้ง SAP / K2</h1><div class="seg" role="group" aria-label="ระบบที่แจ้ง">${[['RMT', 'SAP · RMT'], ['FM', 'K2 · FM']].map(([k, l]) => `<button class="${u === k ? 'on' : ''}" aria-pressed="${u === k}" data-squ="${k}">${l} ${sapNew(k).length + sapNoRef(k).length}</button>`).join('')}</div></div>
    ${a.length || b.length ? `<section class="box sq-go"><div class="btns">${u === 'RMT' ? `<button class="btn" id="sqNoti" ${n ? '' : 'disabled'}>แจ้งใน SAP ทั้งหมด (<span class="sqN">${n}</span> ใบ)</button>` : ''}
      <button class="btn ${u === 'RMT' ? 'ghost' : ''}" id="sqCopy" ${n ? '' : 'disabled'}>คัดลอกไปวางใน Excel${u === 'RMT' ? '' : ` (<span class="sqN">${n}</span> ใบ)`}</button><button class="btn ghost" id="sqXls" ${n ? '' : 'disabled'}>ดาวน์โหลดไฟล์ Excel</button></div>
      ${u === 'RMT' ? `<ol class="sq-how"><li>กด <b>แจ้งใน SAP</b> แล้วไปที่ไฟล์ Excel ชีต SAP_Notif คลิกปุ่ม <b>1 รับจากเว็บ</b></li><li>คลิกปุ่ม <b>2 กรอกใบถัดไปใน SAP</b> ตรวจแล้วกด Save ใน SAP เอง แล้วคลิกปุ่ม 2 ซ้ำเพื่อเก็บเลขที่และไปใบถัดไป</li><li>ครบแล้วคลิกปุ่ม <b>3 คัดลอกเลขที่กลับเว็บ</b> แล้วกลับมาหน้านี้ กด <b>Ctrl+V</b> เลขที่จะเข้าช่องให้</li></ol>
      <p class="sub">ปุ่มลัดแทนปุ่ม 1, 2, 3: Ctrl+Shift+M, N, B</p><p class="sub">ใช้ครั้งแรก: <a href="sap/SapNotif.bas" download="SapNotif.bas">ดาวน์โหลดมาโคร SapNotif.bas</a> ใส่ในไฟล์ Excel ที่ใช้กับ SAP · ส่วนกรอกใน SAP ยังรอสคริปต์ที่อัดจากคอมโรงงาน ตอนนี้ใช้ได้ในโหมดทดลอง</p>` : '<p class="sub">คัดลอกแล้วไปที่ชีทรับข้อมูล ล้างของเดิม แล้ววางที่ช่อง A1 · ใบละ 1 แถว มีหัวตาราง</p>'}</section>
    ${sec(a, 'รอแจ้ง ' + sys)}${sec(b, 'ส่งช่างไปแล้ว ยังไม่มีเลขที่')}
    <section class="box sq-back"><h3>ใส่เลขที่ใบแจ้ง</h3><label class="sub" for="sqPaste">พิมพ์ในช่องของแต่ละใบ หรือคัดลอกจาก Excel มาวางตรงนี้ (เลขใบงานในเว็บ กับ เลขที่ ${sys})</label>
      <textarea id="sqPaste" class="inp" rows="3" placeholder="MR-2026-0001	1000123"></textarea><p class="sub" id="sqMsg" role="status"></p>
      <button class="btn ok" id="sqSave">บันทึกเลขที่</button></section>` : `<div class="empty">ไม่มีใบที่รอแจ้ง ${sys}</div>`}
    ${c.length ? `<h3 class="sec">แจ้งแล้ว รอ ${u} ซ่อม (${c.length})</h3><div class="sq">${c.map(q => `<div class="sq-r sq-d"><button type="button" class="sq-t" data-open="${esc(q.id)}"><b>${esc(q.machine_no || '-')} · ${esc(String(q.symptom || '').slice(0, 80))}</b><small>${esc(q.id)} · แจ้งในเว็บมา ${daysSince(q.created_at)} วัน</small></button><b class="mono">${esc(q.external_ref)}</b>${dueBadge(q)}</div>`).join('')}</div>` : ''}`;
}
// อ่านแถวที่วาง: 2 คอลัมน์ (เลขใบงาน, เลขที่) หรือทั้งแถวของชีท · รับเฉพาะที่หน้าตาเป็นเลขที่ใบแจ้ง
const okRef = v => /^[A-Za-z0-9][A-Za-z0-9\/-]{3,29}$/.test(v) && (v.match(/\d/g) || []).length >= 4 && !/^\d+[Ee]\d+$/.test(v);
function sapRead(text, ids) {
  const got = {}, bad = [];
  String(text).split(/\r?\n/).filter(l => l.trim()).forEach(l => {
    const tab = l.includes('\t'), t = (tab ? l.split('\t') : l.trim().split(/[\s,;]+/)).map(x => x.trim()), i = t.findIndex(x => ids.some(d => d.toLowerCase() === x.toLowerCase()));
    if (i < 0) { if (!t.includes(SAP_COLS[0])) bad.push(l.trim().slice(0, 40)); return; }
    const id = ids.find(d => d.toLowerCase() === t[i].toLowerCase()), rest = t.filter((x, j) => j !== i && x), ref = t.length >= SAP_COLS.length ? t[SAP_COLS.length - 1] : rest.length === 1 ? rest[0] : '';
    if (okRef(ref)) got[id] = ref; else bad.push(`${id} ${ref || '(ไม่มีเลขที่)'}`);
  });
  return { got, bad };
}
function bindSap() {
  if (S.view !== 'sap' || !isSap()) return;
  const inp = S.sapIn ||= {}, off = S.sapOff ||= {}, msg = t => { $('#sqMsg').textContent = t; };
  $$('[data-squ]').forEach(b => b.onclick = () => { S.sapU = b.dataset.squ; render(); });
  if (!$('#sqCopy')) return;
  $$('[data-sqc]').forEach(c => c.onchange = () => { off[c.dataset.sqc] = !c.checked; const n = sapPick().length; $('.sqN').textContent = n; ['#sqNoti', '#sqCopy', '#sqXls'].forEach(k => $(k) && ($(k).disabled = !n)); });
  $('#sqNoti') && ($('#sqNoti').onclick = () => notiSend(sapPick()));
  $$('[data-sqn]').forEach(b => b.onclick = () => notiSend(D.requests.filter(q => q.id === b.dataset.sqn)));
  $$('[data-sqi]').forEach(e => e.oninput = () => { inp[e.dataset.sqi] = e.value; delete $('#sqSave').dataset.sure; $('#sqSave').textContent = 'บันทึกเลขที่'; });
  const rows = () => [SAP_COLS, ...sapPick().map(sapLine)];
  $('#sqCopy').onclick = async () => { const l = rows(); toast(await copyText(tsv(l)) ? `คัดลอก ${l.length - 1} ใบแล้ว ไปวางที่ช่อง A1 ได้เลย` : 'คัดลอกไม่ได้ · ใช้ปุ่มดาวน์โหลดไฟล์ Excel แทน'); };
  $('#sqXls').onclick = () => {
    const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(rows()); ws['!cols'] = SAP_COLS.map((h, i) => ({ wch: [7, 8].includes(i) ? 40 : i === 2 || i === 4 ? 28 : 15 }));
    XLSX.utils.book_append_sheet(wb, ws, 'DataWeb'); XLSX.writeFile(wb, `CAPD-${sapSys()}-${todayStr()}.xlsx`);
  };
  $('#sqPaste').oninput = e => {
    if (!e.target.value.trim()) return msg('');
    const { got, bad } = sapRead(e.target.value, [...$$('[data-sqi]')].map(x => x.dataset.sqi)), n = Object.keys(got).length;
    $$('[data-sqi]').forEach(x => { if (got[x.dataset.sqi]) { x.value = got[x.dataset.sqi]; x.oninput(); } });
    msg(`ใส่ให้แล้ว ${n} ใบ${n ? ' · ตรวจแล้วกดบันทึก' : ''}${bad.length ? ` · อ่านไม่ได้ ${bad.length} แถว: ${bad.slice(0, 3).join(' | ')}` : ''}`);
  };
  $('#sqSave').onclick = async e => {
    const bt = e.currentTarget, todo = [...$$('[data-sqi]')].map(x => [D.requests.find(q => q.id === x.dataset.sqi), x.value.trim()]).filter(x => x[0] && x[1]);
    if (!todo.length) return toast('ยังไม่ได้ใส่เลขที่');
    const same = todo.filter(([q, v], i) => todo.some((o, j) => j !== i && o[1] === v) || D.requests.some(o => o.id !== q.id && o.external_ref === v));
    if (same.length && !bt.dataset.sure) { bt.dataset.sure = 1; bt.textContent = 'ยืนยันบันทึกเลขซ้ำ?'; return msg(`เลขซ้ำกับใบอื่น: ${same.map(([q, v]) => `${q.id} = ${v}`).join(' | ')}`); }
    bt.disabled = true; const bad = []; let n = 0;
    for (const [q, v] of todo) {
      const sys = q.repair_unit === 'FM' ? 'K2' : 'SAP', isNew = q.status === 'wait_admin';
      // เปิดหน้าค้างไว้: อ่านล่าสุดก่อน ไม่ทับเลขที่คนอื่นบันทึก
      const { data: now, error: e1 } = await sb.from('requests').select('id,status,external_ref').eq('id', q.id).single();
      if (e1 || !now || now.status !== q.status || now.external_ref) { bad.push(`${q.id} ${e1 ? 'อ่านข้อมูลไม่ได้' : 'มีคนแก้ไปแล้ว'}`); if (!e1) delete inp[q.id]; continue; }
      const { error } = await sb.from('requests').update(isNew ? { status: 'ext_repair', external_ref: v } : { external_ref: v }).eq('id', q.id).eq('status', q.status);
      if (error) { bad.push(`${q.id} ${error.message}`); continue; }
      await addLog(q.id, isNew ? `Admin แจ้งซ่อม ${q.repair_unit} ผ่าน ${sys} เลขที่ ${v}` : `Admin ใส่เลขที่ ${sys} ภายหลัง: ${v}`);
      n++; delete inp[q.id]; delete off[q.id];
    }
    toast(bad.length ? `บันทึก ${n} ใบ · ไม่สำเร็จ ${bad.length}: ${bad.slice(0, 2).join(' | ')}` : `บันทึกเลขที่ ${n} ใบแล้ว`);
    await loadAll(); render();
  };
}
// วางเลขที่จาก Excel ตรงไหนของหน้าก็ได้
document.addEventListener('paste', e => {
  const box = $('#sqPaste'), t = e.clipboardData?.getData('text/plain') || '';
  if (S.view !== 'sap' || !box || $('#modal') || e.target.closest?.('textarea') || (e.target.closest?.('input') && !t.includes('\t'))) return;
  e.preventDefault(); box.value = t; box.oninput({ target: box }); box.scrollIntoView({ block: 'center' });
});
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* เบราว์เซอร์เก่า / ไม่ให้สิทธิ์: ใช้วิธีเดิม */ }
  const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; document.body.append(a); a.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
  a.parentNode.removeChild(a); return ok;
}
function sapLaterBox(q) {
  if (!isSap() || q.job_type !== 'normal' || q.external_ref || !(q.status === 'ext_repair' || (isAdmin() && q.status === 'closed'))) return '';
  return box(`Admin: ใส่เลขที่ ${q.repair_unit === 'FM' ? 'K2' : 'SAP'} ภายหลัง (ซ่อมด่วนนอกเวลา)`, `${sapCopy(q)}<div class="form"><div class="field"><label for="slRef">เลขที่ใบแจ้งงาน ${q.repair_unit === 'FM' ? 'K2' : 'SAP'} *</label><input id="slRef" class="inp"></div></div>
    <div class="btns" style="margin-top:12px"><button class="btn ok" data-act="admin_ref">บันทึกเลขที่</button></div>`);
}
// Foreman Day เปลี่ยนช่องทางซ่อมในใบเดิม: RMT <-> FM หรือส่งต่อ Vendor
function rerouteBox(q) {
  if (!canFD(q.machine_no)) return '';
  const other = q.repair_unit === 'FM' ? 'RMT' : 'FM';
  return box('เปลี่ยนช่องทางซ่อม', `<p class="sub" style="margin-top:0">ใช้เมื่อ ${esc(q.repair_unit)} ซ่อมไม่ได้ หรือเลือกหน่วยซ่อมผิด · ทำต่อในใบงานเดิม</p><div class="choice">
      <label><input type="radio" name="rrTo" value="special" checked> <b>Special</b> · ให้ Vendor ซ่อม (ใบเสนอราคา → MEMO → PO)</label>
      <label><input type="radio" name="rrTo" value="${other}"> <b>Normal · ${other}</b> · Admin แจ้งผ่าน ${other === 'FM' ? 'K2' : 'SAP'}</label></div>
    <div class="form" style="margin-top:10px"><div class="field"><label for="rrWho">ผู้รับผิดชอบงาน Special</label><select id="rrWho" class="inp">${userOpts([S.me, ...usersBy('member', 'foreman_day').filter(u => u.email !== S.me.email)], S.me.email)}</select></div>
      <div class="field"><label for="rrNote">เหตุผล *</label><input id="rrNote" class="inp" placeholder="เช่น ไม่มีอะไหล่ ต้องให้ผู้ผลิตซ่อม"></div></div>
    <div class="btns" style="margin-top:12px"><button class="btn warn" data-act="reroute">เปลี่ยนช่องทางซ่อม</button></div>`);
}
function actions(q) {
  if (!OPEN(q.status)) return sapLaterBox(q);
  const me = S.me.email, mine = isMine(q) || isAdmin();
  const waitNote = () => `<div class="note">ขั้นตอนนี้รอ <b>${esc(ownerText(q))}</b></div>`;
  const nightBox = () => box('ซ่อมด่วนนอกเวลา Admin (High)', `<p class="sub" style="margin-top:0">ส่งช่างซ่อมได้ทันที ไม่ต้องรอ Admin · Admin จะใส่เลขที่ SAP / K2 ภายหลังในเวลาทำงาน</p>
      <div class="choice"><label><input type="radio" name="ntUnit" value="RMT"> <b>RMT</b> · แจ้ง SAP ภายหลัง</label><label><input type="radio" name="ntUnit" value="FM"> <b>FM</b> · แจ้ง K2 ภายหลัง</label></div>
      <div class="form" style="margin-top:10px"><div class="field full"><label for="ntNote">ติดต่อช่าง / หมายเหตุ</label><input id="ntNote" class="inp" placeholder="เช่น โทรแจ้งช่าง RMT กะดึก คุณ…"></div></div>
      <div class="btns" style="margin-top:12px"><button class="btn ok" data-act="night_approve">อนุมัติซ่อมด่วน</button></div>`);
  const back = q.return_note ? `<div class="note" style="margin-bottom:10px">${esc(q.return_note)}</div>` : '';
  switch (q.status) {
    case 'pending_fd':
      if (!canFD(q.machine_no)) return canNightApprove(q) ? nightBox() : waitNote();
      if (q.job_type === 'purchase') return box('Foreman Day: อนุมัติคำขอซื้อ', `${itemsTable(q)}<div class="form" style="margin-top:10px">
          <div class="field"><label for="apAssignee">ผู้รับผิดชอบ (ขอใบเสนอราคา / MEMO / รับของ)</label><select id="apAssignee" class="inp">${userOpts([S.me, ...usersBy('member', 'foreman_day').filter(u => u.email !== me)], q.reporter === me || !activeUsers().some(u => u.email === q.reporter && ['member', 'foreman_day'].includes(u.role)) ? me : q.reporter)}</select></div>
          <div class="field"><label for="apNote">หมายเหตุ (ต้องกรอกถ้าไม่อนุมัติ)</label><input id="apNote" class="inp"></div></div>
        <div class="btns" style="margin-top:12px"><button class="btn ok" data-act="fd_approve">อนุมัติคำขอซื้อ</button><button class="btn bad" data-act="fd_reject">ไม่อนุมัติ · ส่งกลับ</button></div>`);
      return box('Foreman Day: อนุมัติซ่อม' + (!fdsFor(q.machine_no).includes(me) && fdsFor(q.machine_no).length ? ' <span class="sub">(แทน ' + esc(fdsFor(q.machine_no).map(nm).join(', ')) + ')</span>' : ''), (q.approved_at ? back : '') + `<div class="choice">
        <label><input type="radio" name="apType" value="RMT"> <b>Normal · RMT</b> · Admin แจ้งซ่อมผ่าน SAP</label>
        <label><input type="radio" name="apType" value="FM"> <b>Normal · FM</b> · Admin แจ้งซ่อมผ่าน K2</label>
        <label><input type="radio" name="apType" value="special"> <b>Special</b> · ขอใบเสนอราคา Vendor → MEMO → Manager App → PO</label></div>
        <div class="form" style="margin-top:10px">
          <div class="field"><label for="apUrg">ความเร่งด่วน</label><select id="apUrg" class="inp">${OPT.prio.map(p => `<option value="${p}" ${p === q.urgency ? 'selected' : ''}>${p} · ภายใน ${SLA_DAYS[p]} วัน</option>`).join('')}</select><span class="hint">เปลี่ยนได้ กำหนดเสร็จคำนวณใหม่ · งาน Special ไม่นับกำหนดเสร็จ</span></div>
          <div class="field"><label for="apAssignee">ผู้รับผิดชอบงาน Special</label><select id="apAssignee" class="inp">${userOpts([S.me, ...usersBy('member', 'foreman_day').filter(u => u.email !== me)], me)}</select><span class="hint">Foreman Day ทำเอง หรือมอบหมาย Member</span></div>
          <div class="field"><label for="apNote">หมายเหตุ (ต้องกรอกถ้าไม่อนุมัติ)</label><input id="apNote" class="inp"></div>
        </div>
        <div class="btns" style="margin-top:12px"><button class="btn ok" data-act="fd_approve">อนุมัติซ่อม</button><button class="btn bad" data-act="fd_reject">ไม่อนุมัติ · ส่งกลับ</button></div>`) + (canNightApprove(q) ? nightBox() : '');
    case 'returned':
      if (!(q.reporter === me || isAdmin() || is('foreman_shift', 'foreman_day'))) return waitNote();
      if (q.job_type === 'purchase') return box('คำขอซื้อถูกส่งกลับ: แก้แล้วส่งใหม่', `<p class="sub" style="margin-top:0">เหตุผล: ${esc(q.return_note || '-')}</p>
        ${itemRows(q.items || [])}<div class="field" style="margin-top:10px"><label for="prWhy">เหตุผลที่ขอซื้อ *</label><input id="prWhy" class="inp" value="${esc(buyWhy(q))}"></div>
        <div class="btns" style="margin-top:12px"><button class="btn" data-act="buy_resend">ส่งให้ Foreman Day อนุมัติอีกครั้ง</button></div>`);
      return box('ใบงานถูกส่งกลับ: ลองแก้ไขอีกครั้ง', `<p class="sub" style="margin-top:0">เหตุผล: ${esc(q.return_note || '-')}</p>
        <div class="choice"><label><input type="radio" name="rtMode" value="resubmit" checked> แก้ไขเองไม่ได้ · ส่งให้ Foreman Day อนุมัติอีกครั้ง</label><label><input type="radio" name="rtMode" value="self"> แก้ไขเองได้แล้ว · บันทึกและปิดงาน</label></div>
        <div id="rtResubmit" class="form" style="margin-top:10px">
          <div class="field full"><label for="rtSym">อาการที่พบ</label><textarea id="rtSym" class="inp" rows="2">${esc(q.symptom)}</textarea></div>
          <div class="field full"><label for="rtFirst">วิธีแก้ไขเบื้องต้นที่ทำเพิ่ม</label><textarea id="rtFirst" class="inp" rows="2">${esc(q.first_fix || '')}</textarea></div>
        </div>
        <div id="rtSelf" hidden style="margin-top:10px">${closeFields('rt', q)}</div>
        <div class="btns" style="margin-top:12px"><button class="btn" data-act="returned_go">บันทึก</button></div>`);
    case 'wait_admin':
      if (!isSap()) return waitNote() + rerouteBox(q);
      return box(`Admin: แจ้งซ่อม ${esc(q.repair_unit)} ผ่าน ${q.repair_unit === 'FM' ? 'K2' : 'SAP'}`, `${sapCopy(q)}<div class="form">
        <div class="field"><label for="exRef">เลขที่ใบแจ้งงาน ${q.repair_unit === 'FM' ? 'K2' : 'SAP'} *</label><input id="exRef" class="inp"></div>
        <div class="field"><label for="exFiles">ภาพถ่าย / หลักฐานการแจ้ง</label><input id="exFiles" class="inp" type="file" multiple></div></div>
        <div class="btns" style="margin-top:12px"><button class="btn ok" data-act="admin_report">บันทึกการแจ้งซ่อม</button></div>`) + box('ส่งกลับ Foreman Day', `<p class="sub" style="margin-top:0">ใช้เมื่อแจ้งไม่ได้ หรือ Foreman Day เลือกหน่วยซ่อมผิด</p><div class="field"><label for="sbNote">เหตุผลที่ส่งกลับ *</label><input id="sbNote" class="inp"></div>
        <div class="btns" style="margin-top:10px"><button class="btn bad" data-act="admin_back">ส่งกลับให้ Foreman Day เลือกใหม่</button></div>`) + rerouteBox(q);
    case 'ext_repair':
      if (!canFD(q.machine_no)) return sapLaterBox(q) || waitNote();
      return sapLaterBox(q) + box(`Foreman Day: สรุปผลการซ่อมของ ${esc(q.repair_unit)} แล้วปิดงาน`, closeFields('ex', q) + `<div class="btns" style="margin-top:12px"><button class="btn ok" data-act="close_ext">สรุปและปิดงาน</button></div>`) + rerouteBox(q);
    case 'quotation': case 'memo_rejected':
      if (!(mine || is('foreman_day'))) return waitNote();
      return (q.job_type === 'pmcal' && !q.action_at ? box('เริ่มดำเนินการ PM/CAL', `<p class="sub" style="margin-top:0">กดเมื่อเริ่มขอใบเสนอราคาจาก Vendor แล้ว ระบบจะหยุดส่งอีเมลเตือน</p><div class="btns"><button class="btn warn" data-act="pm_action">เริ่มดำเนินการแล้ว</button></div>`) : '')
        + (q.job_type === 'pmcal' && q.pmcal_kind === 'PM' ? box('ทำ PM เองในแผนก', `<p class="sub" style="margin-top:0">ไม่ต้องทำ MEMO และ PO · บันทึกสิ่งที่ทำแล้วปิดงานได้เลย</p>${closeFields('ph', q)}<div class="btns" style="margin-top:12px"><button class="btn ok" data-act="close_inhouse">บันทึกและปิดงาน PM</button></div>`) : '')
        + box(q.status === 'memo_rejected' ? 'แก้ไข MEMO แล้วส่งอนุมัติใหม่' : 'ใบเสนอราคา และออก MEMO', (q.status === 'memo_rejected' ? `<p class="u-Critical" style="margin-top:0">MEMO ไม่อนุมัติ: ${esc(q.return_note || '-')}</p>` : back) + memoForm(q) + `<div class="btns" style="margin-top:12px"><button class="btn ghost" id="memoPrev" type="button">ดูตัวอย่าง MEMO</button><button class="btn ghost" data-act="memo_draft">บันทึกร่าง</button><button class="btn ok" data-act="memo_submit">ส่ง MEMO ให้ Manager อนุมัติ</button></div>`);
    case 'memo_approval': {
      const cur = q.memo_approvers[q.memo_step];
      if (cur !== me) return waitNote();
      return box(`App ${q.memo_step + 1}: พิจารณา MEMO ${esc(q.memo_no || '')}`, `<p style="margin-top:0">เลือก <b>${esc(q.vendor || '-')}</b> · ราคา <b>${money(q.quotation_amount)}</b> · วงเงินนี้ต้องอนุมัติระดับ <b>${authLevel(q.quotation_amount)}</b></p>
        ${quoteTable(q)}${(q.quotes || []).some(x => x.chosen && x.valid && x.valid < todayStr()) ? '<div class="note" style="margin-top:8px;background:var(--bad-bg)">ใบเสนอราคาที่เลือกหมดอายุยืนราคาแล้ว ควรขอยืนยันราคากับ Vendor ก่อนอนุมัติ</div>' : ''}
        ${q.memo_doc ? '<div class="btns" style="margin:8px 0"><button class="btn ghost sm" data-memo="1">เปิด MEMO</button></div>' : ''}
        <div class="field"><label for="maNote">ความเห็น (ต้องกรอกถ้าไม่อนุมัติ)</label><input id="maNote" class="inp"></div>
        <div class="btns" style="margin-top:12px"><button class="btn ok" data-act="memo_approve">อนุมัติ</button><button class="btn bad" data-act="memo_reject">ไม่อนุมัติ · ส่งกลับแก้ไข</button></div>`);
    }
    case 'po_vendor': {
      let html = '';
      if (isSap() && !q.po_no) html += box('Admin: ออก PO', `<div class="form"><div class="field"><label for="poNo">เลขที่ PO *</label><input id="poNo" class="inp"></div><div class="field"><label for="poFiles">ไฟล์ PO</label><input id="poFiles" class="inp" type="file" multiple></div></div><div class="btns" style="margin-top:12px"><button class="btn ok" data-act="po_save">บันทึก PO</button></div>`);
      if (q.job_type === 'purchase' && (q.assignee === me || canFD(q.machine_no) || isAdmin())) {
        html += box('รับของเข้า', q.po_no ? receiveForm(q) : '<div class="note">รับของได้หลังจาก Admin บันทึกเลขที่ PO แล้ว</div>');
      } else if (q.assignee === me || canFD(q.machine_no) || isAdmin()) {
        html += box('นัด Vendor เข้าดำเนินการ', `<div class="form"><div class="field"><label for="vdDate">วันนัด Vendor</label><input id="vdDate" class="inp" type="date" value="${esc(q.vendor_date || '')}"></div></div><div class="btns" style="margin-top:12px"><button class="btn" data-act="vendor_date">บันทึกวันนัด</button></div>`);
        const needCert = q.job_type === 'pmcal' && q.pmcal_kind === 'CAL', hasCert = (q.attachments || []).some(a => a.kind === 'cert');
        const certField = needCert ? `<div class="field full cert-f"><label for="pvCert">ใบ Certificate การสอบเทียบ ${hasCert ? '(แนบไว้แล้ว · แนบเพิ่มได้)' : '*'}</label><input id="pvCert" class="inp" type="file" accept=".pdf,image/*" multiple><span class="hint">ไฟล์ PDF หรือรูปถ่ายใบ Certificate จาก Vendor · บังคับสำหรับงาน CAL</span></div>` : '';
        html += box('สรุปผลก่อนปิดงาน', q.po_no ? closeFields('pv', q) + certField + (needCert && D.hasCal ? `<p class="cr-h">ผลสอบเทียบ</p>${calFields(q.machine_no, q)}` : '') + `<div class="btns" style="margin-top:12px"><button class="btn ok" data-act="close_special">สรุปและปิดงาน</button></div>` : '<div class="note">ปิดงานได้หลังจาก Admin บันทึกเลขที่ PO แล้ว</div>');
      }
      if ((q.assignee === me || canFD(q.machine_no) || isAdmin()) && !(q.items || []).some(x => Number(x.recv) > 0)) html += box('Vendor ทำงานให้ไม่ได้', `<p class="sub" style="margin-top:0">กลับไปขั้นใบเสนอราคา ต้องส่ง MEMO อนุมัติใหม่${q.po_no ? ' · แจ้ง Admin ยกเลิก PO ' + esc(q.po_no) + ' ในระบบจัดซื้อด้วย' : ''}</p>
        <div class="field"><label for="vcNote">เหตุผล *</label><input id="vcNote" class="inp" placeholder="เช่น Vendor ส่งของไม่ได้"></div><div class="btns" style="margin-top:10px"><button class="btn bad" data-act="vendor_cancel">กลับไปขอราคาใหม่</button></div>`);
      return html || waitNote();
    }
  }
  return '';
}

// พักงาน: คนที่ต้องทำขั้นนี้ หรือ Foreman Day ของเครื่อง หรือ Admin (ฐานข้อมูลตรวจซ้ำ)
const canHold = q => HOLD_STATUSES.includes(q.status) && (isAdmin() || isMine(q) || canFD(q.machine_no));
function holdBox(q) {
  if (!canHold(q) || !q.hold_reason) return '';
  return `<div class="box hold"><h3>พักงานอยู่: ${esc(q.hold_reason)}</h3><p class="sub" style="margin-top:0">ตั้งแต่ ${fd(q.hold_since)} (${daysSince(q.hold_since)} วัน)${q.hold_note ? ' · ' + esc(q.hold_note) : ''}</p><div class="btns"><button class="btn" data-act="hold_off">ดำเนินการต่อ</button></div></div>`;
}

// ---------- คำขอซื้อ ----------
function itemsTable(q) {
  const it = q.items || []; if (!it.length) return '';
  return `<div class="tbl-wrap"><table><thead><tr><th>รายการ</th><th>Part no</th><th class="num">จำนวน</th>${it.some(x => x.recv != null) ? '<th class="num">รับแล้ว</th><th class="num">ค้าง</th><th>คลัง</th>' : ''}</tr></thead><tbody>${it.map(x => `<tr><td>${esc(x.name)}</td><td class="mono">${esc(x.part_no || '-')}</td><td class="num">${qty(x.qty)} ${esc(x.unit || '')}</td>${it.some(y => y.recv != null) ? `<td class="num">${x.recv != null ? qty(x.recv) : '-'}</td><td class="num">${left(x) ? `<b class="u-High">${qty(left(x))}</b>` : '-'}</td><td>${x.stocked ? '<span class="pill s-confirm">เข้าคลัง</span>' : '<span class="sub">ไม่เก็บ Stock</span>'}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}
const left = x => Math.max(0, Math.round((Number(x.qty) - Number(x.recv || 0)) * 1000) / 1000);
function receiveForm(q) {
  const it = q.items || [], part = it.some(x => Number(x.recv || 0) > 0);
  return `<p class="sub" style="margin-top:0">ใส่จำนวนที่ได้รับรอบนี้ · ของมาไม่ครบรับบางส่วนก่อนได้ ระบบพักงาน “รอ Vendor” ไว้จนรับครบ · รายการที่มี Part no เข้าคลังอัตโนมัติ${canParts() ? ' · รายการใหม่ติ๊ก “เพิ่มเป็นอะไหล่” เพื่อเปิดรหัสใหม่' : ''}</p>
  <div class="tbl-wrap"><table class="qtbl"><thead><tr><th>รายการ</th><th class="num">สั่ง</th>${part ? '<th class="num">รับแล้ว</th>' : ''}<th>รับรอบนี้</th><th>คลังอะไหล่</th></tr></thead><tbody>${it.map((x, i) => `<tr><td>${esc(x.name)}${x.part_no ? `<br><span class="sub mono">${esc(x.part_no)}</span>` : ''}</td><td class="num">${qty(x.qty)} ${esc(x.unit || '')}</td>${part ? `<td class="num">${qty(x.recv || 0)}</td>` : ''}
    <td><input id="rcQ${i}" class="inp" type="number" min="0" step="any" value="${left(x)}" aria-label="รับรอบนี้รายการที่ ${i + 1}"></td>
    <td>${x.part_no ? `<span class="pill s-confirm">เข้าคลัง ${esc(x.part_no)}</span>` : canParts() ? `<label><input type="checkbox" id="rcNew${i}"> เพิ่มเป็นอะไหล่</label><input id="rcPn${i}" class="inp" placeholder="Part no ใหม่" style="margin-top:4px" aria-label="Part no ใหม่รายการที่ ${i + 1}">` : '<span class="sub">ค่าใช้จ่าย ไม่เก็บ Stock</span>'}</td></tr>`).join('')}</tbody></table></div>
  <div class="form" style="margin-top:10px"><div class="field"><label for="rcNote">หมายเหตุการรับของ</label><input id="rcNote" class="inp" placeholder="เช่น ใบส่งของเลขที่ … · ส่วนที่เหลือได้ 25 พ.ย."></div>
    <div class="field"><label for="rcFiles">ใบส่งของ / รูป</label><input id="rcFiles" class="inp" type="file" multiple></div>
    <div class="field full"><label><input type="checkbox" id="rcForce"> ปิดคำขอซื้อเลย แม้ยังได้ของไม่ครบ (ไม่รอส่วนที่เหลือ)</label></div></div>
  <div class="btns" style="margin-top:12px"><button class="btn ok" data-act="recv_close">บันทึกรับของ</button></div>`;
}
async function receiveAndClose(q) {
  const items = (q.items || []).map((x, i) => ({ ...x, now: parseFloat($('#rcQ' + i)?.value) || 0 }));
  if (items.some(x => x.now < 0)) return toast('จำนวนรับต้องไม่ติดลบ');
  const force = $('#rcForce')?.checked;
  if (!items.some(x => x.now > 0) && !force) return toast('ใส่จำนวนที่ได้รับ หรือติ๊ก “ปิดคำขอซื้อเลย”');
  const newParts = [];
  for (const [i, x] of items.entries()) if (!x.part_no && x.now > 0 && $('#rcNew' + i)?.checked) {
    const pn = ($('#rcPn' + i)?.value || '').trim();
    if (!pn) return toast('ใส่ Part no ใหม่ของ ' + x.name);
    if (D.parts.some(y => y.part_no === pn)) return toast('Part no ' + pn + ' มีอยู่แล้ว');
    newParts.push(pn); x.part_no = pn; x.newPart = true;
  }
  $$('[data-act]').forEach(b => b.disabled = true);
  try {
    const price = items.length === 1 && q.quotation_amount && Number(items[0].qty) ? Math.round(Number(q.quotation_amount) / Number(items[0].qty) * 100) / 100 : null;
    const parts = items.filter(x => x.newPart).map(x => ({ part_no: x.part_no, name: x.name, unit: x.unit || 'ชิ้น', unit_price: price }));
    const tx = items.filter(x => x.part_no && x.now > 0).map(x => { x.stocked = true; return { part_no: x.part_no, qty: x.now, unit_price: price }; });
    items.forEach(x => { x.recv = Math.round((Number(x.recv || 0) + x.now) * 1000) / 1000; });
    const rest = items.filter(x => left(x) > 0), done = !rest.length || force;
    const txt = items.filter(x => x.now > 0).map(x => `${x.name} × ${qty(x.now)}${x.stocked && x.part_no ? ' (เข้าคลัง ' + x.part_no + ')' : ''}`).join(', ');
    const restTxt = rest.map(x => `${x.name} ${qty(left(x))} ${x.unit || ''}`.trim()).join(', ');
    const note = ($('#rcNote')?.value || '').trim();
    const files = await uploadFiles(q.id, 'close', filesOf('rcFiles'));
    const clean = items.map(({ newPart, now, ...x }) => x);
    const all = clean.map(x => `${x.name} × ${qty(x.recv)}`).join(', ');
    const patch = done
      ? { status: 'closed', items: clean, fix_detail: 'รับของ: ' + all + (rest.length ? ' · ไม่รอส่วนที่เหลือ: ' + restTxt : '') + (note ? ' · ' + note : ''), parts_used: all, cost_thb: Number(q.quotation_amount || 0), end_at: new Date().toISOString(), attachments: [...(q.attachments || []), ...files] }
      : { items: clean, hold_reason: 'รอ Vendor / ผู้รับเหมา', hold_note: 'รับของบางส่วนแล้ว ค้าง ' + restTxt + (note ? ' · ' + note : ''), attachments: [...(q.attachments || []), ...files] };
    const { error } = await sb.rpc('purchase_receive', { p: { id: q.id, seen: q.items || [], parts, tx, patch } });
    if (error) throw error;
    await addLog(q.id, (done ? 'รับของและปิดคำขอซื้อ' : 'รับของบางส่วน') + (txt ? ' · ' + txt : '') + (!done ? ' · ค้าง ' + restTxt : rest.length ? ' · ไม่รอส่วนที่เหลือ ' + restTxt : '') + (newParts.length ? ' · เพิ่มอะไหล่ใหม่ ' + newParts.join(', ') : ''));
    toast(done ? 'รับของและปิดคำขอซื้อแล้ว' : 'บันทึกรับของบางส่วนแล้ว · ค้าง ' + restTxt); await loadAll(); openDetail(q.id, false);
  } catch (e) { $$('[data-act]').forEach(b => b.disabled = false); fail(e); }
}
// ตารางรายการขอซื้อ (ใช้ทั้งตอนเปิดคำขอ และแก้หลังถูกส่งกลับ)
const itemRows = rows => `<datalist id="plist">${D.parts.map(x => `<option value="${esc(x.part_no)}">${esc(x.name)} · คงเหลือ ${qty(x.stock)}</option>`).join('')}</datalist><div class="tbl-wrap" style="margin-top:12px"><table class="qtbl"><thead><tr><th>Part no (ถ้ามี)</th><th>ชื่อรายการ *</th><th>จำนวน *</th><th>หน่วย</th></tr></thead><tbody id="prRows">${[0, 1, 2, 3, 4].map(i => { const x = rows[i] || {}, pt = PT(x.part_no); return `<tr>
      <td><input id="prPn${i}" class="inp" list="plist" value="${esc(x.part_no || '')}" aria-label="Part no รายการที่ ${i + 1}"></td><td><input id="prNm${i}" class="inp" value="${esc(x.name || pt.name || '')}" aria-label="ชื่อรายการที่ ${i + 1}"></td>
      <td><input id="prQ${i}" class="inp" type="number" min="0" step="any" value="${x.qty ?? ''}" aria-label="จำนวนรายการที่ ${i + 1}" style="width:90px"></td><td><input id="prU${i}" class="inp" value="${esc(x.unit || pt.unit || '')}" aria-label="หน่วยรายการที่ ${i + 1}" style="width:80px"></td></tr>`; }).join('')}</tbody></table></div>`;
function itemBind() {
  [0, 1, 2, 3, 4].forEach(i => { $('#prPn' + i).onchange = () => { const pt = PT($('#prPn' + i).value.trim()); if (pt.part_no) { if (!$('#prNm' + i).value) $('#prNm' + i).value = pt.name; if (!$('#prU' + i).value) $('#prU' + i).value = pt.unit; } }; });
}
function readItems() {
  const items = [];
  for (const i of [0, 1, 2, 3, 4]) {
    const pn = $('#prPn' + i).value.trim(), name = $('#prNm' + i).value.trim(), n = parseFloat($('#prQ' + i).value);
    if (!pn && !name) continue;
    if (pn && !PT(pn).part_no) return void toast('ไม่พบ Part no ' + pn + ' (ถ้าเป็นของใหม่ เว้นช่อง Part no ไว้)');
    if (!name || !(n > 0)) return void toast(`รายการที่ ${i + 1}: ใส่ชื่อและจำนวน`);
    items.push({ part_no: pn || null, name, qty: n, unit: $('#prU' + i).value.trim() || PT(pn).unit || 'ชิ้น' });
  }
  if (!items.length) return void toast('ใส่รายการที่ขอซื้ออย่างน้อย 1 รายการ');
  return items;
}
const buyText = (items, why) => 'ขอซื้อ: ' + items.map(x => `${x.name} × ${qty(x.qty)}`).join(', ') + ' · ' + why;
const buyWhy = q => { const h = buyText(q.items || [], ''); return String(q.symptom || '').startsWith(h) ? q.symptom.slice(h.length) : q.symptom || ''; };
function purchaseForm(prefill = []) {
  const rows = prefill.length ? prefill : [{}];
  const ms = D.machines.filter(m => m.status !== 'Inactive');
  modal(`<h2>คำขอซื้อ</h2><p class="sub" style="margin-top:0">ส่งให้ Foreman Day อนุมัติ แล้วต่อด้วยใบเสนอราคา / MEMO / PO / รับของเข้าคลัง</p>
    <div class="form"><div class="field"><label for="prMachine">ใช้กับเครื่อง</label><select id="prMachine" class="inp"><option value="">— ไม่ระบุ (ใช้ทั่วไป) —</option>${ms.map(m => `<option value="${esc(m.machine_no)}" ${prefill[0] && (PT(prefill[0].part_no).machines || [])[0] === m.machine_no ? 'selected' : ''}>${esc(m.machine_no)} · ${esc(m.machine_name)}</option>`).join('')}</select></div>
    <div class="field full"><span class="flabel">ความเร่งด่วน *</span>${urgPick('prUrg', false)}</div>
    <div class="field full"><label for="prWhy">เหตุผลที่ขอซื้อ *</label><input id="prWhy" class="inp" value="${prefill.length ? 'เติม Stock อะไหล่ที่ต่ำกว่า Min' : ''}"></div></div>
    ${itemRows(rows)}
    <div class="btns" style="margin-top:14px"><button class="btn" id="prGo">ส่งคำขอซื้อ</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  itemBind();
  $('#prGo').onclick = async () => {
    const items = readItems(); if (!items) return;
    const why = $('#prWhy').value.trim(); if (!why) return toast('ใส่เหตุผลที่ขอซื้อ');
    if (!pickedUrg('prUrg')) return toast('เลือกความเร่งด่วน');
    $('#prGo').disabled = true;
    const { data, error } = await sb.from('requests').insert({ machine_no: $('#prMachine').value || null, reporter: S.me.email, job_type: 'purchase', status: 'pending_fd', items, urgency: document.querySelector('input[name=prUrg]:checked').value, symptom: buyText(items, why) }).select().single();
    if (error) { $('#prGo').disabled = false; return fail(error); }
    await addLog(data.id, 'เปิดคำขอซื้อ ' + items.length + ' รายการ ส่ง Foreman Day อนุมัติ');
    closeModal(); toast(data.id + ' ส่งคำขอซื้อแล้ว'); await loadAll(); openDetail(data.id);
  };
}

// ---------- ทะเบียนอะไหล่ ----------
function partForm(pn) {
  const x = pn ? PT(pn) : { unit: 'ชิ้น', active: true };
  const f = (k, l, t = 'text', v = x[k]) => `<div class="field"><label for="pf-${k}">${l}</label><input id="pf-${k}" class="inp" type="${t}" ${t === 'number' ? 'min="0" step="any"' : ''} value="${esc(v ?? '')}" ${k === 'part_no' && pn ? 'readonly' : ''}></div>`;
  modal(`<h2>${pn ? 'แก้ไขอะไหล่ ' + esc(pn) : 'เพิ่มอะไหล่'}</h2><form id="fPart" class="form">
    ${f('part_no', 'Part no *')}${f('name', 'ชื่ออะไหล่ *')}${f('spec', 'Spec')}${f('unit', 'หน่วย')}
    ${pn ? `<div class="field"><span class="flabel">คงเหลือ</span><div style="padding:9px 0"><b>${qty(x.stock)}</b> ${esc(x.unit)} <span class="sub">(แก้ด้วยปุ่ม ปรับยอด)</span></div></div>` : f('stock', 'ยอดยกมา', 'number', 0)}
    ${f('min_qty', 'Min', 'number')}${f('max_qty', 'Max', 'number')}${f('location', 'ที่เก็บ (Rack)')}${f('unit_price', 'ราคา/หน่วย (บาท)', 'number')}${f('lead_days', 'Lead time (วัน)', 'number')}
    ${f('machines', 'ใช้กับเครื่อง (คั่นด้วย ,)', 'text', (x.machines || []).join(', '))}${f('vendor', 'Vendor')}
    <div class="field"><span class="flabel">สถานะ</span><label><input type="checkbox" id="pf-active" ${x.active !== false ? 'checked' : ''}> ใช้งาน</label></div>
    <div class="full btns"><button class="btn" type="submit">บันทึก</button><button class="btn ghost" type="button" data-close>ยกเลิก</button></div></form>`);
  $('#fPart').onsubmit = async e => {
    e.preventDefault();
    const g = k => $('#pf-' + k)?.value.trim(), n = k => g(k) === '' ? null : Number(g(k));
    const row = { part_no: g('part_no'), name: g('name'), spec: g('spec') || null, unit: g('unit') || 'ชิ้น', min_qty: n('min_qty'), max_qty: n('max_qty'), location: g('location') || null, unit_price: n('unit_price'), lead_days: n('lead_days'), machines: g('machines').split(/[,\\s]+/).filter(Boolean), vendor: g('vendor') || null, active: $('#pf-active').checked };
    if (!row.part_no || !row.name) return toast('ใส่ Part no และชื่ออะไหล่');
    const { error } = pn ? await sb.from('spare_parts').update(row).eq('part_no', pn) : await sb.from('spare_parts').insert(row);
    if (error) return fail(error);
    const open0 = pn ? 0 : n('stock');
    if (open0 > 0) { const r2 = await sb.from('part_tx').insert({ part_no: row.part_no, qty: open0, kind: 'opening', note: 'ยอดยกมา' }); if (r2.error) return fail(r2.error); }
    closeModal(); toast('บันทึกอะไหล่แล้ว'); reload();
  };
}
function adjustForm(pn) {
  const x = PT(pn);
  modal(`<h2>ปรับยอด ${esc(pn)}</h2><p style="margin-top:0">${esc(x.name)} · คงเหลือในระบบ <b>${qty(x.stock)}</b> ${esc(x.unit)}</p>
    <div class="form"><div class="field"><label for="adjN">นับได้จริง *</label><input id="adjN" class="inp" type="number" min="0" step="any" value="${x.stock}"></div>
    <div class="field"><label for="adjNote">เหตุผล *</label><input id="adjNote" class="inp" placeholder="เช่น นับสต็อกประจำเดือน"></div></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="adjGo">บันทึกการปรับยอด</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#adjGo').onclick = async () => {
    const n = parseFloat($('#adjN').value), note = $('#adjNote').value.trim();
    if (!(n >= 0)) return toast('ใส่จำนวนที่นับได้'); if (!note) return toast('ใส่เหตุผลการปรับยอด');
    const d = Math.round((n - Number(x.stock)) * 1000) / 1000; if (!d) { closeModal(); return toast('ยอดเท่าเดิม ไม่ต้องปรับ'); }
    const { error } = await sb.from('part_tx').insert({ part_no: pn, qty: d, kind: 'adjust', note });
    if (error) return fail(error);
    closeModal(); toast(`ปรับยอด ${pn} ${d > 0 ? '+' : ''}${qty(d)}`); reload();
  };
}
/* ---------- รูปเครื่องจักร ---------- */
const mPhotos = no => (D.mphotos || []).filter(x => x.machine_no === no).sort((a, b) => (b.is_main - a.is_main) || String(a.created_at).localeCompare(String(b.created_at)));
const canPhotoAdmin = () => isAdmin() || role() === 'foreman_day';
// ลิงก์รูปจาก Storage (ส่วนตัว): ขอทีละชุดแล้วใส่ src ให้รูปที่รออยู่
const URLS = {}; const signQ = new Set(); let signT = null;
function photoUrl(path) {
  const c = URLS[path]; if (c && c.exp > Date.now()) return c.url;
  signQ.add(path); clearTimeout(signT); signT = setTimeout(flushSign, 20); return '';
}
async function flushSign() {
  const ps = [...signQ]; signQ.clear(); if (!ps.length) return;
  const { data } = await sb.storage.from('request-photos').createSignedUrls(ps, 3600);
  (data || []).forEach((d, i) => { if (d?.signedUrl) URLS[ps[i]] = { url: d.signedUrl, exp: Date.now() + 50 * 60e3 }; });
  $$('img[data-ph]').forEach(img => { const u = URLS[img.dataset.ph]; if (u && img.getAttribute('src') !== u.url) img.src = u.url; });
}
const imgTag = (path, alt, cls = '') => { const u = photoUrl(path); return `<img class="${cls}" data-ph="${esc(path)}" alt="${esc(alt)}" ${u ? `src="${esc(u)}"` : ''}>`; };
const isImgFile = a => /\.(jpe?g|png|webp|gif)$/i.test(a.name || a.path || '');
// รูปจากใบงานของเครื่อง (ล่าสุดก่อน)
function jobPhotos(no) {
  const out = [];
  D.requests.filter(q => q.machine_no === no).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).forEach(q => {
    (q.photos || []).forEach(p => out.push({ path: p, q }));
    (q.attachments || []).filter(isImgFile).forEach(a => out.push({ path: a.path, q }));
  });
  return out.slice(0, 12);
}
function machineGallery(m) {
  if (!D.hasMPhotos) return '';
  const ps = mPhotos(m.machine_no), main = ps[0];
  const add = canAddPhoto() ? `<label class="mg-add" for="mpAdd">${IC.plus}<span>เพิ่มรูป</span></label><input id="mpAdd" type="file" accept="image/*" multiple hidden data-mp="${esc(m.machine_no)}">` : '';
  return `<div class="mgal">${main ? `<button class="mg-main" data-mpview="${main.id}" aria-label="ดูรูป ${esc(m.machine_no)}">${imgTag(main.path, 'รูปเครื่อง ' + m.machine_no)}${main.caption ? `<span class="mg-cap">${esc(main.caption)}</span>` : ''}</button>` : `<div class="mg-main empty">${IC.machine}<span>ยังไม่มีรูปเครื่อง</span></div>`}
    <div class="mg-strip">${ps.slice(1).map(x => `<button class="mg-th" data-mpview="${x.id}" aria-label="ดูรูป">${imgTag(x.path, x.caption || 'รูปเครื่อง')}</button>`).join('')}${add}</div></div>`;
}
const canAddPhoto = () => !!S.me;   // ทุกคนเพิ่มรูปได้ · ลบ / เลือกรูปหลัก เฉพาะ Admin / Foreman Day
async function addMachinePhotos(no, files) {
  if (!files.length) return;
  toast('กำลังอัปโหลด ' + files.length + ' รูป…');
  try {
    const up = await uploadFiles('machines/' + no, 'photo', [...files].filter(f => /^image\//.test(f.type)));
    for (const u of up) { const { error } = await sb.from('machine_photos').insert({ machine_no: no, path: u.path }); if (error) throw error; }
    toast('เพิ่มรูปแล้ว'); reload();
  } catch (e) { fail(e); }
}
function photoViewer(list, idx, opts = {}) {
  const x = list[idx]; if (!x) return;
  const isM = !!x.id && !x.q;
  modal(`<div class="pv"><div class="pv-img">${imgTag(x.path, x.caption || 'รูป')}</div>
    <div class="pv-bar"><button class="iconbtn ghosty" data-pv="-1" aria-label="รูปก่อนหน้า" ${idx ? '' : 'disabled'}>‹</button><span class="sub">${idx + 1} / ${list.length}${isM ? ` · เพิ่มโดย ${esc(nm(x.uploaded_by))} · ${fd(x.created_at, false)}` : x.q ? ` · <a href="#" class="folio" data-pv-job="${esc(x.q.id)}">${esc(x.q.id)}</a> ${esc(x.q.symptom || '').slice(0, 40)}` : ''}</span><button class="iconbtn ghosty" data-pv="1" aria-label="รูปถัดไป" ${idx < list.length - 1 ? '' : 'disabled'}>›</button></div>
    ${isM ? `<div class="form" style="margin-top:8px"><div class="field full"><label for="pvCap">คำอธิบายรูป</label><input id="pvCap" class="inp" value="${esc(x.caption || '')}" placeholder="เช่น Nameplate, ตู้ควบคุม" ${canPhotoAdmin() ? '' : 'readonly'}></div></div>` : ''}
    <div class="btns" style="margin-top:10px">${isM && canPhotoAdmin() ? `<button class="btn ghost" data-pva="cap">บันทึกคำอธิบาย</button>${x.is_main ? '<span class="pill s-confirm">รูปหลัก</span>' : '<button class="btn ghost" data-pva="main">ตั้งเป็นรูปหลัก</button>'}<button class="btn ghost bad-t" data-pva="del">ลบรูป</button>` : ''}<button class="btn ghost" data-close>ปิด</button></div></div>`, 'wide');
  $$('#modal [data-pv]').forEach(b => b.onclick = () => photoViewer(list, idx + Number(b.dataset.pv), opts));
  $$('#modal [data-pv-job]').forEach(a => a.onclick = e => { e.preventDefault(); closeModal(); openDetail(a.dataset.pvJob); });
  $$('#modal [data-pva]').forEach(b => b.onclick = async () => {
    const a = b.dataset.pva; b.disabled = true;
    const r = a === 'del' ? await sb.from('machine_photos').delete().eq('id', x.id) : await sb.from('machine_photos').update(a === 'main' ? { is_main: true } : { caption: $('#pvCap').value.trim() || null }).eq('id', x.id);
    if (r.error) { b.disabled = false; return fail(r.error); }
    if (a === 'del') { try { await sb.storage.from('request-photos').remove([x.path]); } catch (e) { /* ไฟล์ค้างได้ ไม่กระทบการใช้งาน */ } }
    closeModal(); toast(a === 'del' ? 'ลบรูปแล้ว' : 'บันทึกแล้ว'); reload();
  });
}

/* ---------- ติดต่อ (Vendor + ผู้รับผิดชอบ) ---------- */
const telHref = p => 'tel:' + String(p).replace(/[^\d+]/g, '');
const teamsChat = e => 'https://teams.microsoft.com/l/chat/0/0?users=' + encodeURIComponent(e);
function contactCard(v, main) {
  const ph = v.phone ? String(v.phone).split(/[,/]/).map(s => s.trim()).filter(Boolean) : [];
  return `<div class="ct ${main ? 'main' : ''}"><div class="ct-h"><b>${esc(v.name)}</b>${main ? '<span class="pill s-confirm">Vendor หลัก</span>' : v.work_type ? `<span class="pill s-queue">${esc(v.work_type)}</span>` : ''}</div>
    ${v.contact_person ? `<div class="sub">${esc(v.contact_person)}</div>` : ''}
    <div class="ct-a">${ph.map(p => `<a class="btn ghost sm" href="${esc(telHref(p))}">📞 ${esc(p)}</a>`).join('')}${v.email ? `<a class="btn ghost sm" href="mailto:${esc(v.email)}">✉️ ${esc(v.email)}</a>` : ''}${v.other_contact ? `<span class="chip-s">${esc(v.other_contact)}</span>` : ''}${!ph.length && !v.email && !v.other_contact ? '<span class="sub">ยังไม่มีข้อมูลติดต่อ</span>' : ''}</div></div>`;
}
function machineContacts(m) {
  const linked = (D.vendors || []).filter(v => v.active !== false && (v.machines || []).includes(m.machine_no));
  const mainRow = m.supplier ? { ...(linked.find(v => v.name === m.supplier) || {}), name: m.supplier, contact_person: m.contact_person || linked.find(v => v.name === m.supplier)?.contact_person, phone: m.phone || linked.find(v => v.name === m.supplier)?.phone, email: m.email || linked.find(v => v.name === m.supplier)?.email, other_contact: m.other_contact || linked.find(v => v.name === m.supplier)?.other_contact } : null;
  const others = linked.filter(v => v.name !== m.supplier);
  const ppl = [[m.responsibility, 'Member ผู้รับผิดชอบ'], ...fdsFor(m.machine_no).map(e => [e, 'Foreman Day'])].filter(x => x[0]);
  return `<div class="box contacts"><div class="jflow-h"><h3>ติดต่อ</h3><div class="btns">${D.hasParts ? `<a href="#" class="folio sub-link" data-nav="vendors">รายชื่อ Vendor ทั้งหมด</a>` : ''}</div></div>
    <div class="ct-grid">${mainRow ? contactCard(mainRow, true) : ''}${others.map(v => contactCard(v)).join('')}${!mainRow && !others.length ? '<div class="sub">ยังไม่มี Vendor ของเครื่องนี้ · เพิ่มได้จากเมนู ⋯ ด้านบน</div>' : ''}</div>
    ${ppl.length ? `<div class="ct-ppl">${ppl.map(([e, r]) => `<div class="ct-p">${avatar(e, 's')}<div><b>${esc(nm(e))}</b><div class="sub">${r}</div></div><a class="btn ghost sm" href="${esc(teamsChat(e))}" target="_blank" rel="noopener">แชท Teams</a><a class="btn ghost sm" href="mailto:${esc(e)}">อีเมล</a></div>`).join('')}</div>` : ''}</div>`;
}

/* ---------- Vendor: 1 ราย ผูกได้หลายเครื่อง ---------- */
const canVendorEdit = () => isAdmin() || role() === 'foreman_day';
function vendorPicker(sel) {
  const ms = D.machines.filter(m => m.status !== 'Inactive');
  const locs = [...new Set(ms.map(m => m.location).filter(Boolean))], types = [...new Set(ms.map(m => m.machine_type).filter(Boolean))];
  return `<div class="field full"><span class="flabel">ใช้กับเครื่อง <b id="vpN">${sel.size}</b> เครื่อง</span>
    <div class="vp-quick"><span class="sub">เลือกทั้งกลุ่ม:</span>${locs.map(l => `<button type="button" class="chip" data-vpg="location" data-vpv="${esc(l)}">${esc(l)}</button>`).join('')}${types.map(t => `<button type="button" class="chip" data-vpg="machine_type" data-vpv="${esc(t)}">${esc(t)}</button>`).join('')}<button type="button" class="chip" data-vpclear>ล้าง</button></div>
    <label class="sr" for="vpQ">ค้นหาเครื่อง</label><input id="vpQ" class="inp" placeholder="ค้นหาเครื่อง / Location">
    <div class="vp-list">${ms.map(m => `<label class="vp-item" data-vpi="${esc([m.machine_no, m.machine_name, m.location, m.machine_type].join(' ').toLowerCase())}"><input type="checkbox" value="${esc(m.machine_no)}" ${sel.has(m.machine_no) ? 'checked' : ''}><span><b class="mono">${esc(m.machine_no)}</b> ${esc(m.machine_name)}<br><span class="sub">${esc(m.location || '')}${m.parent_machine ? ' · อุปกรณ์ของ ' + esc(m.parent_machine) : ''}</span></span></label>`).join('')}</div></div>`;
}
function bindPicker() {
  const boxes = () => [...$$('#modal .vp-item input')];
  const count = () => { $('#vpN').textContent = boxes().filter(b => b.checked).length; };
  boxes().forEach(b => b.onchange = count);
  $('#vpQ').oninput = () => { const k = $('#vpQ').value.trim().toLowerCase(); $$('#modal .vp-item').forEach(l => { l.hidden = !seek(l.dataset.vpi, k); }); };
  $$('#modal [data-vpg]').forEach(c => c.onclick = () => { const set = D.machines.filter(m => m[c.dataset.vpg] === c.dataset.vpv).map(m => m.machine_no); const on = !boxes().filter(b => set.includes(b.value)).every(b => b.checked); boxes().forEach(b => { if (set.includes(b.value)) b.checked = on; }); count(); });
  $('#modal [data-vpclear]').onclick = () => { boxes().forEach(b => b.checked = false); count(); };
}
function vendorForm(name, presetMachine) {
  const v = name ? (D.vendors.find(x => x.name === name) || { name }) : { machines: presetMachine ? [presetMachine] : [], active: true };
  const ro = name && !canVendorEdit();
  const f = (k, l, ph = '') => `<div class="field"><label for="vf-${k}">${l}</label><input id="vf-${k}" class="inp" value="${esc(v[k] ?? '')}" placeholder="${ph}" ${ro ? 'readonly' : ''}></div>`;
  modal(`<h2>${name ? 'Vendor: ' + esc(name) : 'เพิ่ม Vendor'}</h2>
    <form id="fVendor" class="form">${f('name', 'ชื่อ Vendor *')}<div class="field"><label for="vf-work_type">ประเภทงาน</label><input id="vf-work_type" class="inp" list="vfWT" value="${esc(v.work_type || '')}" ${ro ? 'readonly' : ''}><datalist id="vfWT"><option>ซ่อม</option><option>CAL</option><option>PM</option><option>อะไหล่</option><option>ผู้รับเหมา</option></datalist></div>
    ${f('contact_person', 'ชื่อผู้ติดต่อ')}${f('phone', 'เบอร์โทร', 'หลายเบอร์คั่นด้วย ,')}${f('email', 'อีเมล')}${f('other_contact', 'Line / ช่องทางอื่น')}
    <div class="field full"><label for="vf-note">หมายเหตุ</label><input id="vf-note" class="inp" value="${esc(v.note || '')}" ${ro ? 'readonly' : ''}></div>
    ${vendorPicker(new Set(v.machines || []))}
    ${isAdmin() ? '<div class="field full"><label><input type="checkbox" id="vfMain"> ตั้งเป็น <b>Vendor หลัก</b> ของเครื่องที่เลือก (อัปเดตช่อง Vendor / ผู้ติดต่อ / เบอร์ ในทะเบียนเครื่องให้ทุกเครื่องพร้อมกัน)</label></div>' : ''}
    ${name ? `<div class="field"><span class="flabel">สถานะ</span><label><input type="checkbox" id="vf-active" ${v.active !== false ? 'checked' : ''} ${ro ? 'disabled' : ''}> ใช้งาน</label></div>` : ''}
    <div class="full btns">${ro ? '<span class="sub">แก้ไขได้เฉพาะผู้ดูแลระบบ / Foreman Day</span>' : '<button class="btn" type="submit">บันทึก</button>'}<button class="btn ghost" type="button" data-close>ปิด</button></div></form>`, 'wide');
  bindPicker();
  if (ro) $$('#modal .vp-item input, #modal [data-vpg], #modal [data-vpclear]').forEach(x => x.disabled = true);
  $('#fVendor').onsubmit = async e => {
    e.preventDefault(); if (ro) return;
    const g = k => ($('#vf-' + k)?.value || '').trim();
    const row = { name: g('name'), work_type: g('work_type') || null, contact_person: g('contact_person') || null, phone: g('phone') || null, email: g('email') || null, other_contact: g('other_contact') || null, note: g('note') || null, machines: [...$$('#modal .vp-item input')].filter(b => b.checked).map(b => b.value) };
    if (!row.name) return toast('ใส่ชื่อ Vendor');
    if (name && $('#vf-active')) row.active = $('#vf-active').checked;
    if (!name && D.vendors.some(x => x.name.toLowerCase() === row.name.toLowerCase())) return toast('มี Vendor ชื่อนี้แล้ว · เปิดจากรายชื่อเพื่อแก้ไข');
    const r = name ? await sb.from('vendors').update(row).eq('name', name) : await sb.from('vendors').insert(row);
    if (r.error) return fail(r.error);
    if ($('#vfMain')?.checked && row.machines.length) {
      for (const no of row.machines) { const u = await sb.from('machines').update({ supplier: row.name, contact_person: row.contact_person, phone: row.phone, email: row.email, other_contact: row.other_contact, updated_at: new Date().toISOString() }).eq('machine_no', no); if (u.error) return fail(u.error); }
    }
    closeModal(); toast('บันทึก Vendor แล้ว' + (row.machines.length ? ` · ${row.machines.length} เครื่อง` : '')); reload();
  };
}
// เพิ่ม Vendor ให้เครื่อง: เลือกจากรายชื่อที่มี (Admin / FD) หรือสร้างใหม่
function vendorLink(no) {
  const avail = D.vendors.filter(v => v.active !== false && !(v.machines || []).includes(no));
  if (!canVendorEdit() || !avail.length) return vendorForm(null, no);
  modal(`<h2>เพิ่ม Vendor ให้ ${esc(no)}</h2><div class="form"><div class="field full"><label for="vlSel">เลือกจาก Vendor ที่มีอยู่</label><select id="vlSel" class="inp">${avail.map(v => `<option value="${esc(v.name)}">${esc(v.name)}${v.work_type ? ' · ' + esc(v.work_type) : ''} (${(v.machines || []).length} เครื่อง)</option>`).join('')}</select></div></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="vlGo">เพิ่มให้เครื่องนี้</button><button class="btn ghost" id="vlNew">สร้าง Vendor ใหม่</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#vlNew').onclick = () => vendorForm(null, no);
  $('#vlGo').onclick = async () => { const v = D.vendors.find(x => x.name === $('#vlSel').value); const { error } = await sb.from('vendors').update({ machines: [...new Set([...(v.machines || []), no])] }).eq('name', v.name); if (error) return fail(error); closeModal(); toast('เพิ่ม ' + v.name + ' ให้ ' + no + ' แล้ว'); reload(); };
}

/* ---------- Dashboard: ถัดไป · หน้าปัด · ตัวเลขนับขึ้น · ปฏิทินรายสัปดาห์ ---------- */
const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
const localDay = v => { const d = new Date(v); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// หน้าภาพรวม: วันนัด Vendor ที่จะถึงของทั้งแผนก
function visitsCard(inSet) {
  const l = D.requests.filter(q => OPEN(q.status) && q.vendor_date && q.vendor_date >= todayIso() && inSet(q)).sort((a, b) => a.vendor_date.localeCompare(b.vendor_date)).slice(0, 6);
  return l.length ? `<section class="box dash-sec"><h2>นัด Vendor ที่จะถึง</h2>${l.map(q => planRow({ date: q.vendor_date, days: daysLeft(q.vendor_date), title: `${q.machine_no || ''} ${q.vendor || ''}`.trim() || q.id, sub: `${String(q.symptom || '').slice(0, 60)} · ${nm(q.assignee)}`, open: q.id })).join('')}</section>` : '';
}
function dial(value, max, label, sub) {
  const size = 200, R = size / 2, r1 = R - 8, r0 = R - 24, ticks = 48;
  const lines = Array.from({ length: ticks }, (_, i) => { const a = (-240 + (i / (ticks - 1)) * 300) * Math.PI / 180; return `<line x1="${(R + Math.cos(a) * r0).toFixed(1)}" y1="${(R + Math.sin(a) * r0).toFixed(1)}" x2="${(R + Math.cos(a) * r1).toFixed(1)}" y2="${(R + Math.sin(a) * r1).toFixed(1)}"/>`; }).join('');
  const v = max ? Math.max(0, Math.min(max, value)) : 0;
  return `<div class="dial" data-dial="${v}" data-max="${max}" data-ticks="${ticks}">
    <svg viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label)} ${max ? Math.round(v / max * 100) : 0}%">${lines}</svg>
    <div class="dial-c"><b data-count="${max ? Math.round(v / max * 100) : 0}" data-suffix="%">${max ? Math.round(v / max * 100) : 0}%</b><span>${esc(label)}</span></div>
    ${sub ? `<p class="dial-s">${esc(sub)}</p>` : ''}</div>`;
}
const easeOut = t => 1 - Math.pow(1 - t, 3);
// เล่นภาพเคลื่อนไหวเฉพาะตอนเข้าหน้า (ไม่เล่นซ้ำตอนรีเฟรชข้อมูลอัตโนมัติ)
function playDash() {
  const go = S.lastView !== S.view; S.lastView = S.view;
  $$('.dial').forEach(d => {
    const lines = [...d.querySelectorAll('line')], target = Math.round(Number(d.dataset.dial) / (Number(d.dataset.max) || 1) * lines.length);
    const paint = k => lines.forEach((l, i) => l.classList.toggle('on', i < k));
    if (!go || reduceMotion()) return paint(target);
    paint(0); const t0 = performance.now(), dur = 1600;
    const step = now => { const t = Math.min(1, (now - t0) / dur); paint(Math.round(easeOut(t) * target)); if (t < 1 && document.body.contains(d)) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  $$('[data-count]').forEach(el => {
    const end = Number(el.dataset.count), suf = el.dataset.suffix || '';
    if (!go || reduceMotion() || !end) { el.textContent = end + suf; return; }
    const t0 = performance.now(), dur = 1100;
    const step = now => { const t = Math.min(1, (now - t0) / dur); el.textContent = Math.round(easeOut(t) * end) + suf; if (t < 1 && document.body.contains(el)) requestAnimationFrame(step); };
    el.textContent = '0' + suf; requestAnimationFrame(step);
  });
}
// ปฏิทินรายสัปดาห์ (จันทร์–อาทิตย์) · วันละคอลัมน์
function calWeek() {
  const base = S.calWeek ? new Date(S.calWeek + 'T00:00:00') : new Date(); base.setHours(0, 0, 0, 0);
  const mon = new Date(base); mon.setDate(base.getDate() - ((base.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); return d; });
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const months = [...new Set(days.map(d => d.getFullYear() * 12 + d.getMonth()))];
  const ev = months.flatMap(k => calEvents(Math.floor(k / 12), k % 12));
  const shift = n => { const d = new Date(mon); d.setDate(mon.getDate() + n * 7); return iso(d); };
  const t0 = todayIso(), last = days[6];
  const range = `${dmy(days[0])} – ${dmy(last)}`;
  return `<div class="h-row"><h1>แผน PM / CAL</h1>${calToggle()}${calMenu()}</div>${calFilterBar(planList(), false)}
    <div class="cal-nav"><button class="iconbtn ghosty" data-calweek="${shift(-1)}" aria-label="สัปดาห์ก่อน">‹</button><b>${range}</b><button class="iconbtn ghosty" data-calweek="${shift(1)}" aria-label="สัปดาห์ถัดไป">›</button><button class="btn ghost sm" data-calweek="">สัปดาห์นี้</button>
      <span class="cal-leg"><i class="ev-late"></i>เกินกำหนด <i class="ev-t3"></i>≤ 30 วัน <i class="ev-soon"></i>≤ 90 วัน <i class="ev-plan"></i>ตามแผน <i class="ev-done"></i>ทำแล้ว</span></div>
    <div class="wk">${days.map((d, i) => { const ds = iso(d), es = ev.filter(e => e.date === ds); return `<div class="wk-col ${ds === t0 ? 'today' : ''}">
      <div class="wk-h"><span>${['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'][i]}</span><b>${d.getDate()}</b></div>
      <div class="wk-b">${es.map(e => `<a href="#" class="wk-ev ${evCls(e)}" ${e.job ? `data-open="${esc(e.job.id)}"` : `data-scan="${esc(e.m.machine_no)}"`}><b>${e.kind} ${esc(e.m.machine_no)}</b><small>${esc(e.m.machine_name || '')}</small><small>${evText(e)}</small></a>`).join('') || '<span class="wk-none">—</span>'}</div></div>`; }).join('')}</div>`;
}

// ---------- ปฏิทิน PM / CAL ----------
const listToggle = () => `<div class="seg" role="group" aria-label="มุมมองใบงาน"><button class="${S.listView !== 'flow' ? 'on' : ''}" data-listview="list">รายการ</button><button class="${S.listView === 'flow' ? 'on' : ''}" data-listview="flow">Flow</button></div>`;
const calToggle = () => `<div class="seg" role="group" aria-label="มุมมอง"><button class="${S.calView !== 'month' ? 'on' : ''}" data-calview="list">รายการ</button><button class="${S.calView === 'week' ? 'on' : ''}" data-calview="week">สัปดาห์</button><button class="${S.calView === 'month' ? 'on' : ''}" data-calview="month">เดือน</button></div>`;
// รายการในเดือน: รอบที่ครบกำหนด (ต่อจากรอบถัดไปตาม Interval) + งาน PM/CAL ที่ปิดแล้วในเดือนนั้น
function calEvents(y, mo) {
  const from = `${y}-${String(mo + 1).padStart(2, '0')}-01`, to = addMonths(from, 1);
  const ev = [];
  for (const x of planList().filter(calMatch)) {
    let due = x.next, k = 0;
    while (due < to && k < 60) { if (due >= from) ev.push({ date: due, kind: x.kind, m: x.m, job: k === 0 ? x.job : null, days: daysLeft(due), future: k > 0 }); due = addMonths(due, x.iv); k++; }
  }
  D.requests.filter(q => q.job_type === 'pmcal' && q.status === 'closed' && q.end_at).forEach(q => {
    const d = new Date(q.end_at), ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (ds >= from && ds < to) ev.push({ date: ds, kind: q.pmcal_kind, m: M(q.machine_no), job: q, done: true });
  });
  return ev.sort((a, b) => a.date.localeCompare(b.date) || a.m.machine_no?.localeCompare(b.m.machine_no));
}
const evCls = e => e.done ? 'ev-done' : e.days < 0 ? 'ev-late' : e.days <= 30 ? 'ev-t3' : e.days <= 90 ? 'ev-soon' : 'ev-plan';
const evText = e => e.done ? 'ทำแล้ว' : e.days < 0 ? `เกิน ${-e.days} วัน` : e.days === 0 ? 'วันนี้' : `อีก ${e.days} วัน`;
function calMonth() {
  const now = new Date(), cur = S.calMonth || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [y, m] = cur.split('-').map(Number), mo = m - 1;
  const ev = calEvents(y, mo), first = new Date(y, mo, 1).getDay(), ndays = new Date(y, mo + 1, 0).getDate();
  const todayS = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const shift = n => { const d = new Date(y, mo + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const cells = [];
  for (let i = 0; i < first; i++) cells.push('<div class="cday out"></div>');
  for (let d = 1; d <= ndays; d++) {
    const ds = `${cur}-${String(d).padStart(2, '0')}`, es = ev.filter(e => e.date === ds);
    cells.push(`<button class="cday ${ds === todayS ? 'today' : ''} ${S.calDay === ds ? 'sel' : ''} ${es.length ? 'has' : ''}" data-calday="${ds}" aria-label="${d} ${TH[mo]} ${es.length} รายการ"><span class="dn">${d}</span>
      <span class="evs">${es.slice(0, 3).map(e => `<i class="ev ${evCls(e)}">${e.kind} ${esc(e.m.machine_no)}</i>`).join('')}${es.length > 3 ? `<i class="ev more">+${es.length - 3}</i>` : ''}</span>
      <span class="dots">${es.slice(0, 4).map(e => `<i class="${evCls(e)}"></i>`).join('')}</span></button>`);
  }
  const pick = S.calDay && S.calDay.startsWith(cur) ? ev.filter(e => e.date === S.calDay) : ev;
  const head = S.calDay && S.calDay.startsWith(cur) ? `วันที่ ${dmy(S.calDay)}` : `ทั้งเดือน ${TH[mo]} ${y}`;
  return `<div class="h-row"><h1>แผน PM / CAL</h1>${calToggle()}${calMenu()}</div>${calFilterBar(planList(), false)}
    <div class="cal-nav"><button class="iconbtn ghosty" data-calmonth="${shift(-1)}" aria-label="เดือนก่อน">‹</button><b>${TH[mo]} ${y}</b><button class="iconbtn ghosty" data-calmonth="${shift(1)}" aria-label="เดือนถัดไป">›</button><button class="btn ghost sm" data-calmonth="">เดือนนี้</button>
      <span class="cal-leg"><i class="ev-late"></i>เกินกำหนด <i class="ev-t3"></i>≤ 30 วัน <i class="ev-soon"></i>≤ 90 วัน <i class="ev-plan"></i>ตามแผน <i class="ev-done"></i>ทำแล้ว</span></div>
    <div class="cal" role="grid">${['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map(d => `<div class="cdh">${d}</div>`).join('')}${cells.join('')}</div>
    <h3 class="sec">${head} (${pick.length})</h3>
    ${pick.length ? `<div class="cal-list">${pick.map(e => `<a href="#" class="cal-item ${evCls(e)}" ${e.job ? `data-open="${esc(e.job.id)}"` : `data-scan="${esc(e.m.machine_no)}"`}><span class="cd">${Number(e.date.slice(8))} ${TH[Number(e.date.slice(5, 7)) - 1]}</span><span class="ck">${e.kind}</span><span class="cm"><b class="mono">${esc(e.m.machine_no)}</b> ${esc(e.m.machine_name || '')}<br><span class="sub">${esc(nm(e.m.responsibility))}${e.job ? ' · ' + esc(e.job.id) : e.future ? ' · รอบถัดไป' : ''}</span></span><span class="cs">${evText(e)}</span></a>`).join('')}</div>` : '<div class="empty">ไม่มี PM / CAL ในช่วงนี้</div>'}`;
}

// รายละเอียดอะไหล่: ข้อมูล + ปุ่มทั้งหมด + ประวัติเข้าออก
async function partDetail(pn) {
  const x = PT(pn); if (!x.part_no) return;
  const { data, error } = await sb.from('part_tx').select('*').eq('part_no', pn).order('at', { ascending: false });
  if (error) return fail(error);
  const K = { opening: 'ยอดยกมา', receive: 'รับเข้า', issue: 'เบิกใช้', adjust: 'ปรับยอด' };
  const lo = x.min_qty != null && Number(x.stock) <= Number(x.min_qty);
  const kv = (k, v) => `<div><span>${k}</span>${v}</div>`;
  modal(`<div class="pd-head"><div><h2 style="margin:0">${esc(x.name)}</h2><span class="sub mono">${esc(pn)}${x.spec ? ' · ' + esc(x.spec) : ''}</span></div>
      <div class="pd-stock ${lo ? 'low' : ''}"><b>${qty(x.stock)}</b><span>${esc(x.unit)} คงเหลือ${lo ? ' · ต่ำกว่า Min' : ''}</span></div></div>
    <div class="mcard" style="margin:12px 0">${kv('Min / Max', `${x.min_qty ?? '-'} / ${x.max_qty ?? '-'}`)}${kv('ที่เก็บ', esc(x.location || '-'))}${kv('ราคา/หน่วย', x.unit_price != null ? num2(x.unit_price) + ' บาท' : '-')}${kv('Lead time', x.lead_days ? x.lead_days + ' วัน' : '-')}${kv('Vendor', esc(x.vendor || '-'))}${kv('ใช้กับเครื่อง', (x.machines || []).map(no => `<a href="#" class="folio" data-pd-scan="${esc(no)}">${esc(no)}</a>`).join(', ') || '-')}</div>
    <div class="btns pd-acts">${canCreate() && Number(x.stock) > 0 ? '<button class="btn" data-pd="issue">เบิก</button>' : ''}${canCreate() ? '<button class="btn ghost" data-pd="buy">ขอซื้อ</button>' : ''}${canParts() ? '<button class="btn ghost" data-pd="adj">ปรับยอด (นับสต็อก)</button><button class="btn ghost" data-pd="edit">แก้ไขข้อมูล</button>' : ''}<button class="btn ghost" data-close>ปิด</button></div>
    <h3 class="sec" style="margin-top:16px">ความเคลื่อนไหว (${(data || []).length})</h3>
    ${(data || []).length ? `<div class="tbl-wrap"><table><thead><tr><th>วันที่</th><th>ประเภท</th><th class="num">จำนวน</th><th>ใบงาน / เครื่อง</th><th>โดย / หมายเหตุ</th></tr></thead><tbody>${data.map(t => `<tr><td class="num">${fd(t.at)}</td><td>${K[t.kind] || t.kind}</td><td class="num ${t.qty < 0 ? 'u-Critical' : ''}">${t.qty > 0 ? '+' : ''}${qty(t.qty)}</td><td>${t.request_id ? `<a href="#" class="folio" data-open-close="${esc(t.request_id)}">${esc(t.request_id)}</a>` : ''}${t.machine_no ? `${t.request_id ? '<br>' : ''}<span class="mono sub">${esc(t.machine_no)}</span>` : ''}${t.request_id || t.machine_no ? '' : '-'}</td><td>${esc(nm(t.actor))}${t.note ? '<br><span class="sub">' + esc(t.note) + '</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีความเคลื่อนไหว</div>'}`, 'wide');
  $$('#modal [data-open-close]').forEach(a => a.onclick = e => { e.preventDefault(); closeModal(); openDetail(a.dataset.openClose); });
  $$('#modal [data-pd-scan]').forEach(a => a.onclick = e => { e.preventDefault(); closeModal(); openScan(a.dataset.pdScan); });
  const go = f => () => { closeModal(); f(); };
  $$('#modal [data-pd]').forEach(b => b.onclick = go({ issue: () => issueForm(pn), buy: () => buyPart(pn), adj: () => adjustForm(pn), edit: () => partForm(pn) }[b.dataset.pd]));
}
const buyPart = pn => { const x = PT(pn); purchaseForm([{ part_no: x.part_no, name: x.name, unit: x.unit, qty: Math.max(1, Number(x.max_qty ?? x.min_qty ?? 1) - Number(x.stock)) }]); };

// เบิกอะไหล่ใช้ทั่วไป / ใช้กับเครื่อง (ไม่มีใบงาน) · ต้องใส่เหตุผล
function issueForm(pn, mno) {
  const ms = D.machines.filter(m => m.status !== 'Inactive');
  modal(`<h2>เบิกอะไหล่</h2><p class="sub" style="margin-top:0">สำหรับเบิกใช้โดยไม่มีใบงานซ่อม เช่น วัสดุสิ้นเปลืองของเครื่องทดสอบ · ถ้าเบิกเพื่อซ่อม ให้เบิกตอนปิดใบงาน</p>
    <div class="form"><div class="field"><label for="isMachine">ใช้กับเครื่อง</label><select id="isMachine" class="inp"><option value="">— ไม่ระบุ (ใช้ทั่วไป) —</option>${ms.map(m => `<option value="${esc(m.machine_no)}" ${m.machine_no === (mno || (PT(pn).machines || [])[0]) ? 'selected' : ''}>${esc(m.machine_no)} · ${esc(m.machine_name)}</option>`).join('')}</select></div>
    <div class="field"><label for="isNote">เหตุผล / ใช้ทำอะไร *</label><input id="isNote" class="inp" placeholder="เช่น ใช้ทดสอบ Lot 2611-A"></div></div>
    <div id="isRows" style="margin-top:10px"></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="isGo">บันทึกการเบิก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  const draw = () => { const cur = [0, 1, 2].map(i => [$('#isPt' + i)?.value, $('#isPq' + i)?.value]); $('#isRows').innerHTML = issueRows('is', $('#isMachine').value, '★ = อะไหล่ของเครื่องที่เลือก'); cur.forEach(([a, b], i) => { if (a && $('#isPt' + i)) { $('#isPt' + i).value = a; $('#isPq' + i).value = b; } }); };
  draw(); if (pn && $('#isPt0')) { $('#isPt0').value = pn; $('#isPq0').value = 1; }
  $('#isMachine').onchange = draw;
  $('#isGo').onclick = async () => {
    const issues = readIssues('is'); if (!issues) return; if (!issues.length) return toast('เลือกอะไหล่ที่จะเบิก');
    const note = $('#isNote').value.trim(); if (!note) return toast('ใส่เหตุผลการเบิก');
    $('#isGo').disabled = true;
    for (const it of issues) {
      const { error } = await sb.from('part_tx').insert({ part_no: it.part_no, qty: -it.qty, kind: 'issue', machine_no: $('#isMachine').value || null, note });
      if (error) { $('#isGo').disabled = false; return fail(error); }
    }
    closeModal(); toast('เบิก ' + issueText(issues) + ' แล้ว'); reload();
  };
}
async function machineUsage(mno) {
  const { data, error } = await sb.from('part_tx').select('*').eq('machine_no', mno).eq('kind', 'issue').order('at', { ascending: false });
  if (error) return fail(error);
  const tot = {}; (data || []).forEach(t => { tot[t.part_no] = (tot[t.part_no] || 0) - Number(t.qty); });
  const cost = (data || []).reduce((a, t) => a - Number(t.qty) * Number(t.unit_price || 0), 0);
  modal(`<h2>ประวัติเบิกใช้ ${esc(mno)}</h2><p class="sub" style="margin-top:0">${esc(M(mno).machine_name || '')} · ${(data || []).length} ครั้ง · มูลค่ารวม ${num2(cost)} บาท</p>
    ${Object.keys(tot).length ? `<p>${Object.entries(tot).map(([k, v]) => `<b class="mono">${esc(k)}</b> ${esc(PT(k).name || '')} × ${qty(v)}`).join(' · ')}</p>` : ''}
    ${(data || []).length ? `<div class="tbl-wrap"><table><thead><tr><th>วันที่</th><th>อะไหล่</th><th class="num">จำนวน</th><th>ใบงาน</th><th>โดย / เหตุผล</th></tr></thead><tbody>${data.map(t => `<tr><td class="num">${fd(t.at)}</td><td><b class="mono">${esc(t.part_no)}</b> ${esc(PT(t.part_no).name || '')}</td><td class="num">${qty(-t.qty)} ${esc(PT(t.part_no).unit || '')}</td><td>${t.request_id ? `<a href="#" class="folio" data-open-close="${esc(t.request_id)}">${esc(t.request_id)}</a>` : '-'}</td><td>${esc(nm(t.actor))}${t.note ? '<br><span class="sub">' + esc(t.note) + '</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีการเบิกใช้กับเครื่องนี้</div>'}
    <div class="btns" style="margin-top:12px"><button class="btn ghost" data-close>ปิด</button></div>`);
  $$('#modal [data-open-close]').forEach(a => a.onclick = e => { e.preventDefault(); closeModal(); openDetail(a.dataset.openClose); });
}

// ช่องทางซ่อมไม่เลือกไว้ล่วงหน้า: ปุ่มอนุมัติบอกปลายทาง และยังส่งไม่ได้จนกว่าจะเลือก
function needPick(name) {
  if (document.querySelector(`input[name=${name}]:checked`)) return true;
  const box = document.querySelector(`input[name=${name}]`)?.closest('.choice');
  box?.classList.add('need'); box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  toast(name === 'ntUnit' ? 'เลือกก่อนว่าส่ง RMT หรือ FM' : 'เลือกช่องทางซ่อมก่อน: RMT, FM หรือ Special'); return false;
}
function bindPick(name, btn, text) {
  $$(`input[name=${name}]`).forEach(i => i.addEventListener('change', () => {
    i.closest('.choice').classList.remove('need'); const b = $(`#actArea [data-act=${btn}]`); if (b) b.textContent = text(i.value); buildActbar();
  }));
}
async function act(a) {
  const q = D.requests.find(x => x.id === S.sel); if (!q) return;
  const me = S.me.email, now = new Date().toISOString(), v = id => ($('#' + id)?.value || '').trim();
  let patch = null, log = '', msg = '';
  try {
    switch (a) {
      case 'fd_approve': {
        if (q.job_type !== 'purchase' && !needPick('apType')) return;
        const t = q.job_type === 'purchase' ? 'purchase' : document.querySelector('input[name=apType]:checked').value;
        if (t === 'purchase') { patch = { status: 'quotation', job_type: 'purchase', assignee: v('apAssignee') || me }; log = 'Foreman Day อนุมัติคำขอซื้อ · ผู้รับผิดชอบ ' + nm(patch.assignee); }
        else if (t === 'special') { patch = { status: 'quotation', job_type: 'special', assignee: v('apAssignee') || me }; log = 'Foreman Day อนุมัติ · Special · ผู้รับผิดชอบ ' + nm(patch.assignee); }
        else { patch = { status: 'wait_admin', job_type: 'normal', repair_unit: t }; log = `Foreman Day อนุมัติ · Normal ส่งซ่อม ${t} (${t === 'FM' ? 'K2' : 'SAP'})`; }
        Object.assign(patch, { return_note: null });
        if (v('apUrg') && v('apUrg') !== q.urgency) { patch.urgency = v('apUrg'); log += ` · เปลี่ยนความเร่งด่วน ${q.urgency} → ${patch.urgency}`; }
        if (v('apNote')) log += ' · ' + v('apNote'); msg = 'อนุมัติแล้ว'; break;
      }
      case 'night_approve': {
        if (!needPick('ntUnit')) return;
        const t = document.querySelector('input[name=ntUnit]:checked').value;
        patch = { status: 'ext_repair', job_type: 'normal', repair_unit: t, return_note: null };
        log = `${ROLES[role()] || ''} อนุมัติซ่อมด่วนนอกเวลา · ส่ง ${t} · รอ Admin ใส่เลขที่ ${t === 'FM' ? 'K2' : 'SAP'} ภายหลัง` + (v('ntNote') ? ' · ' + v('ntNote') : ''); msg = 'อนุมัติซ่อมด่วนแล้ว'; break;
      }
      case 'admin_ref':
        if (!v('slRef')) return toast('กรอกเลขที่ใบแจ้งงาน');
        patch = { external_ref: v('slRef') }; log = `Admin ใส่เลขที่ ${q.repair_unit === 'FM' ? 'K2' : 'SAP'} ภายหลัง: ${v('slRef')}`; msg = 'บันทึกเลขที่แล้ว'; break;
      case 'fd_reject':
        if (!v('apNote')) return toast('กรอกหมายเหตุเหตุผลที่ไม่อนุมัติ');
        patch = { status: 'returned', return_note: v('apNote') }; log = 'Foreman Day ไม่อนุมัติ ส่งกลับ · ' + v('apNote'); msg = 'ส่งกลับแล้ว'; break;
      case 'returned_go':
        if (document.querySelector('input[name=rtMode]:checked').value === 'self') {
          patch = readClose('rt'); if (!patch) return;
          patch.job_type = 'self_fix'; patch.attachments = [...(q.attachments || []), ...await uploadFiles(q.id, 'close', filesOf('rtFiles'))];
          log = 'แก้ไขเองได้ · ปิดงาน · ' + patch.fix_detail; msg = 'ปิดงานแล้ว';
        } else {
          patch = { status: 'pending_fd', symptom: v('rtSym') || q.symptom, first_fix: v('rtFirst') || null }; log = 'ส่งให้ Foreman Day อนุมัติอีกครั้ง'; msg = 'ส่งอนุมัติแล้ว';
        }
        break;
      case 'admin_report':
        if (!v('exRef')) return toast('กรอกเลขที่ใบแจ้งงาน');
        patch = { status: 'ext_repair', external_ref: v('exRef'), attachments: [...(q.attachments || []), ...await uploadFiles(q.id, 'external', filesOf('exFiles'))] };
        log = `Admin แจ้งซ่อม ${q.repair_unit} ผ่าน ${q.repair_unit === 'FM' ? 'K2' : 'SAP'} เลขที่ ${v('exRef')}`; msg = 'บันทึกการแจ้งซ่อมแล้ว'; break;
      case 'admin_back':
        if (!v('sbNote')) return toast('กรอกเหตุผลที่ส่งกลับ');
        patch = { status: 'pending_fd', job_type: null, repair_unit: null, return_note: 'Admin ส่งกลับ: ' + v('sbNote') }; log = 'Admin ส่งกลับให้ Foreman Day เลือกใหม่ · ' + v('sbNote'); msg = 'ส่งกลับแล้ว'; break;
      case 'reroute': {
        const to = document.querySelector('input[name=rrTo]:checked').value, why = v('rrNote'), was = q.repair_unit + (q.external_ref ? ' ' + q.external_ref : '');
        if (!why) return toast('กรอกเหตุผลที่เปลี่ยน');
        patch = to === 'special' ? { status: 'quotation', job_type: 'special', assignee: v('rrWho') || me, return_note: `เดิมส่ง ${was}: ${why}` } : { status: 'wait_admin', repair_unit: to, ...(q.status === 'ext_repair' ? { external_ref: null } : {}) };
        log = `เปลี่ยนช่องทางซ่อม ${was} → ${to === 'special' ? 'Special · ผู้รับผิดชอบ ' + nm(patch.assignee) : 'Normal ' + to} · ${why}`; msg = 'เปลี่ยนช่องทางซ่อมแล้ว'; break;
      }
      case 'vendor_cancel':
        if (!v('vcNote')) return toast('กรอกเหตุผล');
        patch = { status: 'quotation', return_note: `${q.vendor || 'Vendor'} ทำไม่ได้${q.po_no ? ' (PO ' + q.po_no + ')' : ''}: ${v('vcNote')}` }; log = `กลับไปขอราคาใหม่ · ${patch.return_note}`; msg = 'กลับไปขั้นใบเสนอราคาแล้ว'; break;
      case 'buy_resend': {
        const items = readItems(); if (!items) return; const why = v('prWhy'); if (!why) return toast('ใส่เหตุผลที่ขอซื้อ');
        patch = { status: 'pending_fd', items, symptom: buyText(items, why) }; log = 'ส่งให้ Foreman Day อนุมัติอีกครั้ง · ' + items.map(x => `${x.name} × ${qty(x.qty)}`).join(', '); msg = 'ส่งอนุมัติแล้ว'; break;
      }
      case 'close_inhouse':
        patch = readClose('ph'); if (!patch) return;
        patch.in_house = true; patch.attachments = [...(q.attachments || []), ...await uploadFiles(q.id, 'close', filesOf('phFiles'))];
        log = 'ทำ PM เองในแผนก · ปิดงาน · ' + patch.fix_detail + ' · อัปเดต PM ล่าสุดของเครื่องอัตโนมัติ'; msg = 'ปิดงาน PM แล้ว'; break;
      case 'close_ext': case 'close_special': {
        const pre = a === 'close_ext' ? 'ex' : 'pv';
        patch = readClose(pre); if (!patch) return;
        const isCal = a === 'close_special' && q.job_type === 'pmcal' && q.pmcal_kind === 'CAL';
        if (isCal && !filesOf('pvCert').length && !(q.attachments || []).some(x => x.kind === 'cert')) return toast('งาน CAL ต้องแนบใบ Certificate ก่อนปิดงาน');
        const calR = isCal && D.hasCal ? readCal() : null; if (isCal && D.hasCal && !calR) return;
        if (calR) patch.cal_result = calR;
        patch.attachments = [...(q.attachments || []), ...await uploadFiles(q.id, 'close', filesOf(pre + 'Files')), ...(isCal ? await uploadFiles(q.id, 'cert', filesOf('pvCert')) : [])];
        log = 'สรุปผลและปิดงาน · ' + patch.fix_detail; msg = 'ปิดงานแล้ว';
        if (calR) { log += ` · ผลสอบเทียบ: ${CALV[calR.verdict][0]}`; if (calR.verdict === 'fail') msg = `ปิดงานแล้ว · เครื่อง ${q.machine_no} ขึ้นสถานะห้ามใช้`; }
        if (q.job_type === 'pmcal') log += ` · อัปเดต ${q.pmcal_kind} ล่าสุดของเครื่องอัตโนมัติ`;
        break;
      }
      case 'recv_close': return receiveAndClose(q);
      case 'hold_on': patch = { hold_reason: v('hdReason'), hold_note: v('hdNote') || null }; log = 'พักงาน · ' + v('hdReason') + (v('hdNote') ? ' · ' + v('hdNote') : ''); msg = 'พักงานแล้ว'; break;
      case 'hold_off': patch = { hold_reason: null, hold_note: null }; log = 'ดำเนินการต่อ (เลิกพักงาน: ' + (q.hold_reason || '') + ')'; msg = 'ดำเนินการต่อแล้ว'; break;
      case 'pm_action': patch = { action_at: now }; log = 'Member เริ่มดำเนินการ (ขอใบเสนอราคา)'; msg = 'บันทึกแล้ว หยุดส่งอีเมลเตือน'; break;
      case 'memo_draft': case 'memo_submit': {
        const qs = readQuotes(q); if (!qs) return;
        const md = readMemo(), memoNo = v('mfMemoNo'), apps = [v('mfApp0'), v('mfApp1'), v('mfApp2')].filter(Boolean);
        const files = {}; qs.forEach(x => { const f = filesOf('qF' + x.i); if (f.length) files[x.i] = f[0]; });
        if (a === 'memo_submit') {
          const ch = qs.find(x => x.chosen);
          if (!qs.length) return toast('กรอกใบเสนอราคาอย่างน้อย 1 ใบ');
          if (!ch) return toast('เลือกใบเสนอราคาที่จะใช้ (ปุ่มวงกลมหน้าแถว)');
          if (!ch.file && !files[ch.i]) return toast('แนบไฟล์ใบเสนอราคาของ Vendor ที่เลือก');
          if (!md.item) return toast('กรอกรายการที่จัดหา');
          if (!md.reasons.length) return toast('เลือกเหตุผลการจัดหาโดยตรงอย่างน้อย 1 ข้อ');
          if ((md.reasons.includes(0) || md.reasons.includes(3)) && !md.reasonOther) return toast('ระบุเหตุผลเพิ่มเติม (เร่งด่วนเนื่องจาก… / เหตุผลอื่น)');
          if (!md.method) return toast('เลือกวิธีการจัดหา');
          if (md.method === 'compare' && qs.length < 2) return toast('วิธีเปรียบเทียบราคาต้องมีใบเสนอราคาอย่างน้อย 2 ราย');
          if (md.method === 'special' && !md.special.length) return toast('เลือกเหตุผลของวิธีพิเศษ');
          if (!memoNo) return toast('กรอกเลขที่ MEMO');
          if (!apps.length) return toast('เลือกผู้อนุมัติ App 1');
          if (new Set(apps).size !== apps.length) return toast('ผู้อนุมัติซ้ำกัน');
          const lvs = apps.map(e => D.profiles.find(p => p.email === e)?.memo_level);
          if (lvs.every(Boolean) && Math.max(...lvs) < authNeed(ch.amount)) return toast(`วงเงิน ${num2(ch.amount)} บาท ต้องมีผู้อนุมัติระดับ ${authLevel(ch.amount)}`);
        }
        $$('[data-act]').forEach(b => b.disabled = true);
        const added = [];
        try {
          for (const x of qs) if (files[x.i]) { const up = await uploadFiles(q.id, 'quotation', [files[x.i]]); added.push(...up); x.file = up[0].path; }
          added.push(...await uploadFiles(q.id, 'memo', filesOf('mfMemo')));
        } catch (e) { $$('[data-act]').forEach(b => b.disabled = false); return fail(e); }
        const quotes = qs.map(({ i, ...x }) => x);
        patch = { quotes, select_reason: v('qS') || null, quote_reason: v('qR') || null, memo_doc: md, memo_no: memoNo || null, attachments: [...(q.attachments || []), ...added] };
        if (a === 'memo_draft') { log = `บันทึกร่างใบเสนอราคา ${quotes.length} ใบ / MEMO`; msg = 'บันทึกร่างแล้ว'; break; }
        Object.assign(patch, { status: 'memo_approval', memo_approvers: apps, memo_step: 0, memo_round: (q.memo_round || 0) + 1, action_at: q.action_at || now, return_note: null });
        const ch = quotes.find(x => x.chosen);
        log = `ส่ง MEMO ${memoNo} ให้อนุมัติ · ${ch.vendor} ${num2(ch.amount)} บาท (เทียบ ${quotes.length} ราย): ${apps.map((e, i) => 'App' + (i + 1) + ' ' + nm(e)).join(' → ')}`; msg = 'ส่ง MEMO แล้ว'; break;
      }
      case 'memo_approve': {
        const last = q.memo_step + 1 >= q.memo_approvers.length;
        patch = last ? { status: 'po_vendor', memo_step: q.memo_approvers.length } : { memo_step: q.memo_step + 1 };
        log = `App ${q.memo_step + 1} อนุมัติ MEMO` + (v('maNote') ? ' · ' + v('maNote') : '') + (last ? ' · ครบทุกคน ส่งต่อ Admin ออก PO' : ' · ส่งต่อ App ' + (q.memo_step + 2));
        msg = 'อนุมัติแล้ว'; break;
      }
      case 'memo_reject':
        if (!v('maNote')) return toast('กรอกความเห็นเหตุผลที่ไม่อนุมัติ');
        patch = { status: 'memo_rejected', memo_step: 0, return_note: `App ${q.memo_step + 1} (${nm(me)}): ${v('maNote')}` };
        log = `App ${q.memo_step + 1} ไม่อนุมัติ MEMO · ${v('maNote')}`; msg = 'ส่งกลับแก้ไขแล้ว'; break;
      case 'po_save':
        if (!v('poNo')) return toast('กรอกเลขที่ PO');
        patch = { po_no: v('poNo'), attachments: [...(q.attachments || []), ...await uploadFiles(q.id, 'po', filesOf('poFiles'))] };
        log = 'Admin ออก PO เลขที่ ' + v('poNo'); msg = 'บันทึก PO แล้ว'; break;
      case 'vendor_date':
        if (!v('vdDate')) return toast('เลือกวันนัด');
        patch = { vendor_date: v('vdDate') }; log = 'นัด Vendor เข้าดำเนินการวันที่ ' + fd(v('vdDate')); msg = 'บันทึกวันนัดแล้ว'; break;
      default: return;
    }
  } catch (e) { return fail(e); }
  $$('[data-act]').forEach(b => b.disabled = true);
  if (patch.parts_issue) log += ' · เบิกอะไหล่ ' + issueText(patch.parts_issue);
  const { error } = await sb.from('requests').update(patch).eq('id', q.id);
  if (error) { $$('[data-act]').forEach(b => b.disabled = false); return fail(error); }
  await addLog(q.id, log);
  toast(msg);
  S.tab.act = null;   // ขั้นใหม่เริ่มที่แท็บแรก
  await loadAll(); openDetail(q.id, false);
}

async function openDetail(id, scroll = true) {
  if (S.sel !== id) S.tab.act = null;
  S.sel = id; S.view = 'detail';
  const q = D.requests.find(x => x.id === id);
  if (!q) { render(); return; }
  if (scroll) { S.logs = []; S.att = []; render(); window.scrollTo(0, 0); }
  const files = [...(q.photos || []).map(p => ({ kind: 'photo', name: p.split('/').pop(), path: p })), ...(q.attachments || [])];
  const [{ data: logs }, signed] = await Promise.all([
    sb.from('request_logs').select('*').eq('request_id', id).order('at'),
    files.length ? sb.storage.from('request-photos').createSignedUrls(files.map(f => f.path), 3600) : Promise.resolve({ data: [] })
  ]);
  if (S.sel !== id || S.view !== 'detail') return;
  S.logs = logs || []; S.att = files.map((f, i) => ({ ...f, url: signed.data?.[i]?.signedUrl })).filter(f => f.url);
  render();
}

/* ---------- QR ---------- */
async function afterLogin() {
  try { await sb.rpc('ensure_pmcal_jobs'); } catch (e) { /* ignore */ }
  try { await loadAll(); } catch (e) { return fail(e); }
  const no = PENDING_M, jid = PENDING_J; PENDING_M = PENDING_J = null; S.view = role() === 'manager' && !isAdmin() ? 'dash' : 'home';   // Manager เข้ามาเห็นภาพรวมก่อน
  try { sessionStorage.removeItem(SCAN_KEY); sessionStorage.removeItem(JOB_KEY); } catch (e) {}
  if (jid) {
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    if (D.requests.some(q => q.id === jid)) { subscribe(); return openDetail(jid); }
    toast('ไม่พบใบงาน ' + jid);
  }
  if (no) {
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    if (resolveNo(no)) { S.scanNo = resolveNo(no); S.view = 'scan'; } else toast('ไม่พบเครื่อง ' + no + ' ในระบบ');
  }
  render(); subscribe();
}
function openScan(no) { S.scanNo = no; S.view = 'scan'; render(); window.scrollTo(0, 0); }
const scanUrl = no => location.origin + location.pathname + '?m=' + encodeURIComponent(no);
function qrSvg(text) { const qr = qrcode(0, 'M'); qr.addData(text); qr.make(); return qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true }); }
// ขนาดหน้ากระดาษตอนพิมพ์สติกเกอร์: ม้วน 7 × 4 ซม. หรือ A4 · จำที่เลือกไว้ในเครื่อง
const rollPaper = () => { try { return localStorage.getItem('capd-tag-paper') || 'roll'; } catch (e) { return 'roll'; } };
function setPaper(paper) {
  let st = document.getElementById('tgPage'); if (!st) { st = document.createElement('style'); st.id = 'tgPage'; document.head.appendChild(st); }
  st.textContent = !paper ? '' : paper === 'roll' ? '@media print{@page{size:70mm 40mm;margin:0}}' : '@media print{@page{size:A4;margin:8mm}}';
}
const ROLL_HINT = 'เลือกเครื่องพิมพ์สติกเกอร์ · ขนาดกระดาษ 70 × 40 มม. · ระยะขอบ “ไม่มี” · สเกล 100% · 1 ดวงต่อ 1 หน้า';
const paperSeg = () => '<div class="seg" role="group" aria-label="กระดาษ"><button data-paper="roll">สติกเกอร์ม้วน 7 × 4 ซม.</button><button data-paper="a4">กระดาษ A4 (ตัดเอง)</button></div>';
async function printQR(list) {
  if (typeof qrcode !== 'function') return toast('โหลดตัวสร้าง QR ไม่สำเร็จ ลองรีเฟรชหน้า');
  if (!list.length) return toast('ยังไม่มีเครื่องจักร');
  // รหัสตรวจก่อนใช้งาน: ผู้ช่วยที่ไม่มีบัญชีสแกนแล้วตรวจได้เลย (ถ้ายังไม่ได้รัน install.sql รุ่นใหม่ จะพิมพ์ QR แบบเดิม)
  const keys = {}; try { const { data, error } = await sb.from('machine_check_keys').select('machine_no, key'); if (!error) (data || []).forEach(k => keys[k.machine_no] = k.key); } catch (e) {}
  const qUrl = m => scanUrl(m.machine_no) + (keys[m.machine_no] ? '&c=' + keys[m.machine_no] : '');
  modal(`<div class="noprint" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px"><h2 style="margin:0;flex:1">สติกเกอร์ QR (${list.length})</h2>${list.length === 1 && keys[list[0].machine_no] ? '<button class="btn ghost" id="qrReset">ออก QR ใหม่</button>' : ''}<button class="btn" id="qrPrint">พิมพ์</button><button class="btn ghost" data-close>ปิด</button></div>
    ${list.length === 1 && keys[list[0].machine_no] ? '<p class="sub noprint" style="margin-top:0">กด “ออก QR ใหม่” เมื่อ QR หลุดออกไปนอกพื้นที่หรือสติกเกอร์ชำรุด · QR เดิมที่ติดอยู่จะใช้ไม่ได้ทันที ต้องพิมพ์ใบใหม่ติดแทน</p>' : ''}
    <p class="sub noprint" style="margin-top:0">พิมพ์ลงสติกเกอร์ แล้วติดที่เครื่องจักร สแกนด้วยกล้องมือถือเพื่อแจ้งซ่อมหรือดูใบงานค้าง${Object.keys(keys).length ? ' · ผู้ช่วยที่ไม่มีบัญชีสแกนแล้วตรวจก่อนใช้งานได้เลย (ใส่ชื่อตัวเอง) · ถ้าเคยพิมพ์ QR แบบเดิมไว้ ต้องพิมพ์ใหม่' : ''}</p>
    <div class="noprint">${paperSeg()}<p class="sub" id="qrHint"></p></div>
    <div class="qr-sheet" id="qrSheet">${list.map(m => `<div class="qr-label"><div class="qr-img">${qrSvg(qUrl(m))}</div>
      <div class="qr-txt"><b>${esc(m.machine_no)}</b><span>${esc(m.machine_name)}</span><small>${esc(m.location || '')}</small><em>${keys[m.machine_no] && ckOf(m) ? 'สแกนเพื่อตรวจก่อนใช้งาน · แจ้งซ่อม' : 'สแกนเพื่อแจ้งซ่อม'}</em><small>${esc(C.APP_NAME)}</small></div></div>`).join('')}</div>`);
  document.body.classList.add('printing-qr');
  const bg = $('#modal'); const obs = new MutationObserver(() => { if (!document.body.contains(bg)) { document.body.classList.remove('printing-qr'); setPaper(''); obs.disconnect(); } });
  obs.observe(document.body, { childList: true });
  const paperOn = p => {
    setPaper(p); $('#qrSheet').className = 'qr-sheet paper-' + p; $$('[data-paper]').forEach(b => b.classList.toggle('on', b.dataset.paper === p));
    $('#qrHint').textContent = p === 'roll' ? ROLL_HINT : 'พิมพ์ลง A4 หลายดวงต่อแผ่น แล้วตัดตามเส้น';
  };
  $$('[data-paper]').forEach(b => b.onclick = () => { try { localStorage.setItem('capd-tag-paper', b.dataset.paper); } catch (e) {} paperOn(b.dataset.paper); });
  paperOn(rollPaper());
  $('#qrPrint').onclick = () => window.print();
  $('#qrReset') && ($('#qrReset').onclick = async e => {
    const b = e.currentTarget;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยัน: QR เดิมจะใช้ไม่ได้'; b.classList.add('bad-t'); return; }
    b.disabled = true; const { error } = await sb.rpc('qr_check_reset', { p_machine: list[0].machine_no }); if (error) { b.disabled = false; return fail(error); }
    toast('ออก QR ใหม่แล้ว · พิมพ์แล้วติดแทนอันเดิม'); printQR(list);
  });
}

/* ---------- ตรวจเครื่องก่อนใช้งานประจำวัน (Checklist) ---------- */
const isOp = () => role() === 'operator';
const ckTpl = id => (D.ckTpl || []).find(t => t.id === id);
const ckOf = m => m && m.checklist_template ? ckTpl(m.checklist_template) : null;
const ckMachines = () => D.machines.filter(m => m.status !== 'Inactive' && ckOf(m));
// ความถี่ของหัวข้อ: (ไม่ระบุ) ทุกครั้ง · w สัปดาห์ละครั้ง · m เดือนละครั้ง
const CKF = { w: 'สัปดาห์ละครั้ง', m: 'เดือนละครั้ง' };
const ckPeriod = f => { const d = new Date(todayIso() + 'T00:00:00'); if (f === 'm') d.setDate(1); else d.setDate(d.getDate() - (d.getDay() + 6) % 7); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const ckDue = (no, it) => !CKF[it.f] || !(D.ckRuns || []).some(r => r.machine_no === no && r.run_date >= ckPeriod(it.f) && (r.results || []).some(x => x.t === it.t));
const ckToday = no => ckIx().run.get(no + '|' + todayIso());
// สถานะการตรวจของเครื่องในวันหนึ่ง: ok / ng = ตรวจแล้ว · idle = แจ้งไม่ใช้เครื่อง · down = เครื่องหยุดซ่อม · todo = วันนี้ยังไม่ตรวจ · miss = ไม่ได้ตรวจ · na = ยังไม่เริ่มใช้แบบฟอร์ม
const ckAdd = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return localDay(d); };
const ckRepair = q => !['pmcal', 'purchase'].includes(q.job_type) && q.status !== 'cancelled';
function ckIx() {
  if (D.ckIx) return D.ckIx;
  const run = new Map(), idle = new Map(), down = {}; let first = null;
  (D.ckRuns || []).forEach(r => { run.set(r.machine_no + '|' + r.run_date, r); if (!first || r.run_date < first) first = r.run_date; });
  (D.ckIdle || []).forEach(r => idle.set(r.machine_no + '|' + r.run_date, r));
  (D.requests || []).filter(q => q.machine_down && q.machine_no && ckRepair(q)).forEach(q => (down[q.machine_no] ||= []).push([localDay(q.down_since || q.created_at), OPEN(q.status) ? '9999' : localDay(q.end_at || q.updated_at)]));
  return D.ckIx = { run, idle, down, first };
}
function ckCell(m, d) {
  const no = m.machine_no, k = no + '|' + d, x = ckIx(), r = x.run.get(k), now = d === todayIso();
  if (r) return r.ng_count ? 'ng' : 'ok'; if (x.idle.has(k)) return 'idle';
  if ((x.down[no] || []).some(([a, b]) => a <= d && d <= b) || (now && D.states?.[no]?.k === 'down')) return 'down';
  if (now) return 'todo';
  const since = m.checklist_since || x.first; return !since || d < since ? 'na' : 'miss';
}
const ckLeftToday = () => ckMachines().filter(m => ckCell(m, todayIso()) === 'todo');
const ckNeedToday = () => ckMachines().filter(m => !['idle', 'down'].includes(ckCell(m, todayIso())));   // เครื่องที่ต้องตรวจวันนี้ (ไม่นับที่ไม่ใช้ / หยุดซ่อม)
const ckIdleBy = no => ckIx().idle.get(no + '|' + todayIso());
const ckIdleWho = r => r.checker_name ? r.checker_name + ' (ผู้ช่วย · QR)' : nm(r.actor);
const canIdleBack = () => is('foreman_day', 'admin');
async function idleSave(nos, d, off, msg) {
  const { error } = off ? await sb.from('checklist_idle').delete().eq('machine_no', nos[0]).eq('run_date', d) : await sb.from('checklist_idle').insert(nos.map(machine_no => ({ machine_no, run_date: d })));
  if (error) { fail(error); return false; } closeModal(); toast(msg); await reload(); return true;
}
function idleAsk(no, d = todayIso()) {
  const row = ckIx().idle.get(no + '|' + d), now = d === todayIso();
  modal(`<h2>${row ? 'ยกเลิก “ไม่ใช้เครื่อง”' : now ? 'วันนี้ไม่ใช้เครื่อง' : 'ไม่ได้ใช้เครื่อง'} · ${esc(no)}</h2><p>${esc(M(no).machine_name || '')} · ${dmy(d)}</p>
    <p class="sub">${row ? `แจ้งโดย ${esc(ckIdleWho(row))} · ${fd(row.created_at)}` : now ? 'วันนี้จะไม่นับเครื่องนี้เป็นขาดตรวจ · ถ้าจะใช้เครื่องภายหลัง ต้องตรวจก่อนใช้งานตามปกติ' : 'วันนั้นจะไม่นับเป็นขาดตรวจ · ใช้เมื่อเครื่องไม่ได้เดินจริงเท่านั้น'}</p>
    <div class="btns" style="margin-top:12px"><button class="btn" id="idGo">${row ? 'ยกเลิกการแจ้ง' : 'ยืนยัน ไม่ใช้เครื่อง'}</button><button class="btn ghost" data-close>ปิด</button></div>`);
  $('#idGo').onclick = async e => { const b = e.currentTarget; b.disabled = true; if (!await idleSave([no], d, !!row, row ? 'ยกเลิกแล้ว · ต้องตรวจเครื่องตามปกติ' : 'บันทึกแล้ว · ไม่นับเป็นขาดตรวจ')) b.disabled = false; };
}
// ทั้งวัน (เช่น วันหยุด): ทุกเครื่องที่ไม่มีผลตรวจในวันนั้น
function idleDay(d) {
  const nos = ckMachines().filter(ckTypeOn).filter(m => ['miss', 'todo'].includes(ckCell(m, d))).map(m => m.machine_no); if (!nos.length) return toast('วันนั้นไม่มีเครื่องที่ขาดตรวจ');
  modal(`<h2>ไม่ใช้เครื่องทั้งวัน · ${dmy(d)}</h2><p>ใช้กับวันหยุด หรือวันที่ไม่ได้เดินเครื่อง</p><p>จะทำเครื่องหมาย <b>${nos.length} เครื่อง</b> ที่ไม่มีผลตรวจในวันนั้น</p><p class="sub">${nos.slice(0, 12).map(esc).join(', ')}${nos.length > 12 ? ` และอีก ${nos.length - 12} เครื่อง` : ''}</p>
    <div class="btns" style="margin-top:12px"><button class="btn" id="idGo">ยืนยัน ${nos.length} เครื่อง</button><button class="btn ghost" data-close>ปิด</button></div>`);
  $('#idGo').onclick = async e => { const b = e.currentTarget; b.disabled = true; if (!await idleSave(nos, d, false, `บันทึกแล้ว ${nos.length} เครื่อง`)) b.disabled = false; };
}
const ckNgToday = () => ckMachines().filter(m => ckToday(m.machine_no)?.ng_count).length;
const hhmm = v => { const d = new Date(v); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const ckStat = m => { const r = ckToday(m.machine_no); return r ? (r.ng_count ? `<span class="pill s-rej">NG ${r.ng_count} ข้อ</span>${ckNgOpen().includes(r) ? ' <span class="pill s-wait">ยังไม่แจ้งซ่อม</span>' : ''}` : '<span class="pill s-confirm">ตรวจแล้ว ปกติ</span>') : { idle: '<span class="pill s-queue">วันนี้ไม่ใช้เครื่อง</span>', down: '<span class="pill s-queue">หยุดซ่อม</span>' }[ckCell(m, todayIso())] || '<span class="pill s-wait">ยังไม่ตรวจ</span>'; };
const ckWho = r => r.checker_name ? r.checker_name + ' (ผู้ช่วย · QR)' : nm(r.actor);
// ผลตรวจวันนี้ที่พบ NG แต่ยังไม่มีใบแจ้งซ่อมของเครื่องนั้นหลังเวลาตรวจ
const ckNgOpen = () => (D.ckRuns || []).filter(r => r.run_date === todayIso() && r.ng_count && !D.requests.some(q => q.machine_no === r.machine_no && q.job_type !== 'pmcal' && new Date(q.created_at) >= new Date(r.created_at)));
const ckQ = m => esc((m.machine_no + ' ' + (m.machine_name || '') + ' ' + (m.location || '')).toLowerCase());
function ckCard(m) {
  if (!D.hasChecklist || !ckOf(m) || m.status === 'Inactive') return '';
  const r = ckToday(m.machine_no), t = ckOf(m), id = ckIdleBy(m.machine_no);
  return `<section class="ck-card ${r ? (r.ng_count ? 'ng' : 'ok') : ''}">
    <div class="ck-c1"><b>ตรวจก่อนใช้งานวันนี้</b><span class="sub">แบบฟอร์ม ${esc(t.name)} · ${t.items.length} ข้อ</span></div>
    ${r ? `<div class="ck-c1">${r.ng_count ? `<b class="bad-t">พบ NG ${r.ng_count} ข้อ</b>` : '<b class="ok-t">ปกติทุกข้อ</b>'}<span class="sub">โดย ${esc(ckWho(r))} · ${hhmm(r.created_at)} น.</span></div><button class="btn ghost" data-ckview="${r.id}">ดูผลตรวจ</button>`
      : `${id ? `<div class="ck-c1"><b>วันนี้ไม่ใช้เครื่อง</b><span class="sub">แจ้งโดย ${esc(ckIdleWho(id))} · ${hhmm(id.created_at)} น.</span></div>` : ''}<button class="btn" data-ck="${esc(m.machine_no)}">${IC.checks}<span>ตรวจก่อนใช้งาน</span></button>${idleBtn(m)}`}
  </section>`;
}
// ปุ่มแจ้งไม่ใช้เครื่อง / ยกเลิก (ยกเลิกได้: คนที่แจ้ง · Foreman Day · ผู้ดูแลระบบ)
function idleBtn(m, sm = '') {
  if (!D.hasIdle || ckToday(m.machine_no)) return ''; const id = ckIdleBy(m.machine_no);
  return id ? (id.actor === S.me.email || canIdleBack() ? `<button class="btn ghost ${sm}" data-idle="${esc(m.machine_no)}">ยกเลิก “ไม่ใช้เครื่อง”</button>` : '') : `<button class="btn ghost ${sm}" data-idle="${esc(m.machine_no)}">${sm ? 'ไม่ใช้วันนี้' : 'วันนี้ไม่ใช้เครื่อง'}</button>`;
}
function ckHistory(no) {
  const rs = (D.ckRuns || []).filter(r => r.machine_no === no);
  if (!rs.length) return '<div class="empty">ยังไม่มีผลตรวจใน 60 วันที่ผ่านมา</div>';
  return `<div class="tbl-wrap"><table><thead><tr><th>วันที่</th><th>ผล</th><th>ผู้ตรวจ</th><th></th></tr></thead><tbody>${rs.map(r => `<tr><td class="num">${dmy(r.run_date)} · ${hhmm(r.created_at)}</td><td>${r.ng_count ? `<span class="pill s-rej">NG ${r.ng_count} ข้อ</span>` : '<span class="pill s-confirm">ปกติ</span>'}</td><td>${esc(ckWho(r))}</td><td><button class="btn ghost sm" data-ckview="${r.id}">ดู</button></td></tr>`).join('')}</tbody></table></div>`;
}
function ckItems(items) {
  return `<ol class="ck-list">${items.map((it, i) => `<li class="ck-it" data-i="${i}"><div class="ck-q">${esc(it.t)}${it.k === 'num' && (it.min != null || it.max != null) ? `<span class="sub"> · เกณฑ์ ${it.min ?? '…'} – ${it.max ?? '…'} ${esc(it.u || '')}</span>` : ''}${CKF[it.f] ? ` <span class="ck-f">${CKF[it.f]}</span>` : ''}</div>
      <div class="ck-a">${it.k === 'num' ? `<label class="sr" for="ckv${i}">ค่าที่วัดได้</label><input id="ckv${i}" class="inp ck-v" type="number" step="any" inputmode="decimal" placeholder="ค่า"><span class="ck-u">${esc(it.u || '')}</span><span class="ck-auto" id="cka${i}"></span>`
        : `<div class="ck-seg" role="radiogroup" aria-label="ผลข้อ ${i + 1}"><label class="okb"><input type="radio" name="ck${i}" value="1"><span>OK</span></label><label class="ngb"><input type="radio" name="ck${i}" value="0"><span>NG</span></label></div>`}</div>
      <label class="sr" for="ckn${i}">อาการที่พบ</label><input class="inp ck-note" id="ckn${i}" placeholder="อาการที่พบ (ข้อนี้ NG)" hidden></li>`).join('')}</ol>`;
}
// อ่านคำตอบ + อัปเดตสี / ปุ่มบันทึก (#ckGo, #ckLeft, #ckAllOk) · คืนฟังก์ชันอ่านผล
function ckWire(items, extraOk = () => true) {
  const st = () => items.map((it, i) => {
    if (it.k === 'num') { const v0 = $('#ckv' + i).value.trim(); if (v0 === '') return null; const v = Number(v0); return { v, ok: (it.min == null || v >= it.min) && (it.max == null || v <= it.max) }; }
    const c = document.querySelector(`input[name="ck${i}"]:checked`); return c ? { ok: c.value === '1' } : null;
  });
  const upd = () => {
    const r = st();
    r.forEach((x, i) => { const ng = !!x && !x.ok, li = document.querySelector(`.ck-it[data-i="${i}"]`); $('#ckn' + i).hidden = !ng; li.classList.toggle('is-ng', ng); li.classList.toggle('is-ok', !!x && x.ok); if (items[i].k === 'num') $('#cka' + i).textContent = x ? (x.ok ? 'OK' : 'NG นอกเกณฑ์') : ''; });
    const left = r.filter(x => !x).length; $('#ckGo').disabled = left > 0 || !extraOk();
    $('#ckLeft').textContent = left ? `เหลือ ${left} ข้อ` : !extraOk() ? 'กรอกชื่อผู้ตรวจ' : (r.some(x => !x.ok) ? `NG ${r.filter(x => !x.ok).length} ข้อ` : 'ปกติทุกข้อ');
  };
  [...$$('.ck-list input'), ...$$('[data-ckupd]')].forEach(el => el.addEventListener(el.type === 'radio' ? 'change' : 'input', upd));
  $('#ckAllOk') && ($('#ckAllOk').onclick = () => { items.forEach((it, i) => { if (it.k !== 'num' && !document.querySelector(`input[name="ck${i}"]:checked`)) document.querySelector(`input[name="ck${i}"][value="1"]`).checked = true; }); upd(); });
  upd();
  return st;
}
/* ---------- ตรวจก่อนใช้งานผ่าน QR โดยไม่ต้อง Login (ผู้ช่วยที่ไม่มีบัญชี) ---------- */
const QC_NAME = 'capd-qc-name';
let QC_F = null;   // เครื่องที่เปิดจาก QR (มีเมื่อฐานข้อมูลรับแจ้งซ่อมจาก QR ได้)
const qcReps = rs => rs.map(r => `<div class="qc-rep ${r.status}"><b>${r.status === 'new' ? 'แจ้งแล้ว รอ Foreman ตรวจ' : r.status === 'opened' ? 'เปิดใบแจ้งซ่อมแล้ว' + (r.request ? ' ' + esc(r.request) : '') : 'Foreman ตรวจแล้ว ไม่เปิดใบงาน'}</b><span>${esc(r.symptom)}${r.down ? ' · เครื่องหยุด' : ''}</span>${r.note ? `<span>เหตุผล: ${esc(r.note)}</span>` : ''}<small class="sub">${fd(r.at)}</small></div>`).join('');
// แจ้งซ่อมจาก QR โดยไม่ต้อง Login: ส่งให้ Foreman ตรวจก่อนเปิดใบงาน
function qcReport(f, sym) {
  let nm0 = $('#qcName')?.value.trim() || ''; try { nm0 = nm0 || localStorage.getItem(QC_NAME) || ''; } catch (e) {}
  modal(`<div class="h-row" style="margin:0 0 4px"><h2 style="margin:0;flex:1">แจ้งซ่อม ${esc(f.machine_no)}</h2><button class="btn ghost" data-close>ปิด</button></div>
    <p class="sub" style="margin-top:0">${esc(f.machine_name || '')} · Foreman จะตรวจแล้วเปิดใบแจ้งซ่อมให้</p>
    ${f.reports.some(r => r.status === 'new') ? '<div class="gd-warn">มีคนแจ้งเครื่องนี้ไว้แล้ว ถ้าเป็นอาการเดียวกันไม่ต้องแจ้งซ้ำ</div>' : ''}
    <div class="field"><label for="qrSym">อาการที่พบ *</label><textarea id="qrSym" class="inp" rows="3" maxlength="500" placeholder="เช่น เปิดไม่ติด มีเสียงดัง">${esc(sym || '')}</textarea></div>
    <div class="field"><label for="qrName">ชื่อผู้แจ้ง *</label><input id="qrName" class="inp" maxlength="60" autocomplete="name" value="${esc(nm0)}"></div>
    <div class="field"><label class="qr-down"><input type="checkbox" id="qrDown"> เครื่องใช้งานไม่ได้ / หยุดเครื่องแล้ว</label></div>
    <div class="field"><label for="qrPh">แนบรูป (ถ้ามี · ไม่เกิน 3 รูป)</label><input id="qrPh" class="inp" type="file" accept="image/*" multiple></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="qrGo">ส่งแจ้งซ่อม</button></div><p class="sub">ถ้าอันตรายหรือเร่งด่วน ให้หยุดเครื่องแล้วบอกหัวหน้างานทันที</p>`);
  $('#qrGo').onclick = async () => {
    const go = $('#qrGo'), sy = $('#qrSym').value.trim(), name = $('#qrName').value.trim(), files = [...$('#qrPh').files];
    if (sy.length < 3) return toast('กรอกอาการที่พบ'); if (name.length < 2) return toast('กรอกชื่อผู้แจ้ง');
    if (files.length > 3) return toast('แนบได้ไม่เกิน 3 รูป'); if (files.some(x => !/^image\//.test(x.type))) return toast('แนบได้เฉพาะรูปภาพ');
    go.disabled = true; go.textContent = 'กำลังส่ง…';
    try {
      const dir = 'qr-reports/' + crypto.randomUUID(), photos = []; let lost = 0;
      for (const [i, x] of files.entries()) {   // รูปส่งไม่ได้ ก็ยังแจ้งซ่อมได้
        const path = `${dir}/${i + 1}.jpg`, body = await shrink(x);
        const { error } = body ? await sb.storage.from('request-photos').upload(path, body, { contentType: 'image/jpeg' }) : { error: true };
        error ? lost++ : photos.push(path);
      }
      const { data, error } = await sb.rpc('qr_report_submit', { p_key: QC_KEY, p_name: name, p_symptom: sy, p_down: $('#qrDown').checked, p_photos: photos });
      if (error) throw error;
      try { localStorage.setItem(QC_NAME, name); } catch (e) {}
      f.reports = data || []; const el = $('#qcReps'); if (el) el.innerHTML = qcReps(f.reports);
      closeModal(); toast('ส่งแล้ว รอ Foreman ตรวจ' + (lost ? ` · ส่งรูปไม่ได้ ${lost} รูป` : '')); $('#qcReps')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) { go.disabled = false; go.textContent = 'ส่งแจ้งซ่อม'; fail(e); }
  };
}
/* ---------- เรื่องที่แจ้งจาก QR (Foreman ตรวจ) ---------- */
const repNew = no => (D.qrReps || []).filter(r => r.status === 'new' && (!no || r.machine_no === no));
const repRow = r => `<div class="box gd-r"><div><b><span class="mono">${esc(r.machine_no)}</span> · ${esc(r.symptom)}</b>${r.machine_down ? ' <span class="pill s-rej">เครื่องหยุด</span>' : ''}<div class="sub">แจ้งโดย ${esc(r.reporter_name)} · ${fd(r.created_at)}</div>${(r.photos || []).length ? `<div class="ck-phs">${r.photos.map(p => imgTag(p, 'รูปที่แนบมา')).join('')}</div>` : ''}</div>
  ${canCrew() ? `<div class="btns"><button class="btn sm" data-repopen="${r.id}">เปิดใบแจ้งซ่อม</button><button class="btn ghost sm" data-repno="${r.id}">ไม่เปิดใบงาน</button></div>` : ''}</div>`;
const repBox = no => { const rs = repNew(no); return rs.length ? `<section class="box rep-box"><h3>แจ้งจาก QR รอ Foreman ตรวจ (${rs.length})</h3><div class="gd-rows">${rs.map(repRow).join('')}</div></section>` : ''; };
const repOf = id => (D.qrReps || []).find(r => String(r.id) === String(id));
function repOpen(id) {
  const r = repOf(id); if (!r) return;
  S.rep = r; S.prefill = r.machine_no; S.prefillSym = `${r.symptom} (แจ้งโดย ${r.reporter_name} ผ่าน QR)`;
  S.view = 'new'; render(); window.scrollTo(0, 0);
}
function repDismiss(id) {
  const r = repOf(id); if (!r) return;
  modal(`<h2 style="margin-top:0">ไม่เปิดใบงาน · ${esc(r.machine_no)}</h2><p>${esc(r.symptom)}</p>
    <div class="field"><label for="rpWhy">เหตุผล * (ผู้แจ้งเห็นเมื่อสแกน QR อีกครั้ง)</label><textarea id="rpWhy" class="inp" rows="2" maxlength="300"></textarea></div>
    <div class="fbar">${['แจ้งซ้ำ มีใบงานแล้ว', 'แก้ไขแล้ว ใช้งานได้', 'ตรวจแล้วไม่พบอาการ'].map(t => `<button type="button" class="chip" data-rpt>${t}</button>`).join('')}</div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="rpGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $$('#modal [data-rpt]').forEach(b => b.onclick = () => { $('#rpWhy').value = b.textContent; });
  $('#rpGo').onclick = e => { const why = $('#rpWhy').value.trim(); if (!why) return toast('ใส่เหตุผล'); saveOps(e.currentTarget, sb.rpc('qr_report_handle', { p_id: r.id, p_request: null, p_note: why }), 'บันทึกแล้ว'); };
}
// เรื่องใหม่จาก QR ขึ้นเองภายใน 1 นาที ไม่ต้องรีเฟรช
setInterval(async () => {
  if (!S.me || document.hidden || !D.hasQrRep || !canCrew()) return;
  const { data, error } = await sb.from('qr_reports').select('*').order('created_at', { ascending: false }); if (error || !S.me) return;
  const had = new Set((D.qrReps || []).map(r => r.id)), add = data.filter(r => r.status === 'new' && !had.has(r.id)); D.qrReps = data;
  if (!add.length) return;
  toast(`มีแจ้งซ่อมจาก QR: ${add[0].machine_no}${add.length > 1 ? ` และอีก ${add.length - 1} เรื่อง` : ''}`);
  if (['home', 'scan'].includes(S.view) && !$('#modal') && !document.activeElement?.matches('input,textarea,select')) render();
}, 60000);
async function qcPage() {
  $('#actbar')?.remove(); document.body.classList.remove('has-actbar', 'view-detail');
  const shell = body => { $('#app').innerHTML = `<div class="qc"><div class="qc-top">${LOGO}<span>CAPD <b>Maintenance</b></span><button class="btn ghost sm" id="qcLogin">เข้าสู่ระบบ</button></div>${body}</div>`;
    $('#qcRep') && ($('#qcRep').onclick = () => qcReport(f));
    $('#qcLogin').onclick = () => { try { history.replaceState(null, '', location.pathname + (PENDING_M ? '?m=' + encodeURIComponent(PENDING_M) : '')); } catch (e) {} renderLogin(); }; };
  shell('<div class="qc-card"><div class="loading">กำลังโหลด…</div></div>');
  let f;
  try { const { data, error } = await sb.rpc('qr_check_form', { p_key: QC_KEY }); if (error) throw error; f = data; }
  catch (e) { return shell(`<div class="qc-card"><div class="err">เชื่อมต่อระบบไม่ได้ ลองใหม่อีกครั้ง</div><button class="btn" onclick="location.reload()">ลองใหม่</button></div>`); }
  if (f.error) return shell(`<div class="qc-card"><div class="err">${esc(f.error)}</div></div>`);
  D.guides = f.guides || []; const gl = (D.guides.length ? `<div class="qc-card" id="qcG">${guideList(D.guides, f.machine_no)}</div>` : '') + ((f.docs || []).length ? `<div class="qc-card" id="qcDocs"><b class="gd-h">WI / คู่มือของเครื่องนี้</b><ul class="snl">${f.docs.map(d => `<li>${esc(d.title)} <span class="sub">${esc(docRef(d))}</span></li>`).join('')}</ul><p class="sub">เข้าสู่ระบบด้านล่างเพื่อเปิดไฟล์ หรือขอดูจากหัวหน้างาน</p></div>` : '');
  const head = `<div class="qc-m"><b class="mono">${esc(f.machine_no)}</b><span>${esc(f.machine_name || '')}</span><small class="sub">${esc(f.location || '')} · ${dmy(todayIso())}</small></div>${stateBox(f.state)}${bookNow(f.bookings)}${f.cal_ban ? `<div class="ban" role="alert"><b>ห้ามใช้เครื่องนี้</b><span>สอบเทียบไม่ผ่าน ${dmy(f.cal_ban)} · ติดต่อหัวหน้างาน</span></div>` : ''}${f.reports ? `<button type="button" class="btn" id="qcRep">${IC.warn}<span>แจ้งซ่อมเครื่องนี้</span></button><div id="qcReps">${qcReps(f.reports)}</div>` : ''}`;
  QC_F = f.reports ? f : null;
  const doneBox = d => `<div class="qc-card qc-done ${d.ng ? 'ng' : 'ok'}">${head}<div class="qc-res">${d.ng ? `<b class="bad-t">พบ NG ${d.ng} ข้อ</b>` : '<b class="ok-t">ปกติทุกข้อ</b>'}<span>ตรวจแล้ววันนี้ โดย ${esc(d.by)} · ${hhmm(d.at)} น.</span></div>
    ${d.ng ? '<p class="qc-warn">แจ้งหัวหน้างานทันที และอย่าเดินเครื่องจนกว่าจะได้รับอนุญาต · ผลตรวจขึ้นในระบบให้ Foreman Shift แจ้งซ่อมต่อแล้ว</p>' : f.cal_ban || (f.state && f.state.k !== 'ok') ? '' : '<p class="sub">ใช้งานเครื่องได้ตามปกติ</p>'}</div>${gl}`;
  if (f.done) return shell(doneBox(f.done));
  const idleTxt = x => `<div class="qc-idle"><b>วันนี้แจ้งไม่ใช้เครื่องแล้ว</b><span>โดย ${esc(x.by)} · ${hhmm(x.at)} น. · ถ้าจะใช้เครื่อง ต้องตรวจก่อนด้านล่าง</span></div>`;
  if (!f.template) return shell(`<div class="qc-card">${head}<div class="empty">เครื่องนี้ยังไม่มีแบบฟอร์มตรวจประจำวัน</div></div>${gl}`);
  const all = f.template.items || [], items = all.filter(it => it.due !== false); let nm0 = '';
  if (!items.length) return shell(`<div class="qc-card">${head}<div class="empty">รอบนี้ตรวจครบทุกหัวข้อแล้ว</div></div>${gl}`); try { nm0 = localStorage.getItem(QC_NAME) || ''; } catch (e) {}
  shell(`<div class="qc-card">${head}<div id="qcIdleBox">${f.idle ? idleTxt(f.idle) : ''}</div><span class="sub">แบบฟอร์ม ${esc(f.template.name)} · ${items.length} ข้อ${all.length > items.length ? ` (อีก ${all.length - items.length} ข้อ ตรวจแล้วในรอบสัปดาห์ / เดือนนี้)` : ''}</span>${D.guides.length ? '<button type="button" class="btn ghost" style="margin-top:10px" onclick="document.getElementById(\'qcG\').scrollIntoView({behavior:\'smooth\'})">เครื่องมีปัญหา? ดูวิธีแก้</button>' : ''}</div>
    <div class="qc-card"><div class="field"><div class="qc-nm"><label for="qcName">ชื่อผู้ตรวจ <span class="req">*</span></label>${f.can_idle && !f.idle ? '<button type="button" class="btn ghost sm" id="qcIdle">วันนี้ไม่ใช้เครื่อง</button>' : ''}</div><input id="qcName" class="inp" maxlength="60" autocomplete="name" placeholder="ชื่อ-นามสกุล หรือชื่อเล่น" value="${esc(nm0)}" data-ckupd></div></div>
    <div class="qc-card">${items.some(i => i.k !== 'num') ? '<button class="btn ghost sm" id="ckAllOk">ข้อที่ยังไม่เลือก → OK ทั้งหมด</button>' : ''}${ckItems(items)}
    <div class="field"><label for="ckNote">หมายเหตุ (ถ้ามี)</label><textarea id="ckNote" class="inp" rows="2"></textarea></div></div>
    ${gl}
    <div class="qc-go"><button class="btn" id="ckGo" disabled>บันทึกผลตรวจ</button><span class="sub" id="ckLeft"></span></div>`);
  const nameOk = () => $('#qcName').value.trim().length >= 2;
  const st = ckWire(items, nameOk);
  $('#qcIdle') && ($('#qcIdle').onclick = async e => {
    const b = e.currentTarget, name = $('#qcName').value.trim(); if (!nameOk()) { $('#qcName').focus(); return toast('กรอกชื่อก่อน'); }
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'กดอีกครั้งเพื่อยืนยัน'; return; }
    b.disabled = true; const { error } = await sb.rpc('qr_check_idle', { p_key: QC_KEY, p_name: name }); if (error) { b.disabled = false; return fail(error); }
    try { localStorage.setItem(QC_NAME, name); } catch (x) {}
    $('#qcIdleBox').innerHTML = idleTxt({ by: name, at: new Date().toISOString() }); b.remove(); toast('บันทึกแล้ว · วันนี้ไม่ใช้เครื่อง'); window.scrollTo(0, 0);
  });
  $('#ckGo').onclick = async () => {
    const go = $('#ckGo'); go.disabled = true;
    try {
      const r = st(), name = $('#qcName').value.trim();
      const vis = items.map((it, i) => Object.assign(it.k === 'num' ? { v: r[i].v } : { ok: r[i].ok }, r[i].ok ? {} : { note: $('#ckn' + i).value.trim() || null }));
      let j = 0; const answers = all.map(it => it.due === false ? null : vis[j++]);
      const { data, error } = await sb.rpc('qr_check_submit', { p_key: QC_KEY, p_name: name, p_answers: answers, p_note: $('#ckNote').value.trim() || null });
      if (error) throw error;
      try { localStorage.setItem(QC_NAME, name); } catch (e) {}
      shell(doneBox({ ng: data.ng, by: name, at: new Date().toISOString() })); window.scrollTo(0, 0);
    } catch (e) { go.disabled = false; fail(e); }
  };
}
function ckForm(no) {
  const m = M(no), t = ckOf(m);
  if (!t) return toast('เครื่องนี้ยังไม่ได้ผูกแบบฟอร์มตรวจ');
  if (ckToday(no)) return ckView(ckToday(no).id);
  const items = (t.items || []).filter(it => ckDue(no, it)), skipped = (t.items || []).length - items.length;
  if (!items.length) return toast('รอบนี้ตรวจครบทุกหัวข้อแล้ว');
  modal(`<div class="h-row" style="margin:0 0 4px"><h2 style="margin:0;flex:1">ตรวจก่อนใช้งาน · ${esc(no)}</h2><button class="btn ghost" data-close>ปิด</button></div>
    <p class="sub" style="margin-top:0">${esc(m.machine_name || '')} · ${esc(t.name)} · ${dmy(todayIso())} · ผู้ตรวจ ${esc(nm(S.me.email))}${skipped ? ` · อีก ${skipped} ข้อ ตรวจแล้วในรอบสัปดาห์ / เดือนนี้` : ''}</p>
    ${calBanBox(m)}
    ${items.some(i => i.k !== 'num') ? '<button class="btn ghost sm" id="ckAllOk">ข้อที่ยังไม่เลือก → OK ทั้งหมด</button>' : ''}${idleBtn(m, 'sm')}
    ${ckItems(items)}
    <div class="field"><label for="ckNote">หมายเหตุ (ถ้ามี)</label><textarea id="ckNote" class="inp" rows="2"></textarea></div>
    <div class="field"><label for="ckPh">แนบรูป (ถ้ามี · ไม่เกิน 3 รูป)</label><input id="ckPh" type="file" accept="image/*" multiple></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="ckGo" disabled>บันทึกผลตรวจ</button><span class="sub" id="ckLeft"></span></div>`, 'wide');
  const st = ckWire(items); $('#modal [data-idle]') && ($('#modal [data-idle]').onclick = () => { closeModal(); idleAsk(no); });
  $('#ckGo').onclick = async () => {
    const go = $('#ckGo'); go.disabled = true;
    try {
      const r = st(), files = [...($('#ckPh').files || [])].filter(f => /^image\//.test(f.type)).slice(0, 3);
      const up = files.length ? await uploadFiles(`checklists/${no}/${todayIso()}`, 'ck', files) : [];
      const results = items.map((it, i) => Object.assign({ t: it.t, k: it.k === 'num' ? 'num' : 'ok', ok: r[i].ok }, it.k === 'num' ? { v: r[i].v, u: it.u || '', min: it.min ?? null, max: it.max ?? null } : {}, CKF[it.f] ? { f: it.f } : {}, r[i].ok ? {} : { note: $('#ckn' + i).value.trim() || null }));
      const { error } = await sb.from('checklist_runs').insert({ machine_no: no, template_id: t.id, template_name: t.name, results, note: $('#ckNote').value.trim() || null, photos: up.map(u => u.path) });
      if (error) throw error;
      const ng = results.filter(x => !x.ok).length;
      closeModal(); toast(ng ? `บันทึกผลตรวจแล้ว · พบ NG ${ng} ข้อ` : 'บันทึกผลตรวจแล้ว · ปกติทุกข้อ'); reload();
    } catch (e) { go.disabled = false; fail(e); }
  };
}
function ckToJob(r) {
  S.prefill = r.machine_no; S.prefillSym = 'ตรวจก่อนใช้งาน ' + dmy(r.run_date) + ' พบ NG: ' + r.results.filter(x => !x.ok).map(x => x.t + (x.k === 'num' ? ` (${x.v} ${x.u || ''})` : '') + (x.note ? ` — ${x.note}` : '')).join(' / ');
  closeModal(); S.view = 'new'; render(); window.scrollTo(0, 0);
}
function ckView(id) {
  const r = (D.ckRuns || []).find(x => String(x.id) === String(id)); if (!r) return;
  const m = M(r.machine_no);
  modal(`<div class="h-row" style="margin:0 0 4px"><h2 style="margin:0;flex:1">ผลตรวจ ${esc(r.machine_no)} · ${dmy(r.run_date)}</h2><button class="btn ghost" data-close>ปิด</button></div>
    <p class="sub" style="margin-top:0">${esc(m.machine_name || '')} · ${esc(r.template_name || '')} · โดย ${esc(ckWho(r))} ${hhmm(r.created_at)} น. · ${r.ng_count ? `<b class="bad-t">NG ${r.ng_count} ข้อ</b>` : 'ปกติทุกข้อ'}</p>
    <ol class="ck-list ro">${(r.results || []).map(x => `<li class="ck-it ${x.ok ? 'is-ok' : 'is-ng'}"><div class="ck-q">${esc(x.t)}${x.note ? `<div class="sub bad-t">${esc(x.note)}</div>` : ''}</div><div class="ck-a"><b>${x.k === 'num' ? `${esc(String(x.v))} ${esc(x.u || '')}` : x.ok ? 'OK' : 'NG'}</b>${x.k === 'num' && !x.ok ? ' <span class="sub">นอกเกณฑ์</span>' : ''}</div></li>`).join('')}</ol>
    ${r.note ? `<p><b>หมายเหตุ:</b> ${esc(r.note)}</p>` : ''}
    ${r.ng_count && canReport() && (D.ckRuns.find(x => x.machine_no === r.machine_no) || {}).id === r.id ? `<div class="btns" style="margin:10px 0"><button class="btn" id="ckReport">${IC.new}<span>แจ้งซ่อมจากข้อ NG</span></button><span class="sub">กรอกเครื่องและอาการให้ แก้ไขได้ก่อนส่ง</span></div>` : ''}
    ${(r.photos || []).length ? `<div class="ck-phs">${r.photos.map(ph => imgTag(ph, 'รูปประกอบผลตรวจ')).join('')}</div>` : ''}
    ${isAdmin() ? `<div class="btns" style="margin-top:12px"><button class="btn ghost sm bad-t" id="ckDel">ลบผลตรวจนี้</button><span class="sub">ลบแล้วตรวจใหม่ได้ในวันเดียวกัน</span></div>` : ''}`, 'wide');
  $('#ckReport') && ($('#ckReport').onclick = () => ckToJob(r));
  $('#ckDel') && ($('#ckDel').onclick = async e => {
    const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันลบ?'; return; }
    const { error } = await sb.from('checklist_runs').delete().eq('id', r.id); if (error) return fail(error);
    closeModal(); toast('ลบผลตรวจแล้ว'); reload();
  });
}
function ckBox() {
  if (!D.hasChecklist) return ''; const ms = ckMachines(); if (!ms.length) return '';
  const done = ms.filter(m => ckToday(m.machine_no)), ng = done.filter(m => ckToday(m.machine_no).ng_count).length, off = ms.length - ckNeedToday().length;
  return `<section class="box ck-box"><h3>ตรวจก่อนใช้งานวันนี้</h3><div class="ck-sum"><b data-count="${done.length}">${done.length}</b><span>/ ${ms.length - off} เครื่อง</span>${ng ? `<span class="pill s-rej">NG ${ng} เครื่อง</span>` : ''}${off ? `<span class="sub">ไม่ใช้ / หยุดซ่อม ${off}</span>` : ''}</div><div class="btns"><button class="btn ghost sm" data-nav="checks">ดูรายละเอียด</button>${D.hasMap && D.plans.length ? `<button class="btn ghost sm" data-nav="map">${IC.map}<span>ดูบนแผนผัง</span></button>` : ''}</div></section>`;
}
function ckPage() {
  if (!D.hasChecklist) return `<div class="h-row"><h1>ตรวจเครื่องประจำวัน</h1></div><div class="empty">ยังไม่ได้เปิดใช้ · ผู้ดูแลระบบ รัน supabase/install.sql ใน Supabase</div>`;
  const ms = ckMachines().sort((a, b) => (!!ckToday(a.machine_no)) - (!!ckToday(b.machine_no)) || a.machine_no.localeCompare(b.machine_no));
  const done = ms.filter(m => ckToday(m.machine_no)).length;
  const today = `<div class="fbar"><label class="sr" for="ckq">ค้นหาเครื่อง</label><input id="ckq" class="search" placeholder="ค้นหาเครื่อง" value="${esc(S.ckq || '')}"></div>` + (ms.length ? `<div class="tbl-wrap"><table><thead><tr><th>เครื่อง</th><th>แบบฟอร์ม</th><th>วันนี้</th><th>ผู้ตรวจ</th><th></th></tr></thead><tbody>${ms.map(m => { const r = ckToday(m.machine_no); return `<tr data-q="${ckQ(m)}"><td><a href="?m=${encodeURIComponent(m.machine_no)}" class="folio" data-scan="${esc(m.machine_no)}">${esc(m.machine_no)}</a> ${esc(m.machine_name || '')}<br><span class="sub">${esc(m.location || '')}</span></td><td>${esc(ckOf(m).name)}</td><td>${ckStat(m)}</td><td>${r ? `${esc(ckWho(r))}<br><span class="sub">${hhmm(r.created_at)} น.</span>` : '<span class="sub">-</span>'}</td><td>${r ? `<button class="btn ghost sm" data-ckview="${r.id}">ดูผล</button>` : `<button class="btn sm" data-ck="${esc(m.machine_no)}">ตรวจ</button> ${idleBtn(m, 'sm')}`}</td></tr>`; }).join('')}</tbody></table></div>` : `<div class="empty">ยังไม่มีเครื่องที่ต้องตรวจประจำวัน${isAdmin() ? ' · ไปที่แท็บ “แบบฟอร์ม” แล้วเลือกเครื่องที่ใช้แบบฟอร์มนั้น' : ''}</div>`);
  const runs = (D.ckRuns || []).filter(r => !S.ckNg || r.ng_count);
  const hist = `<div class="fbar"><label><input type="checkbox" id="ckNg" ${S.ckNg ? 'checked' : ''}> แสดงเฉพาะที่มี NG</label></div>` + (runs.length ? `<div class="tbl-wrap"><table><thead><tr><th>วันที่</th><th>เครื่อง</th><th>ผล</th><th>ผู้ตรวจ</th><th></th></tr></thead><tbody>${runs.map(r => `<tr><td class="num">${dmy(r.run_date)} · ${hhmm(r.created_at)}</td><td><b class="mono">${esc(r.machine_no)}</b> ${esc(M(r.machine_no).machine_name || '')}</td><td>${r.ng_count ? `<span class="pill s-rej">NG ${r.ng_count} ข้อ</span>` : '<span class="pill s-confirm">ปกติ</span>'}</td><td>${esc(ckWho(r))}</td><td><button class="btn ghost sm" data-ckview="${r.id}">ดู</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีผลตรวจ</div>');
  const forms = `<div class="ck-tpls">${(D.ckTpl || []).map(t => { const n = D.machines.filter(m => m.checklist_template === t.id).length; return `<div class="card ck-tpl"><h3>${esc(t.name)}</h3><span class="sub">${t.items.length} ข้อ · ใช้กับ ${n} เครื่อง</span><ol>${t.items.slice(0, 4).map(i => `<li>${esc(i.t)}${i.k === 'num' ? ` <span class="sub">(${esc(i.u || 'ตัวเลข')})</span>` : ''}</li>`).join('')}${t.items.length > 4 ? `<li class="sub">… อีก ${t.items.length - 4} ข้อ</li>` : ''}</ol><button class="btn ghost sm" data-cktpl="${esc(t.id)}">${isAdmin() ? 'แก้ไข / เลือกเครื่อง' : 'ดูทั้งหมด'}</button></div>`; }).join('')}</div>${isAdmin() ? `<div class="btns" style="margin-top:12px"><button class="btn" data-cktpl="">+ แบบฟอร์มใหม่</button>${(D.ckTpl || []).length ? '<button class="btn ghost" data-ckfx="">Export แบบฟอร์มทั้งหมด (Excel)</button>' : ''}</div>` : ''}`;
  return `<div class="h-row"><h1>ตรวจเครื่องประจำวัน</h1><span class="sub">วันนี้ ${done} / ${ckNeedToday().length} เครื่อง</span>${moreMenu(['<button class="mi" data-ckx="0">Export ผลตรวจ เดือนนี้ (Excel)</button>', '<button class="mi" data-ckx="1">Export ผลตรวจ เดือนก่อน (Excel)</button>'])}</div>
    ${tabs('ck', [['today', 'วันนี้', today, ckLeftToday().length], D.hasMap ? ['map', 'แผนผัง', '', null, 'map'] : null, ['sum', 'สรุป', S.tab.ck === 'sum' ? ckSum() : ''], ['hist', 'ประวัติ 60 วัน', hist], ['forms', 'แบบฟอร์ม', forms, (D.ckTpl || []).length]])}`;
}
/* สรุปการตรวจ: วันนี้ · NG ที่ยังไม่แจ้งซ่อม · ตารางเครื่อง × วัน · ข้อที่ NG บ่อย · % ตรวจครบ */
const ckTypeOn = m => !S.ckT || (m.machine_type || 'อื่นๆ') === S.ckT;
// ตรวจครบ % = ตรวจแล้ว / (ตรวจแล้ว + ไม่ได้ตรวจ) · ไม่นับวันที่ไม่ใช้เครื่อง หยุดซ่อม และวันนี้ที่ยังไม่ตรวจ
function ckPct(ms, days) { let ok = 0, miss = 0; ms.forEach(m => days.forEach(d => { const c = ckCell(m, d); if (c === 'ok' || c === 'ng') ok++; else if (c === 'miss') miss++; })); return { ok, miss, pct: ok + miss ? Math.round(ok / (ok + miss) * 100) : null }; }
const ckBack = n => Array.from({ length: n }, (_, i) => ckAdd(todayIso(), i - n + 1));
// ผลตรวจล่าสุดของเครื่องยังเป็น NG และไม่มีใบแจ้งซ่อมหลังจากนั้น · job = ใบงานเดิมที่ยังเปิดอยู่ (อาจเป็นเรื่องเดียวกัน)
function ckNgWait(ms) {
  const from = ckAdd(todayIso(), -29);
  return ms.map(m => { const r = (D.ckRuns || []).find(x => x.machine_no === m.machine_no); if (!r || !r.ng_count || r.run_date < from) return null;
    const js = D.requests.filter(q => q.machine_no === m.machine_no && ckRepair(q)); if (js.some(q => new Date(q.created_at) >= new Date(r.created_at))) return null;
    return { m, r, job: js.find(q => OPEN(q.status)) }; }).filter(Boolean).sort((a, b) => !!a.job - !!b.job || byAt('created_at')(a.r, b.r));
}
const CKC = { ok: ['✓', 'ปกติ'], ng: ['', 'พบ NG'], miss: ['', 'ไม่ได้ตรวจ'], todo: ['', 'วันนี้ยังไม่ตรวจ'], idle: ['–', 'ไม่ใช้เครื่อง'], down: ['ซ', 'หยุดซ่อม'], na: ['', 'ยังไม่เริ่มใช้แบบฟอร์ม'] };
function ckSum() {
  const all = ckMachines(); if (!all.length) return '<div class="empty">ยังไม่มีเครื่องที่ต้องตรวจประจำวัน</div>';
  const types = [...new Set(all.map(m => m.machine_type || 'อื่นๆ'))].sort((a, b) => a.localeCompare(b, 'th')); if (S.ckT && !types.includes(S.ckT)) S.ckT = '';
  const ms = all.filter(ckTypeOn), days = ckBack(30), td = todayIso(), c = { ok: 0, ng: 0, todo: 0, idle: 0, down: 0 }; ms.forEach(m => c[ckCell(m, td)]++);
  const done = c.ok + c.ng, need = done + c.todo, left = ms.filter(m => ckCell(m, td) === 'todo'), back = D.hasIdle && canIdleBack();
  const tile = (l, v, h, t = '') => `<div class="dash-tile"><span>${l}</span><b class="${t}">${v}</b><small>${h}</small></div>`;
  const s1 = `<section class="box dash-sec"><h2>วันนี้ · ${dmy(td)}</h2><div class="dash-tiles ck-t4">${tile('ตรวจแล้ว', `${done} / ${need}`, need ? Math.round(done / need * 100) + '% ของเครื่องที่ต้องตรวจ' : 'ไม่มีเครื่องที่ต้องตรวจ')}${tile('ยังไม่ตรวจ', c.todo, 'เครื่อง')}${tile('พบ NG', c.ng, 'เครื่อง', c.ng ? 'bad-t' : '')}${tile('ไม่นับวันนี้', c.idle + c.down, `ไม่ใช้เครื่อง ${c.idle} · หยุดซ่อม ${c.down}`)}</div>
    ${left.length ? `<h3 class="sec">เครื่องที่ยังไม่ตรวจ</h3><div class="ck-left">${left.slice(0, 20).map(m => `<button class="btn ghost sm" data-ck="${esc(m.machine_no)}" title="${esc(m.machine_name || '')}">${esc(m.machine_no)}</button>`).join('')}${left.length > 20 ? `<button class="btn ghost sm" data-tabgo="ck:today">และอีก ${left.length - 20} เครื่อง</button>` : ''}</div>` : ''}</section>`;
  const w = ckNgWait(ms), wn = w.filter(x => !x.job).length;
  const s2 = `<section class="box dash-sec"><div class="dash-h"><h2>NG ที่ยังไม่แจ้งซ่อม (${wn})</h2><span class="sub">ผลตรวจล่าสุดยังเป็น NG ใน 30 วัน</span></div>${wn ? '' : '<div class="empty">ไม่มี NG ที่ยังไม่แจ้งซ่อม</div>'}${w.length ? `<div class="ck-ngs">${w.map(({ m, r, job }, i) => (i === wn ? `<h3 class="sec">NG ที่เครื่องมีใบงานเปิดอยู่ก่อนแล้ว (${w.length - wn})</h3>` : '') + `<div class="ck-ngr"><div><b class="mono">${esc(m.machine_no)}</b> ${esc(m.machine_name || '')}<span class="bad-t">${esc(r.results.filter(x => !x.ok).map(x => x.t + (x.note ? ' — ' + x.note : '')).join(' / '))}</span><small class="sub">ตรวจ ${dmy(r.run_date)} · ${esc(ckWho(r))}${job ? ` · ดูว่าเป็นเรื่องเดียวกับใบงานเดิมไหม ถ้าไม่ใช่ ให้แจ้งซ่อมใหม่` : ''}</small></div><div class="btns">${job ? `<button class="btn ghost sm" data-open="${esc(job.id)}">${esc(job.id)}</button>` : ''}<button class="btn ghost sm" data-ckview="${r.id}">ดูผล</button>${canReport() ? `<button class="btn ${job ? 'ghost' : ''} sm" data-ckjob="${r.id}">แจ้งซ่อม</button>` : ''}</div></div>`).join('')}</div>` : ''}</section>`;
  const st = new Map(ms.map(m => [m.machine_no, { ...ckPct([m], days), ng: days.filter(d => ckCell(m, d) === 'ng').length }])), g = m => st.get(m.machine_no), so = S.ckS || 'miss';
  const rows = ms.slice().sort((a, b) => (so === 'miss' ? g(b).miss - g(a).miss : so === 'ng' ? g(b).ng - g(a).ng : 0) || a.machine_no.localeCompare(b.machine_no));
  const cell = (m, d) => { const k = ckCell(m, d), r = ckIx().run.get(m.machine_no + '|' + d), t = `${m.machine_no} · ${dmy(d)} · ${CKC[k][1]}${k === 'ng' ? ` ${r.ng_count} ข้อ` : ''}`, tx = k === 'ng' ? r.ng_count : CKC[k][0], act = r ? `data-ckview="${r.id}"` : back && ['miss', 'todo', 'idle'].includes(k) ? `data-idle="${esc(m.machine_no)}" data-idd="${d}"` : '';
    return `<td>${act ? `<button class="cq c-${k}" ${act} title="${esc(t)}" aria-label="${esc(t)}">${tx}</button>` : `<span class="cq c-${k}" title="${esc(t)}"><span class="sr">${esc(CKC[k][1])}</span>${tx}</span>`}</td>`; };
  const dow = d => new Date(d + 'T00:00:00').getDay();
  const s3 = `<section class="box dash-sec"><div class="dash-h"><h2>เครื่อง × วัน · 30 วัน</h2><label class="ck-so"><span class="sub">เรียงตาม</span> <select class="inp" id="ckSo">${[['miss', 'ขาดตรวจบ่อย'], ['ng', 'NG บ่อย'], ['no', 'เลขเครื่อง']].map(([k, l]) => `<option value="${k}" ${so === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="ck-lg">${['ok', 'ng', 'miss', 'todo', 'idle', 'down'].map(k => `<span><i class="cq c-${k}">${k === 'ng' ? '1' : CKC[k][0]}</i>${k === 'ng' ? 'พบ NG (จำนวนข้อ)' : CKC[k][1]}</span>`).join('')}</div>
    <div class="ck-mx" id="ckMx"><table><thead><tr><th class="cm-n">เครื่อง</th>${days.map(d => `<th class="${[0, 6].includes(dow(d)) ? 'we' : ''}">${back ? `<button data-iday="${d}" title="${dmy(d)} · กดเพื่อทำเครื่องหมายไม่ใช้เครื่องทั้งวัน (วันหยุด)">` : `<span title="${dmy(d)}">`}<small>${['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'][dow(d)]}</small>${+d.slice(8)}${back ? '</button>' : '</span>'}</th>`).join('')}<th class="cm-p">ตรวจครบ</th></tr></thead><tbody>${rows.map(m => `<tr><th class="cm-n"><a href="?m=${encodeURIComponent(m.machine_no)}" class="folio" data-scan="${esc(m.machine_no)}">${esc(m.machine_no)}</a><small>${esc(m.machine_name || '')}</small></th>${days.map(d => cell(m, d)).join('')}<td class="cm-p">${g(m).pct == null ? '-' : g(m).pct + '%'}</td></tr>`).join('')}</tbody></table></div>
    <p class="sub">กดช่องเพื่อดูผลตรวจ${back ? ' · กดช่องที่ไม่ได้ตรวจ หรือกดวันที่ด้านบน เพื่อทำเครื่องหมายไม่ใช้เครื่อง (เช่น วันหยุด)' : ''}</p></section>`;
  const it = new Map(), nos = new Set(ms.map(m => m.machine_no));
  (D.ckRuns || []).filter(r => nos.has(r.machine_no) && r.run_date >= days[0]).forEach(r => (r.results || []).forEach(x => { const k = r.machine_no + '|' + x.t, o = it.get(k) || { no: r.machine_no, t: x.t, n: 0, of: 0 }; o.of++; if (!x.ok) { o.n++; o.last ||= r; } it.set(k, o); }));
  const top = [...it.values()].filter(o => o.n).sort((a, b) => b.n - a.n || b.n / b.of - a.n / a.of).slice(0, 10), tm = Math.max(1, ...top.map(o => o.n));
  const s4 = `<section class="box dash-sec"><div class="dash-h"><h2>ข้อที่ NG บ่อย</h2><span class="sub">30 วัน · 10 อันดับแรก</span></div>${top.length ? top.map(o => `<button class="ck-top" data-ckview="${o.last.id}" title="ดูผลตรวจครั้งล่าสุดที่ NG"><span><b class="mono">${esc(o.no)}</b> ${esc(o.t)}</span><i><u style="width:${o.n / tm * 100}%"></u></i><small><b>${o.n}</b> จาก ${o.of} ครั้ง</small></button>`).join('') : '<div class="empty">ไม่พบ NG ใน 30 วัน</div>'}</section>`;
  const mon = ckPeriod('w'), wk = Array.from({ length: 8 }, (_, i) => { const a = ckAdd(mon, (i - 7) * 7); return { a, days: Array.from({ length: 7 }, (_, j) => ckAdd(a, j)).filter(d => d <= td) }; });
  const tot = wk.map(x => ckPct(ms, x.days)), lab = x => `${+x.a.slice(8)}/${+x.a.slice(5, 7)}`;
  const s5 = `<section class="box dash-sec"><div class="dash-h"><h2>% การตรวจครบ รายสัปดาห์</h2><span class="sub">8 สัปดาห์ · วันที่ = วันจันทร์</span></div>
    ${tot.some(x => x.pct != null) ? `<div class="ck-wk" role="img" aria-label="${esc(wk.map((x, i) => lab(x) + ' ' + (tot[i].pct == null ? 'ไม่มีข้อมูล' : tot[i].pct + '%')).join(' · '))}">${wk.map((x, i) => `<div title="สัปดาห์ ${dmy(x.a)} · ตรวจ ${tot[i].ok} · ไม่ได้ตรวจ ${tot[i].miss}"><b>${tot[i].pct == null ? '-' : tot[i].pct + '%'}</b><i style="height:${tot[i].pct == null ? 0 : Math.max(2, tot[i].pct)}px"></i><small>${lab(x)}</small></div>`).join('')}</div>
    <div class="tbl-wrap ck-wt"><table><thead><tr><th>ประเภท</th>${wk.map(x => `<th class="n">${lab(x)}</th>`).join('')}</tr></thead><tbody>${types.filter(t => !S.ckT || t === S.ckT).map(t => { const tm2 = all.filter(m => (m.machine_type || 'อื่นๆ') === t); return `<tr><td>${esc(t)} <span class="sub">${tm2.length}</span></td>${wk.map(x => { const v = ckPct(tm2, x.days).pct; return `<td class="n">${v == null ? '-' : v + '%'}</td>`; }).join('')}</tr>`; }).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีข้อมูล</div>'}
    <p class="sub">ไม่นับวันที่แจ้งไม่ใช้เครื่อง วันที่เครื่องหยุดซ่อม และเครื่องที่ยังไม่ตรวจวันนี้</p></section>`;
  return `${types.length > 1 ? `<div class="fbar"><div class="fchips">${[['', 'ทุกประเภท'], ...types.map(t => [t, t])].map(([k, l]) => `<button class="chip ${(S.ckT || '') === k ? 'on' : ''}" data-ckt="${esc(k)}">${esc(l)} <span class="sub">${k ? all.filter(m => (m.machine_type || 'อื่นๆ') === k).length : all.length}</span></button>`).join('')}</div></div>` : ''}${s1}${s2}${s3}<div class="dash-2">${s4}${s5}</div>`;
}
// บรรทัดสรุปในหน้าภาพรวม
function ckDash(list) {
  if (!D.hasChecklist) return ''; const ms = list.filter(m => ckOf(m)); if (!ms.length) return '';
  const td = todayIso(), ks = ms.map(m => ckCell(m, td)), n = k => ks.filter(x => x === k).length, done = n('ok') + n('ng'), p = ckPct(ms, ckBack(7)).pct, w = ckNgWait(ms).filter(x => !x.job).length;
  return `<section class="box dash-sec ck-dl"><h2>ตรวจเครื่องประจำวัน</h2><span>วันนี้ <b>${done} / ${done + n('todo')}</b></span><span>พบ NG <b class="${n('ng') ? 'bad-t' : ''}">${n('ng')}</b></span><span>NG ยังไม่แจ้งซ่อม <b class="${w ? 'bad-t' : ''}">${w}</b></span><span>ตรวจครบ 7 วัน <b>${p == null ? '-' : p + '%'}</b></span><button class="btn ghost sm" data-nav="checks" data-navtab="ck:sum">ดูสรุป</button></section>`;
}
async function ckExport(back) {
  try {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - back);
    const from = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`, e = new Date(d); e.setMonth(e.getMonth() + 1); const to = `${e.getFullYear()}-${pad(e.getMonth() + 1)}-01`;
    const { data, error } = await pageAll('checklist_runs', q => q.gte('run_date', from).lt('run_date', to));
    if (error) throw error; data.sort((a, b) => byAt('run_date')(a, b) || a.id - b.id); if (!data.length) return toast('ไม่มีผลตรวจในเดือนนี้');
    const sum = data.map(r => ({ 'วันที่': r.run_date, 'เวลา': hhmm(r.created_at), 'Machine number': r.machine_no, 'ชื่อเครื่อง': M(r.machine_no).machine_name || '', 'แบบฟอร์ม': r.template_name || '', 'ผู้ตรวจ': ckWho(r), 'NG (ข้อ)': r.ng_count, 'หมายเหตุ': r.note || '' }));
    const det = data.flatMap(r => (r.results || []).map((x, i) => ({ 'วันที่': r.run_date, 'Machine number': r.machine_no, 'ข้อ': i + 1, 'หัวข้อ': x.t, 'ผล': x.ok ? 'OK' : 'NG', 'ค่าที่วัด': x.k === 'num' ? x.v : '', 'หน่วย': x.u || '', 'อาการ (NG)': x.note || '', 'ผู้ตรวจ': ckWho(r) })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sum), 'สรุปรายวัน'); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(det), 'รายละเอียดทุกข้อ');
    XLSX.writeFile(wb, `CAPD-Checklist-${from.slice(0, 7)}.xlsx`);
  } catch (e) { fail(e); }
}
function ckTplEdit(id) {
  const t = id ? ckTpl(id) : { id: '', name: '', items: [{ t: '', k: 'ok' }] }; if (!t) return;
  if (!isAdmin()) return modal(`<div class="h-row" style="margin:0 0 4px"><h2 style="margin:0;flex:1">${esc(t.name)}</h2><button class="btn ghost" data-close>ปิด</button></div><ol class="ck-list ro">${t.items.map(i => `<li class="ck-it"><div class="ck-q">${esc(i.t)}</div><div class="ck-a sub">${i.k === 'num' ? `${i.min ?? '…'} – ${i.max ?? '…'} ${esc(i.u || '')}` : 'OK / NG'}${CKF[i.f] ? ' · ' + CKF[i.f] : ''}</div></li>`).join('')}</ol>`, 'wide');
  const items = JSON.parse(JSON.stringify(t.items || []));
  const row = (it, i) => `<div class="ckt-row"><span class="ckt-n">${i + 1}</span><input class="inp ckt-t" data-i="${i}" value="${esc(it.t)}" placeholder="หัวข้อที่ตรวจ" aria-label="หัวข้อที่ ${i + 1}">
    <select class="inp ckt-k" data-i="${i}" aria-label="ชนิดคำตอบข้อ ${i + 1}"><option value="ok" ${it.k !== 'num' ? 'selected' : ''}>OK / NG</option><option value="num" ${it.k === 'num' ? 'selected' : ''}>ตัวเลข</option></select>
    <select class="inp ckt-f" data-i="${i}" aria-label="ความถี่ข้อ ${i + 1}"><option value="">ทุกครั้ง</option><option value="w" ${it.f === 'w' ? 'selected' : ''}>สัปดาห์ละครั้ง</option><option value="m" ${it.f === 'm' ? 'selected' : ''}>เดือนละครั้ง</option></select>
    ${it.k === 'num' ? `<input class="inp ckt-u" data-i="${i}" value="${esc(it.u || '')}" placeholder="หน่วย" aria-label="หน่วย"><input class="inp ckt-min" data-i="${i}" type="number" step="any" value="${it.min ?? ''}" placeholder="ต่ำสุด" aria-label="ค่าต่ำสุด"><input class="inp ckt-max" data-i="${i}" type="number" step="any" value="${it.max ?? ''}" placeholder="สูงสุด" aria-label="ค่าสูงสุด">` : ''}
    <span class="ckt-btns"><button class="iconbtn ghosty" data-cku="${i}" aria-label="เลื่อนขึ้น">↑</button><button class="iconbtn ghosty" data-ckd="${i}" aria-label="เลื่อนลง">↓</button><button class="iconbtn ghosty bad-t" data-ckr="${i}" aria-label="ลบข้อนี้">×</button></span></div>`;
  modal(`<div class="h-row" style="margin:0 0 4px"><h2 style="margin:0;flex:1">${id ? 'แก้ไขแบบฟอร์มตรวจ' : 'แบบฟอร์มตรวจใหม่'}</h2><button class="btn ghost" data-close>ยกเลิก</button></div>
    <div class="field"><label for="cktName">ชื่อแบบฟอร์ม</label><input id="cktName" class="inp" value="${esc(t.name)}" placeholder="เช่น เครื่องจักรผลิต"></div>
    <h3 class="sec">หัวข้อที่ตรวจ</h3><p class="sub" style="margin-top:0">ตัวเลข: ใส่ค่าต่ำสุด / สูงสุด ถ้าวัดได้นอกช่วงนี้ ระบบบันทึกเป็น NG ให้เอง · สัปดาห์ละ / เดือนละครั้ง: ขึ้นให้ตรวจเฉพาะครั้งแรกของสัปดาห์ (เริ่มวันจันทร์) / ของเดือน</p>
    <div id="cktRows"></div><button class="btn ghost sm" id="cktAdd">+ เพิ่มหัวข้อ</button>
    <h3 class="sec">เครื่องที่ต้องตรวจด้วยแบบฟอร์มนี้ <span class="sub" id="cktN"></span></h3>
    <label class="sr" for="cktQ">ค้นหาเครื่อง</label><input id="cktQ" class="search" placeholder="ค้นหาเครื่อง">
    <div class="ckt-ms" id="cktMs">${D.machines.filter(m => m.status !== 'Inactive').map(m => { const o = m.checklist_template && m.checklist_template !== id ? ckTpl(m.checklist_template) : null; return `<label data-q="${ckQ(m)}"><input type="checkbox" value="${esc(m.machine_no)}" ${id && m.checklist_template === id ? 'checked' : ''}> <b class="mono">${esc(m.machine_no)}</b> ${esc(m.machine_name || '')}${o ? ` <span class="sub">(ตอนนี้ใช้: ${esc(o.name)})</span>` : ''}</label>`; }).join('')}</div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="cktSave">บันทึก</button>${id ? `<button class="btn ghost" data-ckfx="${esc(id)}">Export แบบฟอร์มนี้ (Excel)</button><button class="btn ghost bad-t" id="cktDel">ลบแบบฟอร์ม</button>` : ''}</div>`, 'wide');
  $$('#modal [data-ckfx]').forEach(b => b.onclick = () => ckTplExport(b.dataset.ckfx));
  const num = v => v === '' || v == null ? null : Number(v);
  const sync = () => {
    $$('.ckt-t').forEach(e => items[e.dataset.i].t = e.value); $$('.ckt-k').forEach(e => items[e.dataset.i].k = e.value); $$('.ckt-f').forEach(e => items[e.dataset.i].f = e.value || undefined);
    $$('.ckt-u').forEach(e => items[e.dataset.i].u = e.value); $$('.ckt-min').forEach(e => items[e.dataset.i].min = num(e.value)); $$('.ckt-max').forEach(e => items[e.dataset.i].max = num(e.value));
  };
  const draw = () => {
    $('#cktRows').innerHTML = items.map(row).join('');
    $$('.ckt-k').forEach(e => e.onchange = () => { sync(); draw(); });
    $$('[data-cku]').forEach(b => b.onclick = () => { sync(); const i = +b.dataset.cku; if (i > 0) [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); });
    $$('[data-ckd]').forEach(b => b.onclick = () => { sync(); const i = +b.dataset.ckd; if (i < items.length - 1) [items[i + 1], items[i]] = [items[i], items[i + 1]]; draw(); });
    $$('[data-ckr]').forEach(b => b.onclick = () => { sync(); items.splice(+b.dataset.ckr, 1); draw(); });
  };
  const cnt = () => { $('#cktN').textContent = `(เลือกแล้ว ${[...$$('#cktMs input:checked')].length} เครื่อง)`; };
  draw(); cnt();
  $('#cktAdd').onclick = () => { sync(); items.push({ t: '', k: 'ok' }); draw(); [...$$('.ckt-t')].pop().focus(); };
  $('#cktMs').onchange = cnt;
  $('#cktQ').oninput = e => { const k = e.target.value.trim().toLowerCase(); $$('#cktMs label').forEach(l => l.hidden = !seek(l.dataset.q, k)); };
  $('#cktSave').onclick = async () => {
    sync();
    const name = $('#cktName').value.trim(), its = items.filter(i => (i.t || '').trim()).map(i => Object.assign(i.k === 'num' ? { t: i.t.trim(), k: 'num', u: (i.u || '').trim(), min: i.min ?? null, max: i.max ?? null } : { t: i.t.trim(), k: 'ok' }, CKF[i.f] ? { f: i.f } : {}));
    if (!name) return toast('ใส่ชื่อแบบฟอร์ม'); if (!its.length) return toast('ใส่หัวข้ออย่างน้อย 1 ข้อ');
    if (!its.some(i => !i.f)) return toast('ต้องมีหัวข้อที่ตรวจทุกครั้งอย่างน้อย 1 ข้อ');
    if (new Set(its.map(i => i.t)).size < its.length) return toast('มีหัวข้อชื่อซ้ำกัน');
    const bad = its.find(i => i.k === 'num' && i.min != null && i.max != null && i.min > i.max); if (bad) return toast(`“${bad.t}”: ค่าต่ำสุดมากกว่าค่าสูงสุด`);
    const tid = id || 'tpl-' + Date.now().toString(36), chosen = new Set([...$$('#cktMs input:checked')].map(c => c.value));
    $('#cktSave').disabled = true;
    try {
      const { error } = await sb.from('checklist_templates').upsert({ id: tid, name, items: its }); if (error) throw error;
      for (const m of D.machines) {
        const want = chosen.has(m.machine_no) ? tid : (m.checklist_template === tid ? null : undefined);
        if (want === undefined || want === m.checklist_template) continue;
        const r = await sb.from('machines').update({ checklist_template: want }).eq('machine_no', m.machine_no); if (r.error) throw r.error;
      }
      closeModal(); toast('บันทึกแบบฟอร์มแล้ว · ใช้กับ ' + chosen.size + ' เครื่อง'); reload();
    } catch (e) { $('#cktSave').disabled = false; fail(e); }
  };
  $('#cktDel') && ($('#cktDel').onclick = async e => {
    const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันลบ? (เครื่องที่ใช้อยู่จะไม่มีแบบฟอร์ม)'; return; }
    try {
      for (const m of D.machines.filter(x => x.checklist_template === id)) { const r = await sb.from('machines').update({ checklist_template: null }).eq('machine_no', m.machine_no); if (r.error) throw r.error; }
      const { error } = await sb.from('checklist_templates').delete().eq('id', id); if (error) throw error;
      closeModal(); toast('ลบแบบฟอร์มแล้ว'); reload();
    } catch (x) { fail(x); }
  });
}
// หน้าหลักของผู้ใช้เครื่อง: สแกน QR หรือเลือกเครื่องจากรายการ
function opHome() {
  const ms = ckMachines().sort((a, b) => (!!ckToday(a.machine_no)) - (!!ckToday(b.machine_no)) || a.machine_no.localeCompare(b.machine_no));
  const done = ms.filter(m => ckToday(m.machine_no)).length, mine = (D.ckRuns || []).filter(r => r.actor === S.me.email && r.run_date === todayIso()).length;
  return `<div class="hello"><h1>สวัสดี, ${esc(String(S.me.full_name || S.me.email).split(' ')[0])}</h1><span class="sub">ผู้ใช้เครื่อง · วันนี้คุณตรวจแล้ว ${mine} เครื่อง</span></div>
    <button class="ck-scan" data-scanqr>${IC.qr}<span><b>สแกน QR ที่เครื่อง</b><small>เพื่อตรวจก่อนใช้งาน หรือแจ้งซ่อม</small></span></button>
    ${confirmHome()}
    <button class="btn ghost op-map" data-nav="new">${IC.new}<span>แจ้งซ่อม (เครื่องเสีย / ผิดปกติ)</span></button>
    ${(() => { const mine = D.requests.filter(q => q.reporter === S.me.email).slice(0, 5); return mine.length ? `<h3 class="sec">แจ้งซ่อมของฉัน</h3><div class="ck-mlist">${mine.map(q => `<button class="ck-m" data-open="${esc(q.id)}"><span class="ck-mn"><b class="mono">${esc(q.id)}</b> ${esc(q.machine_no || '')}<small>${esc(String(q.symptom || '').slice(0, 60))}</small></span>${pill(q.status)}</button>`).join('')}</div>` : ''; })()}
    ${opsHome()}
    ${D.hasMap && D.plans.length ? `<button class="btn ghost op-map" data-nav="map">${IC.map}<span>ดูแผนผัง: เครื่องไหนยังไม่ได้ตรวจ</span></button>` : ''}
    <h3 class="sec">เครื่องที่ต้องตรวจวันนี้ <span class="sub">ตรวจแล้ว ${done} / ${ckNeedToday().length}</span></h3>
    ${ms.length ? `<div class="fbar"><label class="sr" for="ckq">ค้นหาเครื่อง</label><input id="ckq" class="search" placeholder="ค้นหาเครื่อง" value="${esc(S.ckq || '')}"></div>
    <div class="ck-mlist">${ms.map(m => { const r = ckToday(m.machine_no); return `<button class="ck-m" data-q="${ckQ(m)}" ${r ? `data-ckview="${r.id}"` : `data-ck="${esc(m.machine_no)}"`}><span class="ck-mn"><b class="mono">${esc(m.machine_no)}</b> ${esc(m.machine_name || '')}<small>${esc(m.location || '')}${r ? ` · ${esc(ckWho(r))} ${hhmm(r.created_at)} น.` : ''}</small></span>${ckStat(m)}</button>`; }).join('')}</div>` : '<div class="empty">ยังไม่มีเครื่องที่ต้องตรวจ · แจ้งผู้ดูแลระบบให้เลือกเครื่องในแบบฟอร์มตรวจ</div>'}`;
}
function opScan(m) {
  const ph = (D.mphotos || []).filter(x => x.machine_no === m.machine_no).sort((a, b) => (b.is_main ? 1 : 0) - (a.is_main ? 1 : 0))[0];
  return `<div class="h-row"><h1>${esc(m.machine_no)} · ${esc(m.machine_name || '')}</h1><span class="sp"></span><button class="btn ghost" data-newfor="${esc(m.machine_no)}">${IC.new}<span>แจ้งซ่อมเครื่องนี้</span></button></div>
    ${calBanBox(m)}
    ${stateCard(m)}
    ${wiBtns(m)}
    ${guideCard(m)}${crewCard(m)}${bookCard(m)}
    ${ph ? `<div class="minfo-ph op-ph">${imgTag(ph.path, 'รูปเครื่อง ' + m.machine_no)}</div>` : ''}
    <div class="mcard">${[['Location', m.location], ['Type', m.machine_type], ['Model', m.model]].filter(x => x[1]).map(([k, v]) => `<div><span>${k}</span>${esc(v)}</div>`).join('')}</div>
    ${ckOf(m) && m.status !== 'Inactive' ? ckCard(m) + `<h3 class="sec">ผลตรวจย้อนหลัง</h3>${ckHistory(m.machine_no)}` : '<div class="empty">เครื่องนี้ไม่ต้องตรวจก่อนใช้งานประจำวัน</div>'}`;
}

/* ---------- คู่มือแก้เองเบื้องต้น: อาการ → ขั้นตอนพร้อมรูป / ห้ามแก้เอง ---------- */
const canGuide = () => is('foreman_day', 'admin');       // เผยแพร่ได้ · คนอื่นส่งร่าง
const guideHit = (g, m) => (g.machines || []).length ? g.machines.includes(m.machine_no) : !g.mtype || g.mtype === m.machine_type;
const guidesOf = m => (D.guides || []).filter(g => g.status === 'published' && guideHit(g, m)).sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
const guideScope = g => (g.machines || []).length ? g.machines.join(', ') : g.mtype || 'ทุกเครื่อง';
const guidePill = g => g.kind === 'stop' ? '<span class="pill s-rej">ห้ามแก้เอง</span>' : '<span class="pill s-confirm">แก้เองได้</span>';
const guideList = (gs, no) => `<b class="gd-h">เครื่องมีปัญหา? เลือกอาการ</b><div class="gd-list">${gs.map(g => `<button type="button" class="gd-b" data-guide="${esc(g.id)}" data-gm="${esc(no || '')}"><span>${esc(g.title)}</span>${guidePill(g)}</button>`).join('')}</div>`;
const guideCard = m => { const gs = guidesOf(m); return gs.length ? `<section class="box" id="mGuides">${guideList(gs, m.machine_no)}</section>` : ''; };
function nGuides() { const mh = M($('#nMachine').value); $('#nHints').innerHTML = mh.machine_no ? contractBox(mh) + repeatBox(mh) : ''; const el = $('#nGuides'), m = M($('#nMachine').value), gs = m.machine_no ? guidesOf(m) : []; el.innerHTML = gs.length ? `<div class="box" style="margin:0">${guideList(gs, m.machine_no)}</div>` : ''; }
document.addEventListener('click', e => { const b = e.target.closest('[data-guide]'); if (b) guideView(b.dataset.guide, b.dataset.gm); });
function guideView(id, no) {
  const g = D.guides.find(x => String(x.id) === String(id)); if (!g) return;
  const stop = g.kind === 'stop', live = g.status === 'published' && no;
  modal(`<div class="h-row" style="margin:0 0 6px"><h2 style="margin:0;flex:1">${esc(g.title)}</h2><button class="btn ghost" data-close>ปิด</button></div>
    ${stop ? '<div class="ban" role="alert"><b>ห้ามแก้เอง</b><span>ทำตามขั้นตอนด้านล่าง แล้วแจ้งซ่อม</span></div>' : ''}${g.warn ? `<div class="gd-warn"><b>ข้อควรระวัง</b> ${esc(g.warn)}</div>` : ''}
    <ol class="gd-steps">${g.steps.map((s, i) => `<li><span>${esc(s.t)}</span>${s.img ? imgTag(s.img, 'รูปขั้นตอนที่ ' + (i + 1)) : ''}</li>`).join('')}</ol>
    ${live ? `<div class="btns gd-act">${stop ? (S.me || QC_F ? '<button class="btn" data-gr="report">แจ้งซ่อม</button>' : '') : `<button class="btn ok" data-gr="ok">แก้หายแล้ว</button><button class="btn" data-gr="no">${S.me || QC_F ? 'ไม่หาย · แจ้งซ่อม' : 'ไม่หาย'}</button>`}</div>${S.me ? '' : '<p class="sub" id="gdMsg">ถ้าไม่หายหรือไม่แน่ใจ ให้หยุดเครื่องแล้วแจ้งหัวหน้างาน</p>'}` : ''}`, 'wide');
  $$('#modal [data-gr]').forEach(b => b.onclick = async () => {
    const r = b.dataset.gr; $$('#modal [data-gr]').forEach(x => x.disabled = true);
    if (r !== 'report') { try { await sb.rpc('guide_vote', { p_id: g.id, p_ok: r === 'ok', p_key: QC_KEY || null }); } catch (x) { /* ตัวนับไม่กระทบการแจ้งซ่อม */ } }
    if (!S.me) { if (r !== 'ok' && QC_F) { closeModal(); return qcReport(QC_F, g.title + (r === 'no' ? ' (ทำตามคู่มือแล้วไม่หาย)' : '')); } $('.gd-act').remove(); $('#gdMsg').textContent = r === 'ok' ? 'บันทึกแล้ว ใช้งานเครื่องต่อได้' : 'หยุดใช้เครื่อง แล้วแจ้งหัวหน้างานทันที'; return; }
    closeModal();
    if (r === 'ok' && (isOp() || !canCreate())) return toast('บันทึกแล้ว ขอบคุณครับ');
    if (!canReport()) return toast('บทบาทนี้เปิดใบงานไม่ได้ แจ้ง Foreman Shift');
    const did = g.steps.map((s, i) => `${i + 1}. ${s.t}`).join(' ');
    S.prefill = no; S.prefillSym = g.title; S.prefillFirst = r === 'no' ? 'ทำตามคู่มือแล้วไม่หาย: ' + did : null; S.prefillFix = r === 'ok' ? 'ทำตามคู่มือ: ' + did : null;
    S.view = 'new'; render(); window.scrollTo(0, 0);
    toast(r === 'ok' ? 'กรอกวิธีแก้ให้แล้ว เลือกความเร่งด่วนแล้วบันทึกเป็นประวัติ' : 'กรอกอาการให้แล้ว ตรวจและส่งได้เลย');
  });
}
function guidePage() {
  if (!D.hasGuides) return '<div class="empty">ยังไม่ได้เปิดใช้ · ผู้ดูแลระบบรัน supabase/install.sql ใน Supabase</div>';
  const k = (S.guideQ || '').toLowerCase(), mine = g => canGuide() || (g.status === 'draft' && g.created_by === S.me.email);
  const rows = D.guides.filter(g => seek([g.title, guideScope(g), ...g.steps.map(s => s.t)].join(' '), k)).sort((a, b) => a.status.localeCompare(b.status) || a.title.localeCompare(b.title));
  const src = D.requests.filter(q => q.status === 'closed' && q.job_type === 'self_fix' && q.fix_detail && !/^ทำตามคู่มือ/.test(q.fix_detail) && !D.guides.some(g => g.source_request === q.id)).slice(0, 10);
  return `<div class="h-row"><h1>คู่มือแก้เอง</h1><span class="sp"></span><button class="btn" id="gdAdd">${canGuide() ? '+ เพิ่มคู่มือ' : '+ เสนอคู่มือ'}</button></div>
    <p class="sub">ผู้ใช้เห็นคู่มือเมื่อสแกน QR ที่เครื่อง และตอนแจ้งซ่อม · Foreman Day หรือผู้ดูแลระบบเป็นผู้เผยแพร่</p>
    <input id="gdQ" class="inp search" type="search" placeholder="ค้นหาอาการ / เครื่อง / วิธีแก้" value="${esc(S.guideQ || '')}" aria-label="ค้นหาคู่มือ" style="margin-bottom:10px">
    ${rows.length ? `<div class="gd-rows">${rows.map(g => `<div class="box gd-r"><div><b>${esc(g.title)}</b> ${guidePill(g)}${g.status === 'draft' ? ' <span class="pill s-wait">ร่าง · รอเผยแพร่</span>' : ''}<div class="sub">${esc(guideScope(g))} · ${g.steps.length} ขั้นตอน${g.kind === 'fix' && g.status === 'published' ? ` · หาย ${g.ok_count} · ไม่หาย ${g.no_count}` : ''} · โดย ${esc(nm(g.created_by))}</div></div>
      <div class="btns"><button class="btn ghost sm" data-guide="${esc(g.id)}">ดู</button>${mine(g) ? `<button class="btn ghost sm" data-gdedit="${esc(g.id)}">${g.status === 'draft' && canGuide() ? 'ตรวจและเผยแพร่' : 'แก้ไข'}</button>` : ''}</div></div>`).join('')}</div>` : `<div class="empty">${k ? 'ไม่พบคู่มือที่ค้นหา' : 'ยังไม่มีคู่มือ เริ่มจากอาการที่เจอบ่อย'}</div>`}
    ${src.length ? `<h3 class="sec">ทำจากงานที่เคยแก้เอง (${src.length})</h3><div class="gd-rows">${src.map(q => `<div class="box gd-r"><div><b>${esc(q.symptom)}</b><div class="sub">${esc(q.machine_no || '-')} · ${esc(q.id)} · วิธีแก้: ${esc(q.fix_detail)}</div></div><div class="btns"><button class="btn ghost sm" data-guidejob="${esc(q.id)}">ทำเป็นคู่มือ</button></div></div>`).join('')}</div>` : ''}`;
}
const guideFromJob = id => { const q = D.requests.find(x => x.id === id); if (q) guideForm(null, { title: String(q.symptom || '').slice(0, 150), machines: q.machine_no ? [q.machine_no] : [], steps: [{ t: q.fix_detail || '' }], source_request: q.id }); };
function guideForm(id, init) {
  const g = id ? D.guides.find(x => String(x.id) === String(id)) : { kind: 'fix', steps: [{ t: '' }], machines: [], ...(init || {}) }; if (!g) return;
  const scope = (g.machines || []).length ? 'm' : g.mtype ? 't' : id ? 'a' : 'm', types = [...new Set(D.machines.map(m => m.machine_type).filter(Boolean))];
  const stepRow = s => `<li class="gd-e" data-img="${esc(s.img || '')}"><textarea class="inp" rows="2" aria-label="ขั้นตอน" placeholder="เช่น ปิดสวิตช์หลัก รอ 1 นาที">${esc(s.t || '')}</textarea><div class="gd-er">${s.img ? imgTag(s.img, 'รูปเดิม') : ''}<label class="btn ghost sm">${s.img ? 'เปลี่ยนรูป' : '+ รูป'}<input type="file" accept="image/*" hidden></label><span class="sub gd-fn"></span><button type="button" class="attx" data-gdup aria-label="เลื่อนขึ้น">↑</button><button type="button" class="attx" data-gdx aria-label="ลบขั้นตอน">×</button></div></li>`;
  modal(`<div class="h-row" style="margin:0 0 8px"><h2 style="margin:0;flex:1">${id ? 'แก้ไขคู่มือ' : canGuide() ? 'เพิ่มคู่มือ' : 'เสนอคู่มือ'}</h2><button class="btn ghost" data-close>ปิด</button></div>
    ${g.source_request ? `<p class="sub">ดึงมาจาก ${esc(g.source_request)} · แยกวิธีแก้เป็นข้อ ๆ ให้คนที่ไม่เคยทำเข้าใจได้</p>` : ''}
    <div class="form"><div class="field full"><label for="gdT">อาการที่ผู้ใช้เห็น *</label><input id="gdT" class="inp" maxlength="150" value="${esc(g.title || '')}" placeholder="เช่น เครื่องเปิดไม่ติด"></div>
    <div class="field"><label for="gdK">ประเภท</label><select id="gdK" class="inp"><option value="fix">แก้เองได้</option><option value="stop" ${g.kind === 'stop' ? 'selected' : ''}>ห้ามแก้เอง · ให้แจ้งซ่อม</option></select></div>
    <div class="field"><label for="gdS">ใช้กับ</label><select id="gdS" class="inp">${[['m', 'เฉพาะเครื่องที่เลือก'], ['t', 'ทุกเครื่องในประเภท'], ['a', 'ทุกเครื่อง']].map(([k, l]) => `<option value="${k}" ${k === scope ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field full" id="gdTy"><label for="gdMt">ประเภทเครื่อง</label><select id="gdMt" class="inp">${types.map(t => `<option ${t === g.mtype ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
    <div class="field full" id="gdMs"><label for="gdMq">เครื่อง (เลือกได้หลายเครื่อง)</label><input id="gdMq" class="inp" type="search" placeholder="ค้นหาเลขเครื่อง / ชื่อ"><div class="gd-ms">${D.machines.filter(m => m.status !== 'Inactive' || g.machines.includes(m.machine_no)).map(m => `<label><input type="checkbox" value="${esc(m.machine_no)}" ${g.machines.includes(m.machine_no) ? 'checked' : ''}> <b>${esc(m.machine_no)}</b> ${esc(m.machine_name || '')}</label>`).join('')}</div></div>
    <div class="field full"><label for="gdW">ข้อควรระวัง</label><input id="gdW" class="inp" value="${esc(g.warn || '')}" placeholder="เช่น ปิดไฟก่อนเปิดฝาครอบ · บริเวณนี้ร้อน"></div></div>
    <p class="cr-h">ขั้นตอน *</p><ol class="gd-es" id="gdSt">${g.steps.map(stepRow).join('')}</ol><button type="button" class="btn ghost sm" id="gdPlus">+ เพิ่มขั้นตอน</button>
    <div class="btns" style="margin-top:14px">${canGuide() ? `<button class="btn" data-gdsave="published">${g.status === 'published' ? 'บันทึก' : 'บันทึกและเผยแพร่'}</button><button class="btn ghost" data-gdsave="draft">${g.status === 'published' ? 'เลิกเผยแพร่ (เก็บเป็นร่าง)' : 'บันทึกร่าง'}</button>` : '<button class="btn" data-gdsave="draft">ส่งให้ Foreman Day ตรวจ</button>'}${id ? '<button class="btn ghost bad-t" id="gdDel">ลบ</button>' : ''}</div>`, 'wide');
  const st = $('#gdSt'), sc = () => { $('#gdTy').hidden = $('#gdS').value !== 't'; $('#gdMs').hidden = $('#gdS').value !== 'm'; }; sc(); $('#gdS').onchange = sc;
  $('#gdMq').oninput = e => { const k = e.target.value.trim().toLowerCase(); $$('.gd-ms label').forEach(l => { l.hidden = !seek(l.textContent, k) && !l.querySelector('input').checked; }); };
  $('#gdPlus').onclick = () => { st.insertAdjacentHTML('beforeend', stepRow({})); st.lastElementChild.querySelector('textarea').focus(); };
  st.onclick = e => { const li = e.target.closest('.gd-e'); if (e.target.closest('[data-gdx]')) li.remove(); else if (e.target.closest('[data-gdup]') && li.previousElementSibling) st.insertBefore(li, li.previousElementSibling); };
  st.onchange = e => { if (e.target.type === 'file') e.target.closest('.gd-er').querySelector('.gd-fn').textContent = e.target.files[0]?.name || ''; };
  $$('#modal [data-gdsave]').forEach(b => b.onclick = async () => {
    const title = $('#gdT').value.trim(), k = $('#gdS').value, ms = k === 'm' ? [...$$('.gd-ms input:checked')].map(i => i.value) : [];
    const lis = [...st.children].filter(li => li.querySelector('textarea').value.trim() || li.dataset.img || li.querySelector('input').files.length);
    if (!title) return toast('กรอกอาการที่ผู้ใช้เห็น');
    if (k === 'm' && !ms.length) return toast('เลือกเครื่องอย่างน้อย 1 เครื่อง');
    if (!lis.length) return toast('ใส่ขั้นตอนอย่างน้อย 1 ข้อ');
    if (lis.some(li => !li.querySelector('textarea').value.trim())) return toast('ขั้นตอนต้องมีข้อความทุกข้อ');
    const all = $$('#modal [data-gdsave]'); all.forEach(x => x.disabled = true);
    try {
      const dir = 'guides/' + crypto.randomUUID(), steps = [];
      for (const li of lis) { const f = li.querySelector('input').files, up = f.length ? await uploadFiles(dir, 's' + steps.length, f) : []; const img = up[0]?.path || li.dataset.img; steps.push({ t: li.querySelector('textarea').value.trim(), ...(img ? { img } : {}) }); }
      const row = { title, kind: $('#gdK').value, mtype: k === 't' ? $('#gdMt').value : null, machines: ms, steps, warn: $('#gdW').value.trim() || null, status: b.dataset.gdsave };
      const { error } = id ? await sb.from('fix_guides').update(row).eq('id', id) : await sb.from('fix_guides').insert({ ...row, source_request: g.source_request || null });
      if (error) throw error;
      closeModal(); S.view = 'guides'; toast(row.status === 'published' ? 'เผยแพร่คู่มือแล้ว' : canGuide() ? 'บันทึกร่างแล้ว' : 'ส่งร่างให้ Foreman Day ตรวจแล้ว'); reload();
    } catch (e) { all.forEach(x => x.disabled = false); fail(e); }
  });
  $('#gdDel') && ($('#gdDel').onclick = async e => {
    const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันลบ?'; return; }
    const { error } = await sb.from('fix_guides').delete().eq('id', id); if (error) return fail(error);
    closeModal(); toast('ลบคู่มือแล้ว'); reload();
  });
}

/* ---------- สถานะเครื่องตอนสแกน ---------- */
const canPlan = () => is('foreman_day', 'manager', 'admin');
const stateDue = s => s.vendor_date ? 'ช่างนัดเข้า ' + dmy(s.vendor_date) : s.due && new Date(s.due) > new Date() ? 'กำหนดเสร็จ ' + fdt(s.due) : s.due ? 'เกินกำหนดเสร็จแล้ว' : '';
const stateStep = s => s.hold ? 'พักงาน · ' + s.hold : SL[s.status] || '';
function stateBox(s) {
  if (!s || ['off', 'ban'].includes(s.k)) return '';      // ห้ามใช้เพราะสอบเทียบไม่ผ่าน มีกล่องของตัวเองแล้ว
  const j = [stateStep(s), stateDue(s)].filter(Boolean).join(' · ');
  const [c, t, d] = { ok: ['ok', 'พร้อมใช้งาน', 'ตรวจเครื่องก่อนใช้งานทุกวัน'],
    down: ['bad', 'หยุดใช้ · รอซ่อม', j || 'เครื่องอยู่ระหว่างบำรุงรักษา'],
    cal: ['warn', 'CAL เกินกำหนด', `ครบกำหนด ${dmy(s.date)} · งดใช้ผลทดสอบจนกว่าจะสอบเทียบ`],
    ng: ['warn', 'ตรวจพบ NG วันนี้', `NG ${s.ng} ข้อ · ถามหัวหน้างานก่อนเดินเครื่อง`],
    issue: ['warn', 'ใช้ได้ มีงานซ่อมค้าง', `${s.n} ใบ · ${j}`] }[s.k] || ['ok', '', ''];
  return `<div class="stb ${c}" role="status"><b>${t}</b><span>${esc(d)}</span></div>`;
}
const stateCard = m => stateBox(D.states?.[m.machine_no]);
const span = (a, b) => { const x = new Date(a), y = new Date(b), same = x.toDateString() === y.toDateString(); return `${dmy(x)} ${hhmm(x)} – ${same ? '' : dmy(y) + ' '}${hhmm(y)}`; };
const bookNow = l => (l || []).length ? `<div class="gd-warn"><b>วันนี้มีคนจอง</b> ${l.map(b => span(b.s, b.e)).join(', ')}</div>` : '';
const locDay = v => { const d = new Date(v); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/* ---------- จองเครื่อง ---------- */
const bookUp = no => D.bookings.filter(b => new Date(b.end_at) > new Date() && (!no || b.machine_no === no));
const bookRow = (b, withM) => { const now = Date.now(), on = new Date(b.start_at) <= now && new Date(b.end_at) > now;
  return `<div class="box gd-r"><div>${withM ? `<b class="mono">${esc(b.machine_no)}</b> ${esc(M(b.machine_no).machine_name || '')}<br>` : ''}<b>${span(b.start_at, b.end_at)}</b>${on ? ' <span class="pill s-wait">กำลังใช้</span>' : ''}<div class="sub">${esc(b.purpose)} · ${esc(nm(b.booked_by))}</div></div>${b.booked_by === S.me.email || canFD(b.machine_no) ? `<button class="btn ghost sm" data-bkdel="${b.id}">ยกเลิกจอง</button>` : ''}</div>`; };
function bookCard(m) {
  if (!D.hasOps || m.status === 'Inactive') return '';
  const l = bookUp(m.machine_no);
  return `<section class="box" style="margin-bottom:14px"><div class="h-row" style="margin:0"><h3 style="margin:0">คิวใช้เครื่อง</h3><span class="sub">${l.length ? l.length + ' คิว' : 'ว่าง'}</span><span class="sp"></span><button class="btn ghost sm" data-bknew="${esc(m.machine_no)}">จองเครื่องนี้</button></div>${l.length ? `<div class="gd-rows" style="margin-top:8px">${l.slice(0, 5).map(b => bookRow(b)).join('')}</div>` : ''}</section>`;
}
// ปฏิทินรายเดือน: ย้อนดูได้ถึงต้นเดือนก่อน · วันที่เลือก = S.bkDay (เดือนที่แสดงตามวันนั้น)
const bkMin = () => { const d = new Date(); return locDay(new Date(d.getFullYear(), d.getMonth() - 1, 1)); };
const bkOn = (l, ds) => { const a = new Date(ds + 'T00:00'), z = new Date(ds + 'T00:00'); z.setDate(z.getDate() + 1); return l.filter(b => new Date(b.start_at) < z && new Date(b.end_at) > a); };
// ช่วงเวลาของวันนั้น (จองข้ามวัน = วันกลางขึ้น "ทั้งวัน")
const bkTime = (b, ds) => { const s0 = locDay(b.start_at) === ds, e0 = locDay(new Date(new Date(b.end_at) - 1)) === ds; return s0 && e0 ? `${hhmm(b.start_at)}–${hhmm(b.end_at)}` : s0 ? `${hhmm(b.start_at)} →` : e0 ? `→ ${hhmm(b.end_at)}` : 'ทั้งวัน'; };
function bookingPage() {
  if (!D.hasOps) return opsOff;
  const td = todayIso(), d = S.bkDay || td, cur = d.slice(0, 7), [y, m] = cur.split('-').map(Number), n = new Date(y, m, 0).getDate(), my = b => b.booked_by === S.me.email;
  const all = D.bookings.filter(b => (!S.bkM || b.machine_no === S.bkM) && (!S.bkMine || my(b))), l = bkOn(all, d), mine = bookUp().filter(my);
  const go = k => { const f = locDay(new Date(y, m - 1 + k, 1)); return f.slice(0, 7) === td.slice(0, 7) ? td : f; };
  const cells = Array.from({ length: new Date(y, m - 1, 1).getDay() }, () => '<div class="cday out"></div>');
  for (let i = 1; i <= n; i++) {
    const ds = `${cur}-${pad(i)}`, es = bkOn(all, ds), cl = b => my(b) ? 'ev-done' : 'ev-soon';
    cells.push(`<button class="cday ${ds === td ? 'today' : ''} ${ds === d ? 'sel' : ''} ${ds < td ? 'past' : ''}" data-bkday="${ds}" aria-pressed="${ds === d}" aria-label="${i} ${TH[m - 1]} ${es.length ? `จอง ${es.length} คิว` : 'ว่าง'}"><span class="dn">${i}</span>
      <span class="evs">${es.slice(0, 3).map(b => `<i class="ev ${cl(b)}" title="${esc(`${b.machine_no} · ${span(b.start_at, b.end_at)} · ${nm(b.booked_by)} · ${b.purpose}`)}">${esc(b.machine_no)} ${bkTime(b, ds)}</i>`).join('')}${es.length > 3 ? `<i class="ev more">+${es.length - 3} คิว</i>` : ''}</span><span class="dots">${es.slice(0, 4).map(b => `<i class="${cl(b)}"></i>`).join('')}</span></button>`);
  }
  const a = new Date(d + 'T00:00'), pc = t => Math.min(100, Math.max(0, (new Date(t) - a) / 864e3)), ms = [...new Set(l.map(b => b.machine_no))].sort();
  return `<div class="h-row"><h1>จองเครื่อง</h1><span class="sp"></span><button class="btn" data-bknew="${esc(S.bkM || '')}">+ จองเครื่อง</button></div>
    <div class="cw-bar"><select id="bkF" class="inp" aria-label="ดูเฉพาะเครื่อง">${mOpts(S.bkM, 'ทุกเครื่อง')}</select><button class="chip ${S.bkMine ? 'on' : ''}" id="bkMy" aria-pressed="${!!S.bkMine}">เฉพาะของฉัน${mine.length ? ` ${mine.length}` : ''}</button></div>
    <div class="cal-nav"><button class="iconbtn ghosty" data-bkday="${go(-1)}" aria-label="เดือนก่อน" ${cur + '-01' <= bkMin() ? 'disabled' : ''}>‹</button><b>${TH[m - 1]} ${y}</b><button class="iconbtn ghosty" data-bkday="${go(1)}" aria-label="เดือนถัดไป">›</button>${d !== td ? `<button class="btn ghost sm" data-bkday="${td}">วันนี้</button>` : ''}
      <span class="cal-leg"><i class="ev-done"></i>ของฉัน <i class="ev-soon"></i>คนอื่น</span></div>
    <div class="cal bk-cal">${['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map(x => `<div class="cdh">${x}</div>`).join('')}${cells.join('')}</div>
    <section class="bk-day" id="bkDayBox"><div class="h-row" style="margin:14px 0 8px"><h3 style="margin:0">${d === td ? 'วันนี้' : 'วันที่'} ${dmy(d)} · ${l.length ? `จอง ${l.length} คิว` : S.bkM ? `${esc(S.bkM)} ว่างทั้งวัน` : 'ยังไม่มีใครจอง'}</h3>${d >= td ? `<button class="btn ghost sm" data-bknew="${esc(S.bkM || '')}">+ จองวันนี้</button>`.replace('จองวันนี้', d === td ? 'จองวันนี้' : 'จองวันที่เลือก') : ''}</div>
    ${ms.length ? `<div class="box bk"><div class="bk-r bk-h"><span></span><div>${[0, 6, 12, 18].map(h => `<i style="left:${h / .24}%">${pad(h)}:00</i>`).join('')}</div></div>${ms.map(no => `<div class="bk-r"><span><b class="mono">${esc(no)}</b></span><div>${l.filter(b => b.machine_no === no).map(b => `<em class="${my(b) ? 'me' : ''}" style="left:${pc(b.start_at)}%;width:${Math.max(1.5, pc(b.end_at) - pc(b.start_at))}%" title="${esc(span(b.start_at, b.end_at) + ' · ' + nm(b.booked_by))}"></em>`).join('')}</div></div>`).join('')}</div><div class="gd-rows" style="margin-top:10px">${l.map(b => bookRow(b, 1)).join('')}</div>` : ''}</section>
    ${mine.length ? `<h3 class="sec">ที่ฉันจองไว้ (${mine.length})</h3><div class="gd-rows">${mine.map(b => bookRow(b, 1)).join('')}</div>` : ''}`;
}
const mOpts = (sel, blank) => (blank != null ? `<option value="">${blank}</option>` : '') + D.machines.filter(m => m.status !== 'Inactive').map(m => `<option value="${esc(m.machine_no)}" ${m.machine_no === sel ? 'selected' : ''}>${esc(m.machine_no)} · ${esc(m.machine_name || '')}</option>`).join('');
function bookForm(no) {
  const t = new Date(); t.setMinutes(0, 0, 0); t.setHours(t.getHours() + 1); const day = S.view === 'booking' && S.bkDay > todayIso() ? S.bkDay : null; if (day) { const [y, mo, dd] = day.split('-'); t.setFullYear(+y, mo - 1, +dd); t.setHours(8); }
  modal(`<h2>จองเครื่อง</h2><div class="form"><div class="field full"><label for="bkM">เครื่อง *</label><select id="bkM" class="inp">${mOpts(no, 'เลือกเครื่อง')}</select></div>
    <div class="field"><label for="bkS">เริ่ม *</label><input id="bkS" type="datetime-local" class="inp" value="${localInput(t)}"></div><div class="field"><label for="bkE">สิ้นสุด *</label><input id="bkE" type="datetime-local" class="inp" value="${localInput(new Date(t.getTime() + 72e5))}"></div>
    <div class="field full"><label for="bkP">ใช้ทำอะไร *</label><input id="bkP" class="inp" maxlength="150" placeholder="เช่น ทดสอบแรงดึง งาน A"></div><div class="full" id="bkI"></div></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="bkGo">จอง</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  const info = () => { const n = $('#bkM').value, l = n ? bookUp(n) : []; $('#bkI').innerHTML = !n ? '' : stateBox(D.states[n]?.k === 'ok' ? null : D.states[n]) + (l.length ? `<p class="sub">คิวที่มีแล้ว: ${l.slice(0, 6).map(b => esc(span(b.start_at, b.end_at))).join(' · ')}</p>` : '<p class="sub">ยังไม่มีคิว</p>'); };
  $('#bkM').onchange = info; info();
  $('#bkGo').onclick = async e => {
    const s = $('#bkS').value, z = $('#bkE').value, p = $('#bkP').value.trim(), n = $('#bkM').value;
    if (!n || !s || !z || !p) return toast('กรอกให้ครบทุกช่อง'); if (z <= s) return toast('เวลาสิ้นสุดต้องหลังเวลาเริ่ม');
    await saveOps(e.currentTarget, sb.from('bookings').insert({ machine_no: n, start_at: new Date(s).toISOString(), end_at: new Date(z).toISOString(), purpose: p }), 'จองแล้ว');
  };
}
const opsOff = '<div class="empty">ยังไม่ได้เปิดใช้ · ผู้ดูแลระบบรัน supabase/install.sql ใน Supabase</div>';
async function saveOps(btn, q, msg) { btn.disabled = true; const { error } = await q; if (error) { btn.disabled = false; fail(error); return false; } closeModal(); toast(msg); reload(); return true; }

/* ---------- ส่งต่อกะ ---------- */
const SHIFTS = ['A', 'B', 'C', 'D'], SHIFT_KEY = 'capd-my-shift';
const shiftName = s => SHIFTS.includes(s) ? 'กะ ' + s : s;
const myShift = () => { try { return localStorage.getItem(SHIFT_KEY) || (D.crew || []).find(c => c.email === S.me.email)?.shift || ''; } catch (e) { return ''; } };
const shiftSeen = n => n.created_by === S.me.email || (n.acks || []).some(a => a.e === S.me.email);
const shiftNew = () => (D.shifts || []).filter(n => !shiftSeen(n) && !n.done_at && Date.now() - new Date(n.created_at) < 3 * 864e5);
const shiftRow = n => `<div class="box gd-r"><div><b>${n.machine_no ? `<span class="mono">${esc(n.machine_no)}</span> · ` : ''}${esc(n.body)}</b> ${n.done_at ? '<span class="pill s-confirm">เสร็จแล้ว</span>' : n.follow ? '<span class="pill s-wait">ต้องทำต่อ</span>' : ''}<div class="sub">${esc(shiftName(n.shift))} ${dmy(n.shift_date)} · ${esc(nm(n.created_by))} ${hhmm(n.created_at)} น.${(n.acks || []).length ? ` · รับทราบ: ${esc(n.acks.map(a => nm(a.e)).join(', '))}` : ''}${n.done_at ? ` · ปิดโดย ${esc(nm(n.done_by))}` : ''}</div></div>
  <div class="btns">${!shiftSeen(n) ? `<button class="btn ghost sm" data-snack="${n.id}">รับทราบ</button>` : ''}${n.follow && !n.done_at ? `<button class="btn ghost sm" data-sndone="${n.id}">ทำเสร็จแล้ว</button>` : ''}${n.created_by === S.me.email && !(n.acks || []).length && !n.done_at ? `<button class="btn ghost sm" data-sndel="${n.id}">ลบ</button>` : ''}</div></div>`;
function shiftPage() {
  if (!D.hasOps) return opsOff;
  const todo = D.shifts.filter(n => n.follow && !n.done_at), rest = D.shifts.filter(n => !todo.includes(n) && Date.now() - new Date(n.created_at) < 7 * 864e5);
  const st = Object.entries(D.states).filter(([, s]) => s && ['ban', 'down', 'ng'].includes(s.k)), T = { ban: 'ห้ามใช้ · สอบเทียบไม่ผ่าน', down: 'หยุดใช้ · รอซ่อม', ng: 'ตรวจพบ NG วันนี้' };
  return `<div class="h-row"><h1>ส่งต่อกะ</h1><span class="sp"></span><button class="btn" id="snNew">+ ฝากเรื่องให้กะถัดไป</button></div>
    <section class="box"><h3>เครื่องที่หยุดใช้ หรือพบ NG วันนี้ (${st.length})</h3>${st.length ? `<ul class="snl">${st.map(([no, s]) => `<li><a href="?m=${encodeURIComponent(no)}" class="folio" data-scan="${esc(no)}">${esc(no)}</a> ${T[s.k]}${s.k === 'down' ? ` · ${esc([stateStep(s), stateDue(s)].filter(Boolean).join(' · '))}` : ''}</li>`).join('')}</ul>` : '<p class="sub">ทุกเครื่องใช้งานได้ · ระบบดึงให้เอง ไม่ต้องพิมพ์</p>'}</section>
    <h3 class="sec">ต้องทำต่อ (${todo.length})</h3>${todo.length ? `<div class="gd-rows">${todo.map(shiftRow).join('')}</div>` : '<div class="empty">ไม่มีเรื่องค้าง</div>'}
    <h3 class="sec">บันทึก 7 วันล่าสุด</h3>${rest.length ? `<div class="gd-rows">${rest.map(shiftRow).join('')}</div>` : '<div class="empty">ยังไม่มีบันทึก</div>'}`;
}
function shiftForm() {
  modal(`<h2>ฝากเรื่องให้กะถัดไป</h2><div class="form"><div class="field"><label for="snS">กะของฉัน *</label><select id="snS" class="inp"><option value="">เลือกกะ</option>${SHIFTS.map(s => `<option value="${s}" ${s === myShift() ? 'selected' : ''}>กะ ${s}</option>`).join('')}</select></div><div class="field"><label for="snM">เครื่อง (ถ้ามี)</label><select id="snM" class="inp">${mOpts('', 'ไม่ระบุ')}</select></div>
    <div class="field full"><label for="snB">เรื่องที่ฝาก *</label><textarea id="snB" class="inp" rows="3" maxlength="1000" placeholder="เช่น ชิ้นงาน A ทดสอบถึงชิ้นที่ 5 เหลืออีก 3 ชิ้น"></textarea></div><div class="field full"><label><input type="checkbox" id="snF"> กะถัดไปต้องทำต่อ</label></div></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="snGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#snGo').onclick = e => { const b = $('#snB').value.trim(); if (!$('#snS').value) return toast('เลือกกะของคุณ'); if (!b) return toast('พิมพ์เรื่องที่ฝาก'); try { localStorage.setItem(SHIFT_KEY, $('#snS').value); } catch (x) {} saveOps(e.currentTarget, sb.from('shift_notes').insert({ shift_date: todayIso(), shift: $('#snS').value, machine_no: $('#snM').value || null, body: b, follow: $('#snF').checked }), 'ฝากเรื่องแล้ว'); };
}
const opsHome = () => dutyHome() + notesHome() + bookHome();
const notesHome = () => { const n = D.hasOps ? shiftNew() : []; return n.length ? `<section class="box"><h3>กะก่อนฝากไว้ (${n.length})</h3><div class="gd-rows">${n.slice(0, 3).map(shiftRow).join('')}</div>${n.length > 3 ? '<button class="btn ghost sm" data-nav="shift" style="margin-top:8px">ดูทั้งหมด</button>' : ''}</section>` : ''; };
const bookHome = () => { const b = D.hasOps ? bookUp().filter(x => x.booked_by === S.me.email).slice(0, 3) : []; return b.length ? `<section class="box"><h3>เครื่องที่ฉันจองไว้</h3><div class="gd-rows">${b.map(x => bookRow(x, 1)).join('')}</div></section>` : ''; };

/* ---------- ตารางกะรายเดือน ---------- */
// กะหมุนรอบ 12 วัน (ทำ 3 หยุด 3): เริ่มนับ 2 ม.ค. 2027 ตามตารางของแผนก
const DUTY0 = Date.UTC(2027, 0, 2), DUTY_AM = 'ADBC', DUTY_PM = 'BCAD', WD = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const TMON = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const dayAdd = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10), wdOf = d => new Date(Date.parse(d)).getUTCDay();
const monAdd = (m, n) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + n, 1)).toISOString().slice(0, 7);
const dutyMin = () => monAdd(todayIso().slice(0, 7), -3) + '-01';
const cyc = d => { const i = Math.floor((((Date.parse(d) - DUTY0) / 864e5 % 12) + 12) % 12 / 3); return [DUTY_AM[i], DUTY_PM[i]]; };
const cycOf = (d, s) => { const [a, n] = cyc(d); return s === a ? 'กะเช้า' : s === n ? 'กะดึก' : 'วันหยุดกะ'; };
const dutyMe = () => (D.crew || []).find(c => c.active && c.email && c.email.toLowerCase() === S.me.email.toLowerCase());
const crewShort = c => (c.email && aliases(D.profiles.find(p => p.email === c.email)?.short_name)[0]) || c.name.split(/\s+/)[0];
const dutyOn = (d, t) => D.duty.filter(e => e.day === d && (t == null || e.task_id === t)).map(e => ({ ...e, c: D.crew.find(c => c.id === e.crew_id) })).filter(e => e.c && (!S.dyMine || e.crew_id === dutyMe()?.id)).sort((a, b) => a.id - b.id);
const dutyEdit = (cid, d) => canCrew() || (cid === dutyMe()?.id && d >= dayAdd(todayIso(), -1));
const dayText = d => `${WD[wdOf(d)]} ${+d.slice(8)} ${TMON[+d.slice(5, 7) - 1]}`;
const shBox = (l, s) => `<span class="dy-s g${s}">${l} <b>${s}</b></span>`;
const dyChip = (e, full) => `<i class="dy-p ${e.crew_id === dutyMe()?.id ? 'me' : ''}" title="${esc(e.c.name)}">${esc(full ? e.c.name : crewShort(e.c))}</i>`;
function dutyMonth() {
  const m = S.dyM || todayIso().slice(0, 7), n = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate(), days = Array.from({ length: n }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
  return { m, days, tasks: D.dutyT.filter(t => t.active || D.duty.some(e => e.task_id === t.id && e.day.startsWith(m))), title: `${TMON[+m.slice(5) - 1]} ${m.slice(0, 4)}` };
}
// งานกะ = 2 แท็บในเมนูเดียว
function dutyPage() {
  if (!D.hasDuty) return opsOff;
  const { m, days, tasks, title } = dutyMonth(), td = todayIso(), cur = td.slice(0, 7), my = dutyMe();
  const cls = d => `${wdOf(d) === 0 ? 'sun' : ''} ${d === td ? 'now' : ''}`, past = m === cur && !S.dyPast ? days.filter(d => d < dayAdd(td, -1)).length : 0;
  return `<div class="h-row"><h1>ตารางกะ</h1><span class="sp"></span>${canCrew() ? '<button class="btn ghost" id="dyTasks">แก้หัวข้องาน</button>' : ''}<button class="btn ghost desk-only" id="dyXls">Export Excel</button><button class="btn ghost desk-only" id="dyPrint">พิมพ์ / PDF</button></div>
    <div class="fbar dy-bar"><button class="btn ghost" data-dym="-1" aria-label="เดือนก่อน" ${m + '-01' <= dutyMin() ? 'disabled' : ''}>‹</button><b class="dy-t">${title}</b><button class="btn ghost" data-dym="1" aria-label="เดือนถัดไป">›</button>${m !== cur ? '<button class="btn ghost" data-dym="0">เดือนนี้</button>' : ''}${my ? `<button class="chip ${S.dyMine ? 'on' : ''}" id="dyMine" aria-pressed="${!!S.dyMine}">เฉพาะของฉัน</button>` : ''}<span class="sub">${canCrew() ? 'กดวันที่ต้องการ แล้วเลือกคนและงาน' : my ? 'กดวันที่ต้องการ แล้วลงชื่อของคุณ' : 'ชื่อคุณไม่อยู่ในรายชื่อทีม ดูได้อย่างเดียว'}</span></div>
    <div class="dy-wrap desk-only"><table class="dy"><caption>ตารางกะ ABCD · ${title} · ทำงาน 3 วัน / หยุด 3 วัน</caption><thead><tr><th scope="row">วันที่</th>${days.map(d => `<th scope="col" class="${cls(d)}">${+d.slice(8)}<small>${WD[wdOf(d)]}</small></th>`).join('')}</tr></thead><tbody>
      ${[['กะดึก', 1], ['กะเช้า', 0]].map(([l, i]) => `<tr><th scope="row">${l}</th>${days.map(d => `<td class="g${cyc(d)[i]}">${cyc(d)[i]}</td>`).join('')}</tr>`).join('')}
      ${tasks.map(t => `<tr class="${t.is_off ? 'offr' : ''}"><th scope="row">${esc(t.name)}</th>${days.map(d => { const l = dutyOn(d, t.id); return `<td class="${cls(d)}"><button data-dyd="${d}" data-dyt="${t.id}" aria-label="${esc(t.name)} ${dayText(d)}${l.length ? ' ' + esc(l.map(e => e.c.name).join(', ')) : ' ว่าง'}">${l.map(e => dyChip(e)).join('')}</button></td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="dy-list mob-only">${past ? `<button class="btn ghost" id="dyPast">ดู ${past} วันก่อนหน้า</button>` : ''}${days.slice(past).map(d => { const l = dutyOn(d), [a, n] = cyc(d); return S.dyMine && !l.length ? '' : `<button class="dy-d ${cls(d)}" data-dyd="${d}"><span class="dy-n"><b>${+d.slice(8)}</b>${WD[wdOf(d)]}</span><span class="dy-c"><span>${shBox('เช้า', a)}${shBox('ดึก', n)}${d === td ? '<b class="dy-now">วันนี้</b>' : ''}</span>${tasks.map(t => [t, l.filter(e => e.task_id === t.id)]).filter(x => x[1].length).map(([t, es]) => `<span class="dy-r"><small>${esc(t.name)}</small>${es.map(e => dyChip(e, 1)).join('')}</span>`).join('')}</span><span class="dy-add" aria-hidden="true">+</span></button>`; }).join('') || '<div class="empty">เดือนนี้คุณยังไม่ได้ลงงาน</div>'}</div>`;
}
function dutyHome() {
  const my = D.hasDuty && dutyMe(); if (!my) return ''; const td = todayIso(), l = D.duty.filter(e => e.crew_id === my.id && e.day >= td && e.day <= dayAdd(td, 6)).sort((a, b) => a.day < b.day ? -1 : 1);
  return l.length ? `<section class="box dy-home"><h3>งานของฉันในตารางกะ 7 วันนี้</h3>${l.map(e => `<div class="dy-h"><b>${e.day === td ? 'วันนี้' : dayText(e.day)}</b><span>${esc(D.dutyT.find(t => t.id === e.task_id)?.name || '-')}</span></div>`).join('')}<button class="btn ghost sm" data-nav="duty" style="margin-top:8px">เปิดตารางกะ</button></section>` : '';
}
function dutyDay(d, tid, who, to) {
  const my = dutyMe(), all = canCrew(), mine = S.dyMine; S.dyMine = false;
  const pick = who || my?.id || '', can = all || dutyEdit(my?.id, d), [a, n] = cyc(d), rows = D.dutyT.filter(t => t.active || D.duty.some(e => e.day === d && e.task_id === t.id));
  const opt = c => `<option value="${c.id}" ${c.id == pick ? 'selected' : ''}>${esc(c.name)}${kindOf(c) === 'staff' && c.shift ? ` · กะ ${c.shift} (${cycOf(d, c.shift)})` : kindOf(c) === 'helper' ? ' · ผู้ช่วย' : ''}</option>`;
  modal(`<h2>${dayText(d)} ${d.slice(0, 4)}</h2><p class="dy-hd">${shBox('กะเช้า', a)}${shBox('กะดึก', n)}</p>
    ${can && (all || my) ? `<div class="form">${all ? `<div class="field"><label for="dyWho">ลงให้ใคร</label><select id="dyWho" class="inp"><option value="">เลือกชื่อ</option>${crewOn().slice().sort((x, y) => (y.id === my?.id) - (x.id === my?.id)).map(opt).join('')}</select></div>` : ''}<div class="field"><label for="dyTo">ถึงวันที่ (ถ้าลงหลายวัน)</label><input id="dyTo" class="inp" type="date" min="${d}" max="${dayAdd(d, 30)}" value="${to || d}"></div></div>` : `<p class="sub">${my ? 'วันที่ผ่านไปแล้ว ให้ Foreman แก้ให้' : 'ดูได้อย่างเดียว'}</p>`}
    <div class="dy-rows">${rows.map(t => { const l = dutyOn(d, t.id); return `<div class="dy-row ${t.id == tid ? 'on' : ''}"><div><b>${esc(t.name)}</b><div class="dy-ps">${l.map(e => `<span class="dy-p ${e.crew_id === my?.id ? 'me' : ''}">${esc(e.c.name)}${dutyEdit(e.crew_id, d) ? `<button data-dydel="${e.id}" aria-label="เอา ${esc(e.c.name)} ออกจาก ${esc(t.name)}">×</button>` : ''}</span>`).join('') || '<span class="sub">ยังไม่มีคนลง</span>'}</div></div>${can && t.active && (all || my) ? `<button class="btn sm" data-dyadd="${t.id}">${all ? '+ ลงชื่อ' : '+ ลงชื่อฉัน'}</button>` : ''}</div>`; }).join('')}</div>
    <div class="btns" style="margin-top:12px"><button class="btn ghost" data-close>ปิด</button></div>`);
  S.dyMine = mine;
  const act = async (b, q, msg) => { const w = +$('#dyWho')?.value || null; b.disabled = true; const { data, error } = await q; if (error) { b.disabled = false; return fail(error); } toast(msg(data)); await reload(); if (S.view === 'duty' && $('#modal')) dutyDay(d, tid, w); };
  $$('#modal [data-dyadd]').forEach(b => b.onclick = () => { const c = all ? +$('#dyWho').value : my.id, e = $('#dyTo').value || d; if (!c) { toast('เลือกชื่อก่อน'); return $('#dyWho').focus(); } act(b, sb.rpc('duty_add', { p_task: +b.dataset.dyadd, p_crew: c, p_from: d, p_to: e }), k => k ? `ลงแล้ว ${k} วัน` : 'มีชื่อนี้อยู่แล้ว'); });
  $$('#modal [data-dydel]').forEach(b => b.onclick = () => act(b, sb.rpc('duty_del', { p_id: +b.dataset.dydel }), () => 'เอาออกแล้ว'));
}
function dutyTaskForm() {
  const row = t => `<div class="dy-tr" data-id="${t.id || ''}"><input class="inp" maxlength="60" value="${esc(t.name || '')}" placeholder="ชื่อหัวข้อ" aria-label="ชื่อหัวข้อ"><label><input type="checkbox" data-f="off" ${t.is_off ? 'checked' : ''}> วันหยุด</label><label><input type="checkbox" data-f="on" ${t.active !== false ? 'checked' : ''}> แสดง</label><button class="btn ghost sm" data-up aria-label="เลื่อนขึ้น">↑</button></div>`;
  modal(`<h2>แก้หัวข้องานในตารางกะ</h2><p class="sub">“วันหยุด” = คนที่ลงหัวข้อนี้ จะลงงานอื่นในวันเดียวกันไม่ได้ · หัวข้อที่ไม่แสดงแล้ว ข้อมูลเดิมยังอยู่</p><div id="dyTl">${D.dutyT.map(row).join('')}</div><button class="btn ghost" id="dyNew">+ เพิ่มหัวข้อ</button>
    <div class="btns" style="margin-top:12px"><button class="btn" id="dyGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#dyTl').onclick = e => { const u = e.target.closest('[data-up]'), x = u?.parentElement; if (x?.previousElementSibling) x.previousElementSibling.before(x); };
  $('#dyNew').onclick = () => { $('#dyTl').insertAdjacentHTML('beforeend', row({})); $('#dyTl').lastElementChild.querySelector('.inp').focus(); };
  $('#dyGo').onclick = e => { const p = [...$$('#dyTl .dy-tr')].map(x => ({ ...(x.dataset.id ? { id: +x.dataset.id } : {}), name: x.querySelector('.inp').value.trim(), is_off: x.querySelector('[data-f=off]').checked, active: x.querySelector('[data-f=on]').checked })).filter(x => x.id || x.name); if (p.some(x => !x.name)) return toast('ใส่ชื่อหัวข้อให้ครบ'); saveOps(e.currentTarget, sb.rpc('duty_tasks_save', { p }), 'บันทึกหัวข้อแล้ว'); };
}
function dutyXls() {
  const { m, days, tasks, title } = dutyMonth();
  const rows = [[`ตารางกะ ABCD | ${title} | ทำงาน 3 วัน / หยุด 3 วัน`], ['วันที่', ...days.map(d => +d.slice(8))], ['วัน', ...days.map(d => WD[wdOf(d)])], ['กะดึก', ...days.map(d => cyc(d)[1])], ['กะเช้า', ...days.map(d => cyc(d)[0])], ...tasks.map(t => [t.name, ...days.map(d => dutyOn(d, t.id).map(e => crewShort(e.c)).join(', '))])];
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = [{ wch: 24 }, ...days.map(() => ({ wch: 5 }))]; ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: days.length } }];
  XLSX.utils.book_append_sheet(wb, ws, m); XLSX.writeFile(wb, `CAPD-Shift-${m}.xlsx`);
}
function bindDuty() {
  $$('#main [data-dyd]').forEach(b => b.onclick = () => dutyDay(b.dataset.dyd, +b.dataset.dyt || null));
  $$('#main [data-dym]').forEach(b => b.onclick = () => { S.dyM = +b.dataset.dym ? monAdd(dutyMonth().m, +b.dataset.dym) : null; S.dyPast = false; render(); });
  $('#dyMine') && ($('#dyMine').onclick = () => { S.dyMine = !S.dyMine; render(); });
  $('#dyPast') && ($('#dyPast').onclick = () => { S.dyPast = true; render(); });
  $('#dyTasks') && ($('#dyTasks').onclick = dutyTaskForm); $('#dyXls') && ($('#dyXls').onclick = dutyXls); $('#dyPrint') && ($('#dyPrint').onclick = () => window.print());
}

/* ---------- ทักษะทีมงาน (Skill Matrix) ---------- */
const canCrew = () => is('foreman_day', 'foreman_shift', 'admin');
const crewOn = () => (D.crew || []).filter(c => c.active);
// Skill matrix 4 ระดับ
const SKL = [null,
  ['ทำได้เมื่อมีผู้แนะนำ', 'ปฏิบัติงานพื้นฐานได้เมื่อได้รับคำแนะนำและการติดตามใกล้ชิด'],
  ['ทำงานทั่วไปได้ด้วยตนเอง', 'ปฏิบัติงานในสถานการณ์ปกติได้ และรู้ว่าเมื่อใดควรขอความช่วยเหลือ'],
  ['รับมือสถานการณ์ซับซ้อนได้', 'วิเคราะห์ปัญหาและเลือกแนวทางดำเนินการที่เหมาะสมภายในขอบเขตหน้าที่'],
  ['ถ่ายทอดและช่วยปรับปรุงงานได้', 'ให้คำแนะนำผู้อื่นและช่วยพัฒนาวิธีทำงานในเรื่องนั้นได้']];
// พนักงาน = มีชื่อในผู้ใช้และสิทธิ์ · ผู้ช่วย = พิมพ์ชื่อเอง
const KIND = { staff: 'พนักงาน', helper: 'ผู้ช่วย' }, KSH = { staff: SHIFTS, helper: ['A', 'B'] };
const kindOf = c => c.kind || (c.email ? 'staff' : 'helper');
let skFrom = null, skMap = new Map();
const skOf = (cid, no) => { if (skFrom !== D.skills) { skFrom = D.skills; skMap = new Map((D.skills || []).map(s => [s.crew_id + '|' + s.machine_no, s])); } return skMap.get(cid + '|' + no); };
const lvOf = (cid, no) => { const s = skOf(cid, no); return s ? s.lv || (s.level === 'ok' ? 2 : 1) : 0; };
// สิ่งที่ต้องประเมิน: เครื่องที่ไม่ได้ซ่อน + งานอื่นที่ไม่ใช่เครื่องจักร
const OTHER = 'งานอื่น';
const skCan = m => m.status !== 'Inactive' && !m.parent_machine, BOTH = { staff: true, helper: true };
// หัวข้อนี้ใช้ประเมินกลุ่มไหน (พนักงาน / ผู้ช่วย) · ไม่ใช้ทั้งคู่ = ไม่แสดง
const tkWho = t => ({ staff: t.active && t.staff !== false, helper: t.active && t.helper !== false });
const whoOf = no => String(no).startsWith('task:') ? tkWho((D.tasks || []).find(t => 'task:' + t.id === no) || {}) : D.skWho?.get(no) || BOTH;
const skFit = (c, no) => whoOf(no)[kindOf(c)], skHid = no => { const w = whoOf(no); return !w.staff && !w.helper; };
const skItems = g => [...D.machines.filter(skCan), ...(D.tasks || []).map(t => ({ machine_no: 'task:' + t.id, machine_name: t.name, machine_type: OTHER, task: true }))].filter(m => g ? whoOf(m.machine_no)[g] : !skHid(m.machine_no));
const itOf = no => skItems().find(m => m.machine_no === no) || M(no);
const itNo = m => m.task ? m.machine_name : m.machine_no, itSub = m => m.task ? OTHER : m.machine_name || '', itTxt = m => itNo(m) + ' ' + itSub(m);
const pie = n => `<i class="pie p${n}" aria-hidden="true"></i>`;
const byShift = cs => Object.keys(KIND).flatMap(k => [...SHIFTS, null].map(s => [k, s, cs.filter(c => kindOf(c) === k && (c.shift || null) === s).sort((a, b) => a.name.localeCompare(b.name, 'th'))]));
const shText = s => s ? 'กะ ' + s : 'ไม่ระบุกะ';
const lvChip = (text, n, title) => `<span class="cw l${n}" title="${esc(title || SKL[n][0])}">${pie(n)}${esc(text)} <small>${n}</small></span>`;
// แถวของแต่ละกะ · เตือนกะที่มีคนในรายชื่อ แต่ยังไม่มีใครใช้เครื่องนี้ได้ด้วยตนเอง
function crewLines(no, cs) {
  cs = cs.filter(c => skFit(c, no)); const can = cs.filter(c => lvOf(c.id, no)); if (!can.length) return '';
  return byShift(can).filter(([k, s, l]) => l.length || (s && cs.some(c => kindOf(c) === k && c.shift === s))).map(([k, s, l]) => `<div class="cw-l"><b>${KIND[k]} ${shText(s)}</b><div>${l.map(c => lvChip(c.name, lvOf(c.id, no))).join('')}${s && !l.some(c => lvOf(c.id, no) > 1) ? '<span class="bad-t">ยังไม่มีคนทำเองได้</span>' : ''}</div></div>`).join('');
}
const skLegend = () => `<div class="mx-leg">${SKL.slice(1).map((x, i) => `<div>${pie(i + 1)}<span><b>${i + 1} ${x[0]}</b><small>${x[1]}</small></span></div>`).join('')}</div>`;
function crewCard(m) {
  if (!D.hasCrew || m.status === 'Inactive' || skHid(m.machine_no)) return '';
  const any = crewOn().some(c => skFit(c, m.machine_no) && lvOf(c.id, m.machine_no)), me = crewOn().find(c => c.email === S.me.email && skFit(c, m.machine_no)), lv = me ? lvOf(me.id, m.machine_no) : 0;
  if (!any && !canCrew()) return '';
  return `<section class="box" id="mCrew" style="margin-bottom:14px"><div class="h-row" style="margin:0 0 8px"><h3 style="margin:0">ผู้ที่ใช้เครื่องนี้ได้</h3><span class="sp"></span>${canCrew() && crewOn().length ? `<button class="btn ghost sm" data-cwm="${esc(m.machine_no)}">แก้ไข</button>` : ''}</div>
    ${any && me && lv < 2 ? `<div class="gd-warn">${lv ? 'คุณอยู่ระดับ 1 ใช้เครื่องนี้ได้เมื่อมีผู้แนะนำอยู่ด้วย' : 'ยังไม่มีผลประเมินของคุณในเครื่องนี้ ถามหัวหน้างานก่อนใช้'}</div>` : ''}${any ? crewLines(m.machine_no, crewOn()) + '<p class="sub" style="margin:8px 0 0">ตัวเลข = ระดับทักษะ 1–4 · ระดับ 2 ขึ้นไปทำเองได้</p>' : `<p class="sub">ยังไม่ได้ประเมิน${crewOn().length ? '' : ' · เพิ่มรายชื่อที่เมนู "ทักษะทีมงาน"'}</p>`}</section>`;
}
// จัดกลุ่มตามประเภทเครื่อง · ไม่ระบุประเภท และงานอื่น อยู่ท้าย
const NOTYPE = 'ไม่ระบุประเภท', typOf = m => m.machine_type || NOTYPE;
const skByType = l => { const o = [...new Set(l.map(typOf))].sort((a, b) => (a === OTHER) - (b === OTHER) || (a === NOTYPE) - (b === NOTYPE) || a.localeCompare(b, 'th')), at = new Map(o.map((t, i) => [t, i])); return l.map((m, i) => [m, i]).sort((a, b) => at.get(typOf(a[0])) - at.get(typOf(b[0])) || a[1] - b[1]).map(x => x[0]); };
const typGroups = l => { const o = []; l.forEach(m => { const t = typOf(m); if (o.at(-1)?.t !== t) o.push({ t, l: [] }); o.at(-1).l.push(m); }); return o; };
const wideUi = () => innerWidth > 820, skCut = t => !!(S.cwCut || {})[t];
const cwTab = () => S.cwT || (canCrew() || is('manager') ? 'sum' : wideUi() ? 'mx' : 'man');
// คนและเครื่องตามตัวกรองที่เลือก (ใช้ร่วมกันทั้งตารางและไฟล์ Excel)
function crewPick() {
  const g = S.cwG ?? 'staff', sh = S.cwS || '', ty = S.cwY || '', k = (S.cwQ || '').trim().toLowerCase(), hit = t => seek(t, k), mt = m => hit(itTxt(m)), all = skByType(skItems(g).filter(m => !ty || typOf(m) === ty));
  const cs = crewOn().filter(c => (!g || kindOf(c) === g) && (!sh || (sh === '-' ? !c.shift : c.shift === sh)));
  return { g, sh, ty, k, hit, mt, all, cs };
}
// ตาราง: ค้นหาเจอเครื่อง = เหลือเฉพาะเครื่องนั้น · เจอชื่อ = เหลือเฉพาะคนนั้น
function crewMx() { const { k, hit, mt, all, cs } = crewPick(), ms = all.filter(mt), ps = cs.filter(c => hit(c.name)); return { ms: k && !ms.length ? all : k && ps.length ? all : ms, gs: byShift(k && ps.length ? ps : k && !ms.length ? [] : cs).filter(x => x[2].length) }; }
function crewMatrix() {
  const { ms, gs } = crewMx(), ps = gs.flatMap(x => x[2]), tag = canCrew() ? 'button' : 'span'; if (!ms.length || !ps.length) return '<div class="empty">ไม่พบรายชื่อหรือเครื่องตามที่เลือก</div>';
  const cell = (c, m) => { if (!skFit(c, m.machine_no)) return `<td class="na" title="${esc(itNo(m))} ไม่ใช้ประเมิน${KIND[kindOf(c)]}"></td>`; const n = lvOf(c.id, m.machine_no), t = `${c.name} · ${itNo(m)} · ${n ? `ระดับ ${n} ${SKL[n][0]}` : 'ยังไม่ประเมิน'}`; return `<td class="l${n}"><${tag} ${canCrew() ? `type="button" data-rate="${c.id}|${esc(m.machine_no)}"` : 'role="img"'} aria-label="${esc(t)}" title="${esc(t)}">${pie(n)}</${tag}></td>`; };
  const ts = typGroups(ms), multi = ts.length > 1, cut = g => multi && skCut(g.t), me = dutyMe()?.id, able = (l, m) => l.filter(c => lvOf(c.id, m.machine_no) > 1).length;
  // กลุ่มที่พับ = ช่องเดียว บอกจำนวนเครื่องที่ทำเองได้
  const row = (f, g1) => ts.map(g => cut(g) ? g1(g) : g.l.map(f).join('')).join(''), cols = ts.reduce((a, g) => a + (cut(g) ? 1 : g.l.length), 0);
  const need = (k, l, g) => g.l.filter(m => whoOf(m.machine_no)[k] && !able(l, m)).length;
  const th = m => `<th title="${esc(itTxt(m))}"><b>${esc(itNo(m))}</b>${m.task ? '' : `<small>${esc(itSub(m))}</small>`}</th>`;
  return `${skLine()}<div class="mx-w" id="mxW"><table class="mx ${multi ? 'mx-2' : ''}"><thead>${multi ? `<tr class="mx-ty"><th class="mx-n" rowspan="2">ชื่อ</th>${ts.map(g => `<th colspan="${cut(g) ? 1 : g.l.length}"><button type="button" data-cut="${esc(g.t)}" aria-expanded="${!cut(g)}" title="${cut(g) ? 'กางกลุ่มนี้' : 'พับกลุ่มนี้'}">${cut(g) ? '▸' : '▾'} ${esc(g.t)} <small>${g.l.length}</small></button></th>`).join('')}</tr>` : ''}<tr>${multi ? '' : '<th class="mx-n">ชื่อ</th>'}${row(th, () => '<th class="mx-c"><small>ทำเองได้</small></th>')}</tr></thead>
    ${gs.map(([k, s, l]) => `<tbody><tr class="mx-g"><th class="mx-n">${KIND[k]} ${shText(s)} <small>${l.length} คน</small></th><td colspan="${cols}"></td></tr>${l.map(c => `<tr class="${c.id === me ? 'mx-me' : ''}"><th class="mx-n">${canCrew() ? `<button type="button" data-cwp="${c.id}">${esc(c.name)}</button>` : esc(c.name)}</th>${row(m => cell(c, m), g => { const f = g.l.filter(m => skFit(c, m.machine_no)); return `<td class="mx-c">${f.length ? `${f.filter(m => lvOf(c.id, m.machine_no) > 1).length}/${f.length}` : ''}</td>`; })}</tr>`).join('')}
      <tr class="mx-s"><th class="mx-n">ทำเองได้ (ระดับ 2+)</th>${row(m => { if (!whoOf(m.machine_no)[k]) return '<td class="na"></td>'; const n = able(l, m); return `<td class="${n ? '' : 'z'}">${n}</td>`; }, g => { const n = need(k, l, g); return `<td class="mx-c ${n ? 'z' : ''}" title="เครื่องที่กะนี้ยังไม่มีคนทำเองได้">${n ? 'ขาด ' + n : 'ครบ'}</td>`; })}</tr></tbody>`).join('')}</table></div>
    <p class="sub">${canCrew() ? 'กดช่องเพื่อประเมิน · กดชื่อเพื่อแก้กะหรือประเมินหลายเครื่อง · ' : ''}${multi ? 'กดชื่อประเภทเพื่อพับหรือกาง · ' : ''}เลื่อนซ้าย–ขวาเพื่อดูเครื่องอื่น${S.cwG === '' ? ' · ช่องเทา กลุ่มนั้นไม่ต้องทำงานนี้' : ''}</p>`;
}
// ทักษะของคนที่ Login อยู่
function skMine() {
  const c = dutyMe(); if (!c) return ''; const its = skByType(skItems(kindOf(c)).filter(m => skFit(c, m.machine_no))), at = f => its.filter(m => f(lvOf(c.id, m.machine_no)));
  const can = at(n => n > 1), tr = at(n => n === 1), no = at(n => !n), chips = l => l.map(m => lvChip(itNo(m), lvOf(c.id, m.machine_no), `${itSub(m)} · ${SKL[lvOf(c.id, m.machine_no)][0]}`)).join('');
  const open = S.cwMe ?? (!canCrew() && !wideUi());
  return `<details class="box cw-me" ${open ? 'open' : ''}><summary><b>ทักษะของฉัน</b><span class="cw-ct"><span class="ok">ทำเองได้ ${can.length}</span><span class="wa">ต้องมีผู้แนะนำ ${tr.length}</span><span>ยังไม่ประเมิน ${no.length}</span></span></summary>
    ${can.length + tr.length ? `${can.length ? `<p class="cr-h">ทำเองได้</p><div>${chips(can)}</div>` : ''}${tr.length ? `<p class="cr-h">ต้องมีผู้แนะนำอยู่ด้วย</p><div>${chips(tr)}</div>` : ''}` : '<p class="sub">ยังไม่มีผลประเมินของคุณ ถามหัวหน้างานก่อนใช้เครื่อง</p>'}</details>`;
}
// มุมมองรายชื่อแบบย่อ: 1 บรรทัดต่อคน/เครื่อง กดแล้วเห็นรายละเอียด
const cwRow = (key, head, cnt, body, auto) => `<details class="box gd-r cw-x" data-cwo="${esc(key)}" ${auto || (S.cwOpen || {})[key] ? 'open' : ''}><summary><span class="cw-hd">${head}</span><span class="cw-ct">${cnt}</span></summary><div class="cw-bd">${body}</div></details>`;
function crewByMach(ms, cs) {
  const us = byShift(cs).filter(([, s, l]) => s && l.length), both = S.cwG === '';
  const cnt = m => us.filter(([k]) => whoOf(m.machine_no)[k]).map(([k, s, l]) => { const any = l.some(c => lvOf(c.id, m.machine_no)), n = l.filter(c => skFit(c, m.machine_no) && lvOf(c.id, m.machine_no) > 1).length; return `<span class="${!any ? '' : n === 0 ? 'ba' : n === 1 ? 'wa' : 'ok'}" title="${KIND[k]} กะ ${s}: ทำเองได้ ${n} คน">${both ? (k === 'staff' ? 'พ' : 'ช') : ''}${s} ${any ? n : '–'}</span>`; }).join('');
  const one = m => cwRow('m' + m.machine_no, m.task ? `<b>${esc(m.machine_name)}</b> <span class="sub">${OTHER}</span>` : `<b class="mono">${esc(m.machine_no)}</b> <span>${esc(m.machine_name || '')}</span>`, cnt(m),
    `${crewLines(m.machine_no, cs) || '<div class="sub">ยังไม่ได้ประเมิน</div>'}<div class="btns">${canCrew() ? `<button class="btn ghost sm" data-cwm="${esc(m.machine_no)}">แก้ไข</button>` : ''}${m.task ? '' : `<a href="?m=${encodeURIComponent(m.machine_no)}" class="btn ghost sm" data-scan="${esc(m.machine_no)}">เปิดหน้าเครื่อง</a>`}</div>`, ms.length <= 3);
  const ts = typGroups(ms);
  return `<p class="sub">ตัวเลข = จำนวนคนที่ทำเองได้ในแต่ละกะ${both ? ' (พ = พนักงาน · ช = ผู้ช่วย)' : ''} · – ยังไม่ประเมิน · กดเครื่องเพื่อดูรายชื่อ</p>` + (ts.length > 1 ? ts.map(g => `<button type="button" class="cw-tg" data-cut="${esc(g.t)}" aria-expanded="${!skCut(g.t)}">${skCut(g.t) ? '▸' : '▾'} ${esc(g.t)} <small>${g.l.length}</small></button>${skCut(g.t) ? '' : `<div class="gd-rows cw-rs">${g.l.map(one).join('')}</div>`}`).join('') : `<div class="gd-rows cw-rs">${ms.map(one).join('')}</div>`);
}
function crewByMan(ps, all) {
  return byShift(ps).filter(x => x[2].length).map(([k, s, l]) => `<p class="cw-tg">${KIND[k]} ${shText(s)} <small>${l.length} คน</small></p><div class="gd-rows cw-rs">${l.map(c => { const it = all.filter(m => skFit(c, m.machine_no)), has = it.filter(m => lvOf(c.id, m.machine_no)), n = has.filter(m => lvOf(c.id, m.machine_no) > 1).length;
    return cwRow('p' + c.id, `<b>${esc(c.name)}</b>${c.id === dutyMe()?.id ? ' <span class="pill s-queue">ฉัน</span>' : ''}`, has.length ? `<span class="ok">ทำเองได้ ${n}</span>${has.length > n ? `<span class="wa">ฝึก ${has.length - n}</span>` : ''}` : '<span>ยังไม่ได้ประเมิน</span>',
      `${has.length ? typGroups(has).map(g => `<p class="cr-h">${esc(g.t)}</p><div>${g.l.map(m => lvChip(itNo(m), lvOf(c.id, m.machine_no), `${itSub(m)} · ${SKL[lvOf(c.id, m.machine_no)][0]}`)).join('')}</div>`).join('') : '<div class="sub">ยังไม่ได้ประเมิน</div>'}${canCrew() ? `<div class="btns"><button class="btn ghost sm" data-cwp="${c.id}">แก้ไข</button></div>` : ''}`, ps.length <= 3); }).join('')}</div>`).join('');
}
function crewPage() {
  if (!D.hasCrew) return opsOff;
  const { g, sh, ty, hit, mt, all, cs } = crewPick(), tab = cwTab(), shs = g ? KSH[g] : SHIFTS, wide = wideUi();
  const mOf = c => all.filter(m => skFit(c, m.machine_no) && lvOf(c.id, m.machine_no));
  const ms = all.filter(m => mt(m) || cs.some(c => skFit(c, m.machine_no) && lvOf(c.id, m.machine_no) && hit(c.name))), ps = cs.filter(c => hit(c.name) || mOf(c).some(mt)), off = (D.crew || []).filter(c => !c.active), nosh = crewOn().filter(c => !c.shift && kindOf(c) === 'staff').length;
  const chip = (at, v, on, l) => `<button class="chip ${on ? 'on' : ''}" data-${at}="${esc(v)}">${esc(l)}</button>`;
  const types = typGroups(skByType(skItems(g))).map(x => x.t);
  const add = canCrew() ? '<button class="btn" data-cwp="">+ เพิ่มผู้ช่วย</button>' : '', tools = `<button class="btn ghost" id="cwXls">Excel</button>${canCrew() && D.hasTasks ? '<button class="btn ghost" id="cwSet">เลือกเครื่องและงาน</button>' : ''}${canCrew() ? '<button class="btn ghost" id="cwShift">จัดกะ</button>' : ''}`;
  const filt = `<div class="cw-fs">${chip('cwg', 'staff', g === 'staff', 'พนักงาน')}${chip('cwg', 'helper', g === 'helper', 'ผู้ช่วย')}${chip('cwg', '', !g, 'ทั้งหมด')}</div><div class="cw-fs">${chip('cws', '', !sh, 'ทุกกะ')}${shs.map(s => chip('cws', s, sh === s, 'กะ ' + s)).join('')}</div>${types.length > 1 ? `<select id="cwY" class="inp" aria-label="ประเภทเครื่อง"><option value="">ทุกประเภทเครื่อง</option>${types.map(t => `<option ${t === ty ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}`;
  const srch = tab === 'sum' ? '' : `<input id="cwQ" class="search" type="search" placeholder="ค้นหาชื่อ / เครื่อง" aria-label="ค้นหาชื่อหรือเครื่อง" value="${esc(S.cwQ || '')}">`;
  const tabs = `<div class="tabs cw-tabs" role="tablist">${[['sum', 'สรุป'], ['mx', 'ตาราง'], ['mach', 'ดูตามเครื่อง'], ['man', 'ดูตามคน']].map(([v, l]) => `<button role="tab" data-cwt="${v}" class="${tab === v ? 'on' : ''}" aria-selected="${tab === v}">${l}</button>`).join('')}</div>`;
  return `<div class="h-row cw-top"><h1>ทักษะทีมงาน (Skill Matrix)</h1><span class="sp"></span>${wide ? tools + add : ''}</div>${wide ? '' : skMine()}
    ${canCrew() && nosh ? `<div class="gd-warn">พนักงาน ${nosh} คนยังไม่ระบุกะ กด "จัดกะ" เพื่อเลือกครั้งเดียวทุกคน</div>` : ''}${wide ? skMine() : ''}
    ${tabs}${wide ? `<div class="cw-bar">${filt}<span class="sp"></span>${srch}</div>`
      : `<div class="cw-bar">${srch}<details class="cw-fl" ${S.cwFl ? 'open' : ''}><summary class="btn ghost">${g ? KIND[g] : 'ทุกคน'} · ${sh ? 'กะ ' + sh : 'ทุกกะ'}${ty ? ' · ' + esc(ty) : ''} ▾</summary><div class="cw-fp">${filt}</div></details>${canCrew() ? `<details class="cw-mg"><summary class="btn ghost">จัดการ ▾</summary><div class="cw-fp">${tools}${add}</div></details>` : tools}</div>`}
    ${!cs.length ? `<div class="empty">${g === 'helper' ? 'ยังไม่มีผู้ช่วยในกะนี้ กด "+ เพิ่มผู้ช่วย"' : 'ยังไม่มีรายชื่อในกะนี้'}</div>` : tab === 'mx' ? crewMatrix() : tab === 'sum' ? crewSum() : tab === 'man'
      ? (ps.length ? skLine() + crewByMan(ps, all) : '<div class="empty">ไม่พบรายชื่อ</div>') : (ms.length ? crewByMach(ms, cs) : '<div class="empty">ไม่พบเครื่อง</div>')}
    ${canCrew() && off.length ? `<h3 class="sec">ไม่แสดงในตาราง (${off.length})</h3><div class="gd-rows">${off.map(c => `<div class="box gd-r"><div>${esc(c.name)} <span class="sub">${KIND[kindOf(c)]}</span></div><button class="btn ghost sm" data-cwp="${c.id}">แก้ไข</button></div>`).join('')}</div>` : ''}`;
}
// สรุป: เครื่อง/งานที่กะไหนยังไม่มีคนทำเองได้ ควรฝึกใคร และใครสอนได้
function crewSum() {
  const { all, cs } = crewPick(), us = byShift(cs).filter(([, s, l]) => s && l.length), nosh = cs.filter(c => !c.shift).length; if (!us.length) return '<div class="empty">ยังไม่มีใครระบุกะ กด "จัดกะ" ก่อน แล้วสรุปจะแสดงที่นี่</div>';
  const nm1 = l => l.map(c => esc(c.name)).join(', ');
  // null = กะนั้นยังไม่มีใครถูกประเมินในเครื่องนี้ (ไม่นับว่าขาดคน) · undefined = กลุ่มนั้นไม่ต้องทำงานนี้
  const rows = all.filter(m => us.some(([k]) => whoOf(m.machine_no)[k])).map(m => { const n = us.map(([k, , l]) => !whoOf(m.machine_no)[k] ? undefined : l.some(c => lvOf(c.id, m.machine_no)) ? l.filter(c => lvOf(c.id, m.machine_no) > 1).length : null);
    return { m, n, z: n.filter(x => x === 0).length, o: n.filter(x => x === 1).length, any: n.some(x => x != null), train: us.map(([k, s, l], i) => n[i] != null && n[i] < 2 ? [k, s, l.filter(c => lvOf(c.id, m.machine_no) === 1)] : null).filter(x => x && x[2].length), teach: crewOn().filter(c => skFit(c, m.machine_no) && lvOf(c.id, m.machine_no) === 4) }; });
  const risk = rows.filter(x => x.z || x.o).sort((a, b) => b.z - a.z || b.o - a.o || itNo(a.m).localeCompare(itNo(b.m), 'th')), none = rows.filter(x => !x.any), good = rows.filter(x => x.any && !x.z && !x.o);
  const list = (t, l) => l.length ? `<details class="sk-h"><summary>${t} (${l.length})</summary><p>${l.map(x => `<span class="cw">${esc(itNo(x.m))}</span>`).join('')}</p></details>` : '';
  const tile = (n, t, c = '') => `<div class="tile"><b class="${c}">${n}</b><span>${t}</span></div>`, done = l => l.filter(c => all.some(m => skFit(c, m.machine_no) && lvOf(c.id, m.machine_no))).length, tot = us.reduce((a, u) => a + u[2].length, 0), dn = us.reduce((a, u) => a + done(u[2]), 0);
  return `<div class="tiles">${tile(rows.filter(x => x.z).length, 'เครื่อง/งานที่บางกะไม่มีคนทำเองได้', rows.some(x => x.z) ? 'bad-t' : '')}${tile(rows.filter(x => !x.z && x.o).length, 'เครื่อง/งานที่บางกะมีคนทำเองได้คนเดียว')}${tile(good.length, 'เครื่อง/งานที่มีคนทดแทนกันได้')}${tile(rows.filter(x => x.any && !x.teach.length).length, 'เครื่อง/งานที่ยังไม่มีผู้สอน (ระดับ 4)')}</div>
    <h3 class="sec">ต้องเพิ่มคน (${risk.length})</h3><p class="sub" style="margin-top:0">ตัวเลข = จำนวนคนที่ทำเองได้ (ระดับ 2 ขึ้นไป) · 0 ไม่มีคนทำได้ · 1 ถ้าลาจะไม่มีคนแทน · – ยังไม่ประเมิน${S.cwG === '' ? ' · ช่องเทา กลุ่มนั้นไม่ต้องทำงานนี้' : ''}</p>
    ${risk.length ? `<div class="tbl-wrap sm-w"><table class="sm-t"><thead><tr><th>เครื่อง / งาน</th>${us.map(([k, s]) => `<th class="n">${S.cwG === '' ? KIND[k] + ' ' : ''}กะ ${s}</th>`).join('')}<th>ควรฝึกก่อน (ระดับ 1)</th><th>ผู้สอนได้ (ระดับ 4)</th></tr></thead><tbody>${risk.slice(0, S.cwAll ? 999 : 10).map(x => `<tr><td><b>${esc(itNo(x.m))}</b><br><span class="sub">${esc(itSub(x.m))}</span></td>${x.n.map(n => `<td class="n ${n === undefined ? 'na' : n === 0 ? 'z' : n === 1 ? 'o' : ''}">${n === undefined ? '' : n === null ? '–' : n}</td>`).join('')}<td>${x.train.map(([k, s, l]) => `<div>${S.cwG === '' ? KIND[k] + ' ' : ''}กะ ${s}: ${nm1(l)}</div>`).join('') || '<span class="sub">ไม่มีคนระดับ 1</span>'}</td><td>${x.teach.length ? nm1(x.teach) : '<span class="sub">ยังไม่มี</span>'}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${good.length ? 'ทุกเครื่องที่ประเมินแล้วมีคนทำเองได้อย่างน้อย 2 คนต่อกะ' : 'ยังไม่มีผลประเมิน เริ่มที่แท็บ Skill matrix'}</div>`}
    ${risk.length > 10 && !S.cwAll ? `<button class="btn ghost" id="cwAll" style="margin-top:10px">ดูทั้งหมด ${risk.length} รายการ</button>` : ''}
    <section class="box" style="margin-top:14px"><h3>ประเมินแล้ว ${dn} จาก ${tot} คน</h3><div class="sm-bars">${us.map(([k, s, l]) => { const d = done(l), p = Math.round(d / l.length * 100); return `<div><span>${S.cwG === '' ? KIND[k] + ' ' : ''}กะ ${s}</span><i><b style="width:${p}%"></b></i><span>${p}% <small>${d}/${l.length} คน</small></span></div>`; }).join('')}</div>${nosh ? `<p class="sub">ไม่รวม ${nosh} คนที่ยังไม่ระบุกะ</p>` : ''}</section>
    ${list('มีคนทดแทนกันได้', good)}${list('ยังไม่มีผลประเมินเลย', none)}`;
}
// เลือกว่าเครื่องและงานอื่นใช้ประเมินกลุ่มไหน
function crewSetup() {
  const ms = D.machines.filter(skCan), ks = Object.keys(KIND);
  const two = (w, label) => ks.map(k => `<label class="wh"><input type="checkbox" data-w="${k}" ${w[k] ? 'checked' : ''} aria-label="${esc(label)} ใช้กับ${KIND[k]}"></label>`).join('');
  const head = t => `<div class="wh-h"><span>${t}</span>${ks.map(k => `<b>${KIND[k]}</b>`).join('')}</div>`;
  modal(`<h2>เลือกเครื่องและงานที่ประเมิน</h2><p class="sub">ติ๊กว่าแต่ละหัวข้อใช้ประเมินใคร ติ๊กได้ทั้งสองกลุ่ม · ไม่ติ๊กเลย = ไม่แสดงในตาราง · ผลประเมินเดิมไม่หาย</p>
    <p class="cr-h">งานอื่นที่ไม่ใช่เครื่องจักร</p>${D.tasks.length ? head('ชื่องาน') : ''}${D.tasks.map(t => `<div class="tk" data-tk="${t.id}"><button type="button" class="btn ghost sm bad-t" data-tkdel="${t.id}">ลบ</button><input class="inp" maxlength="80" value="${esc(t.name)}" aria-label="ชื่องาน">${two(tkWho(t), t.name)}</div>`).join('')}
    <div class="field"><label for="tkNew">เพิ่มงาน (บรรทัดละ 1 งาน)</label><textarea id="tkNew" class="inp" rows="2" placeholder="เช่น ขับโฟล์คลิฟท์"></textarea></div>
    <div class="tk-for" id="tkFor">งานที่เพิ่มใช้กับ ${ks.map(k => `<label><input type="checkbox" data-w="${k}" checked> ${KIND[k]}</label>`).join('')}</div>
    <p class="cr-h">เครื่องจักร <span class="sub" id="skN"></span></p><input id="skQ" class="inp" type="search" placeholder="ค้นหาเครื่อง / สถานที่ / ประเภท" aria-label="ค้นหาเครื่อง">
    ${head('เครื่อง')}<div class="wh-h wh-all" id="whAll"><span>ทุกเครื่องที่เห็น</span>${two(BOTH, 'ทุกเครื่องที่เห็น')}</div>
    <div class="gd-ms">${ms.map(m => `<div class="sk" data-sks="${esc(m.machine_no)}"><span><b>${esc(m.machine_no)}</b> ${esc(m.machine_name || '')} <small class="sub">${esc([m.location, m.machine_type].filter(Boolean).join(' · '))}</small></span>${two(whoOf(m.machine_no), m.machine_no)}</div>`).join('')}</div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="cwGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`, 'wide');
  const rows = () => [...$$('#modal [data-sks]')], val = d => Object.fromEntries(ks.map(k => [k, d.querySelector(`[data-w="${k}"]`).checked]));
  // ช่องหัวตาราง = สถานะของทุกเครื่องที่เห็นตอนนี้
  const sync = () => { const v = rows().map(val); $('#skN').textContent = `(พนักงาน ${v.filter(x => x.staff).length} · ผู้ช่วย ${v.filter(x => x.helper).length} จาก ${ms.length} เครื่อง)`;
    const see = rows().filter(d => !d.hidden).map(val); ks.forEach(k => { const h = $(`#whAll [data-w="${k}"]`), n = see.filter(x => x[k]).length; h.checked = !!n && n === see.length; h.indeterminate = !!n && n < see.length; }); };
  skFind(); $('#skQ').addEventListener('input', sync); rows().forEach(d => { d.onchange = sync; }); sync();
  $$('#whAll [data-w]').forEach(h => h.onchange = () => { rows().filter(d => !d.hidden).forEach(d => { d.querySelector(`[data-w="${h.dataset.w}"]`).checked = h.checked; }); sync(); });
  $$('#modal [data-tkdel]').forEach(b => b.onclick = () => { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ลบพร้อมผลประเมิน?'; return; } saveOps(b, sb.rpc('crew_task_delete', { p_id: +b.dataset.tkdel }), 'ลบงานแล้ว'); });
  $('#cwGo').onclick = e => { const add = $('#tkNew').value.split('\n').map(x => x.trim()).filter(Boolean), nf = val($('#tkFor')), tasks = [...[...$$('#modal [data-tk]')].map(d => ({ id: +d.dataset.tk, name: d.querySelector('.inp').value.trim(), ...val(d) })), ...add.map(name => ({ name, ...nf }))];
    if (tasks.some(t => !t.name)) return toast('ใส่ชื่องานให้ครบ'); if (new Set(tasks.map(t => t.name.toLowerCase())).size < tasks.length) return toast('มีชื่องานซ้ำกัน');
    if (add.length && !nf.staff && !nf.helper) return toast('เลือกว่างานที่เพิ่มใช้กับใคร');
    saveOps(e.currentTarget, sb.rpc('crew_setup_save', { p: { who: rows().map(d => ({ m: d.dataset.sks, ...val(d) })), tasks } }), 'บันทึกแล้ว'); };
}
const skRow = (id, label, lv) => `<div class="sk"><span>${label}</span><select class="inp" data-sk="${esc(id)}" aria-label="ระดับ"><option value="">ยังไม่ประเมิน</option>${[1, 2, 3, 4].map(n => `<option value="${n}" ${n === lv ? 'selected' : ''}>${n} ${SKL[n][0]}</option>`).join('')}</select></div>`;
const skRead = key => [...$$('#modal [data-sk]')].filter(s => s.value).map(s => ({ [key]: key === 'c' ? +s.dataset.sk : s.dataset.sk, l: s.value }));
const skFind = () => { $('#skQ').oninput = e => { const k = e.target.value.trim().toLowerCase(); $$('#modal .sk').forEach(r => { r.hidden = !seek(r.querySelector('span').textContent, k); }); }; };
const SKS = [null, 'มีผู้แนะนำ', 'ทำเองได้', 'รับมือเรื่องซับซ้อน', 'สอนคนอื่นได้'];
const skLine = () => `<details class="sk-h sk-1"><summary>${[1, 2, 3, 4].map(n => `<span>${pie(n)} ${n} ${SKS[n]}</span>`).join('')}<u>ความหมายเต็ม</u></summary>${skLegend()}</details>`;
const skHelp = open => `<details class="sk-h" ${open ? 'open' : ''}><summary>ความหมายของแต่ละระดับ</summary>${skLegend()}</details>`;
const shOpts = (k, cur) => `<option value="">ไม่ระบุ</option>${[...new Set([...KSH[k], ...(cur ? [cur] : [])])].map(s => `<option value="${s}" ${s === cur ? 'selected' : ''}>กะ ${s}</option>`).join('')}`;
// ประเมิน 1 ช่องในตาราง
function rateForm(v) {
  const i = v.indexOf('|'), c = D.crew.find(x => String(x.id) === v.slice(0, i)), no = v.slice(i + 1); if (!c) return; const s = skOf(c.id, no), n = lvOf(c.id, no);
  modal(`<h2>${esc(c.name)}</h2><p class="sub">${KIND[kindOf(c)]} ${shText(c.shift)} · <b>${esc(itNo(itOf(no)))}</b> ${esc(itSub(itOf(no)))}</p><div class="rate">${[1, 2, 3, 4].map(l => `<button type="button" class="${l === n ? 'on' : ''}" data-lv="${l}">${pie(l)}<span><b>${l} ${SKL[l][0]}</b><small>${SKL[l][1]}</small></span></button>`).join('')}</div>
    ${s ? `<p class="sub">ประเมินล่าสุดโดย ${esc(nm(s.set_by))} · ${fd(s.set_at, false)}</p>` : ''}<div class="btns" style="margin-top:12px">${n ? '<button class="btn ghost" data-lv="0">ล้างผลประเมิน</button>' : ''}<button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $$('#modal [data-lv]').forEach(b => b.onclick = () => saveOps(b, sb.rpc('crew_rate', { p_crew: c.id, p_machine: no, p_lv: +b.dataset.lv }), 'บันทึกแล้ว'));
}
function crewShiftForm() {
  modal(`<h2>จัดกะ</h2><input id="skQ" class="inp" type="search" placeholder="ค้นหาชื่อ" aria-label="ค้นหาชื่อ"><div class="gd-ms" style="max-height:60vh">${Object.keys(KIND).map(k => { const l = crewOn().filter(c => kindOf(c) === k).sort((a, b) => a.name.localeCompare(b.name, 'th')); return l.length ? `<p class="cr-h">${KIND[k]} (${l.length})</p>${l.map(c => `<div class="sk"><span>${esc(c.name)}</span><select class="inp" data-csh="${c.id}" aria-label="กะของ ${esc(c.name)}">${shOpts(k, c.shift)}</select></div>`).join('')}` : ''; }).join('')}</div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="cwGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`, 'wide');
  skFind(); $('#cwGo').onclick = e => { const p = [...$$('#modal [data-csh]')].map(x => ({ c: +x.dataset.csh, s: x.value })).filter(x => (D.crew.find(c => c.id === x.c)?.shift || '') !== x.s); if (!p.length) return closeModal(); saveOps(e.currentTarget, sb.rpc('crew_shifts_save', { p }), `จัดกะแล้ว ${p.length} คน`); };
}
function crewXls() {
  const { ms, gs } = crewMx(); if (!ms.length || !gs.length) return toast('ไม่มีข้อมูลให้ส่งออก');
  const rows = [['กลุ่ม', 'กะ', 'ชื่อ', ...ms.map(itNo)], ['', '', '', ...ms.map(itSub)], ...gs.flatMap(([k, s, l]) => [...l.map(c => [KIND[k], s || '', c.name, ...ms.map(m => skFit(c, m.machine_no) ? lvOf(c.id, m.machine_no) || '' : '-')]), [KIND[k], s || '', 'จำนวนคนทำเองได้ (ระดับ 2+)', ...ms.map(m => whoOf(m.machine_no)[k] ? l.filter(c => lvOf(c.id, m.machine_no) > 1).length : '-')]])];
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = [{ wch: 10 }, { wch: 5 }, { wch: 28 }, ...ms.map(() => ({ wch: 13 }))];
  XLSX.utils.book_append_sheet(wb, ws, 'Skill matrix'); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['ระดับ', 'ความหมาย', 'รายละเอียด'], ...SKL.slice(1).map((x, i) => [i + 1, ...x])]), 'ระดับ');
  XLSX.writeFile(wb, 'CAPD-Skill-Matrix-' + todayStr() + '.xlsx');
}
function crewForm(id) {
  const c = id ? D.crew.find(x => String(x.id) === String(id)) : { active: true, kind: 'helper', shift: KSH.helper.includes(S.cwS) ? S.cwS : '' }; if (!c) return; const k = kindOf(c), staff = k === 'staff';
  modal(`<h2>${id ? 'แก้ไข ' + esc(c.name) : 'เพิ่มผู้ช่วย'}</h2>${id ? '' : '<p class="sub">พนักงานไม่ต้องเพิ่มที่นี่ รายชื่อมาจาก "ผู้ใช้และสิทธิ์" เอง</p>'}<div class="form"><div class="field ${id ? '' : 'full'}">${staff ? `<span class="flabel">พนักงาน</span><b>${esc(c.name)}</b><span class="hint">แก้ชื่อได้ที่ผู้ใช้และสิทธิ์</span>` : `<label for="cwN">${id ? 'ชื่อ *' : 'ชื่อ * (หลายคนได้ บรรทัดละ 1 คน)'}</label>${id ? `<input id="cwN" class="inp" maxlength="80" value="${esc(c.name)}">` : '<textarea id="cwN" class="inp" rows="4"></textarea>'}`}</div>
    <div class="field"><label for="cwSh">กะ</label><select id="cwSh" class="inp">${shOpts(k, c.shift)}</select></div>
    ${id ? `<div class="field"><label><input type="checkbox" id="cwA" ${c.active ? 'checked' : ''}> แสดงในตาราง</label><span class="hint">เอาออกเมื่อย้ายแผนก หรือไม่ได้ใช้เครื่อง</span></div>` : ''}</div>
    <p class="cr-h">ระดับทักษะของแต่ละเครื่อง${id ? '' : ' (ใช้กับทุกชื่อด้านบน แก้ทีละคนภายหลังได้)'}</p>${skHelp()}<input id="skQ" class="inp" type="search" placeholder="ค้นหาเครื่อง / งาน" aria-label="ค้นหาเครื่องหรืองาน"><div class="gd-ms">${skItems(k).map(m => skRow(m.machine_no, `<b>${esc(itNo(m))}</b> ${esc(itSub(m))}`, id ? lvOf(c.id, m.machine_no) : 0)).join('')}</div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="cwGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button>${id && !staff ? '<button class="btn ghost bad-t" id="cwDel">ลบ</button>' : ''}</div>`, 'wide');
  skFind();
  $('#cwGo').onclick = e => { const n = staff ? [c.name] : $('#cwN').value.split('\n').map(x => x.trim()).filter(Boolean); if (!n.length) return toast('ใส่ชื่อ'); if (new Set(n.map(x => x.toLowerCase())).size < n.length) return toast('มีชื่อซ้ำกันในรายการ');
    if (!id) S.cwG = 'helper';
    saveOps(e.currentTarget, sb.rpc('crew_save', { p: { ...(id ? { id: c.id, name: n[0], active: $('#cwA').checked } : { names: n }), shift: $('#cwSh').value, skills: skRead('m'), keys: [...$$('#modal [data-sk]')].map(x => x.dataset.sk) } }), 'บันทึกแล้ว'); };
  $('#cwDel') && ($('#cwDel').onclick = e => { const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันลบ?'; return; } saveOps(b, sb.rpc('crew_delete', { p_id: c.id }), 'ลบแล้ว'); });
}
function crewMachineForm(no) {
  modal(`<h2>${itOf(no).task ? 'ใครทำ' : 'ใครใช้'} ${esc(itNo(itOf(no)))} ได้</h2><p class="sub">${esc(itSub(itOf(no)))}</p>${skHelp()}<input id="skQ" class="inp" type="search" placeholder="ค้นหาชื่อ หรือ กะ A" aria-label="ค้นหาชื่อ"><div class="gd-ms" style="max-height:50vh">${byShift(crewOn().filter(c => skFit(c, no))).flatMap(([k, s, l]) => l.map(c => skRow(c.id, `<b>${esc(c.name)}</b> ${KIND[k]} ${shText(s)}`, lvOf(c.id, no)))).join('')}</div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="cwGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`, 'wide');
  const keep = crewOn().filter(c => !skFit(c, no) && lvOf(c.id, no)).map(c => ({ c: c.id, l: String(lvOf(c.id, no)) }));   // กลุ่มที่ไม่แสดง ผลเดิมอยู่ครบ
  skFind(); $('#cwGo').onclick = e => saveOps(e.currentTarget, sb.rpc('crew_machine_save', { p_machine: no, p_skills: [...skRead('c'), ...keep] }), 'บันทึกแล้ว');
}

/* ---------- ประเมินผู้ซ่อม (Vendor / RMT / FM) ---------- */
const targetOf = q => q.vendor || (q.job_type === 'normal' ? q.repair_unit : null);
const reviewOf = q => (D.reviews || []).find(r => r.request_id === q.id);
const canReview = q => D.hasOps && !isOp() && q.status === 'closed' && !!targetOf(q) && (reviewOf(q) ? isAdmin() || reviewOf(q).created_by === S.me.email : canFD(q.machine_no) || [q.reporter, q.assignee, q.closed_by].includes(S.me.email));
const doneAt = q => q.end_at || q.updated_at;
const toReview = () => D.hasOps ? D.requests.filter(q => canReview(q) && !reviewOf(q) && Date.now() - new Date(doneAt(q)) < 60 * 864e5) : [];
// งานที่ฉันแจ้ง / ดูแล / ปิดเอง ที่ยังไม่ได้ประเมินผู้ซ่อม (ใบที่รอยืนยันว่าเครื่องใช้ได้ ให้ยืนยันก่อน)
const reviewMine = () => toReview().filter(q => [q.reporter, q.assignee, q.closed_by].includes(S.me.email) && !needConfirm(q));
const rAvg = r => (r.quality + r.speed + r.service) / 3;
const reviewBox = q => { const r = reviewOf(q); return r ? `<div class="note">ผลประเมิน ${esc(r.target)}: <b>${rAvg(r).toFixed(1)} / 5</b> · คุณภาพ ${r.quality} · เวลา ${r.speed} · บริการ ${r.service}${r.note ? ' · ' + esc(r.note) : ''}</div>` : canReview(q) ? `<div class="note">งานปิดแล้ว · ${esc(targetOf(q))} ทำงานเป็นอย่างไร <button class="btn ghost sm" data-review="${esc(q.id)}">ประเมินผู้ซ่อม</button></div>` : ''; };
function reviewForm(id) {
  const q = D.requests.find(x => x.id === id); if (!q) return; const r = reviewOf(q) || {};
  const row = (k, l) => `<fieldset class="rv"><legend>${l}</legend>${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="rv-${k}" value="${n}" ${r[k] === n ? 'checked' : ''}><span>${n}</span></label>`).join('')}</fieldset>`;
  modal(`<h2>ประเมิน ${esc(targetOf(q))}</h2><p class="sub">${esc(q.id)} · ${esc(q.symptom)} · 1 = แย่ · 5 = ดีมาก</p>${row('quality', 'คุณภาพงาน (ซ่อมแล้วหาย)')}${row('speed', 'ตรงเวลา')}${row('service', 'การติดต่อและบริการ')}
    <div class="field"><label for="rvN">หมายเหตุ</label><input id="rvN" class="inp" maxlength="300" value="${esc(r.note || '')}"></div><div class="btns" style="margin-top:12px"><button class="btn" id="rvGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#rvGo').onclick = e => { const g = k => +($(`input[name=rv-${k}]:checked`)?.value || 0), v = { quality: g('quality'), speed: g('speed'), service: g('service'), note: $('#rvN').value.trim() || null };
    if (!v.quality || !v.speed || !v.service) return toast('ให้คะแนนครบทั้ง 3 ข้อ');
    saveOps(e.currentTarget, r.request_id ? sb.from('vendor_reviews').update(v).eq('request_id', id) : sb.from('vendor_reviews').insert({ request_id: id, target: targetOf(q), ...v }), 'บันทึกผลประเมินแล้ว'); };
}
// กลับมาเสียซ้ำ = เครื่องเดิมมีใบแจ้งซ่อมใหม่ภายใน 30 วันหลังปิดงาน
const isRepair = q => !['pmcal', 'purchase'].includes(q.job_type) && q.status !== 'cancelled' && !!q.machine_no;
const cameBack = q => isRepair(q) && D.requests.some(x => x.id !== q.id && isRepair(x) && x.machine_no === q.machine_no && new Date(x.created_at) > new Date(doneAt(q)) && new Date(x.created_at) - new Date(doneAt(q)) <= 30 * 864e5);
function vscorePage() {
  if (!D.hasOps) return opsOff;
  const by = {}; D.requests.filter(q => q.status === 'closed' && targetOf(q)).forEach(q => (by[targetOf(q)] ||= []).push(q));
  const rows = Object.entries(by).map(([t, js]) => { const rs = js.map(reviewOf).filter(Boolean), sl = js.filter(q => sla(q)), rep = js.filter(isRepair); return { t, n: js.length, rn: rs.length, avg: rs.length ? rs.reduce((a, r) => a + rAvg(r), 0) / rs.length : null, on: sl.length ? Math.round(sl.filter(q => sla(q).state !== 'late' && new Date(doneAt(q)) - new Date(q.created_at) <= SLA_DAYS[q.urgency] * 864e5 + (q.held_min || 0) * 6e4).length / sl.length * 100) : null, back: rep.filter(cameBack).length, rep: rep.length, cost: js.reduce((a, q) => a + Number(q.cost_thb || 0), 0) }; }).sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || b.n - a.n);
  const w = toReview();
  return `<h1>ประเมินผู้ซ่อม</h1><p class="sub">Vendor และหน่วยซ่อม RMT / FM · กลับมาเสียซ้ำ = เครื่องเดิมแจ้งซ่อมอีกภายใน 30 วันหลังปิดงาน</p>
    ${rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>ผู้ซ่อม</th><th>คะแนนเฉลี่ย</th><th>งานที่ปิด</th><th>เสร็จตรงเวลา</th><th>กลับมาเสียซ้ำ</th><th>ค่าใช้จ่ายรวม</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${esc(r.t)}</b></td><td>${r.avg == null ? '<span class="sub">ยังไม่มีผลประเมิน</span>' : `<span class="pill ${r.avg >= 4 ? 's-confirm' : r.avg >= 3 ? 's-wait' : 's-rej'}">${r.avg.toFixed(1)} / 5</span> <span class="sub">${r.rn} งาน</span>`}</td><td>${r.n}</td><td>${r.on == null ? '-' : r.on + '%'}</td><td>${r.rep ? `${r.back} / ${r.rep}` : '-'}</td><td>${money(r.cost)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีงานที่ปิดแล้วของ Vendor หรือ RMT / FM</div>'}
    ${w.length ? `<h3 class="sec">รอคุณประเมิน (${w.length})</h3><div class="gd-rows">${w.slice(0, 20).map(q => `<div class="box gd-r"><div><b>${esc(targetOf(q))}</b> · ${esc(q.symptom)}<div class="sub">${esc(q.id)} · ${esc(q.machine_no || '-')} · ปิด ${dmy(doneAt(q))}</div></div><button class="btn ghost sm" data-review="${esc(q.id)}">ประเมิน</button></div>`).join('')}</div>` : ''}`;
}

/* ---------- ประกัน / สัญญาบริการ ---------- */
const contractSoon = () => (D.contracts || []).filter(c => { const d = daysLeft(c.end_date); return d >= 0 && d <= 60; });
const contractsOf = m => (D.contracts || []).filter(c => c.machines.includes(m.machine_no) && daysLeft(c.end_date) >= 0 && (!c.start_date || daysLeft(c.start_date) <= 0));
const contractBox = m => contractsOf(m).map(c => { const v = D.vendors.find(x => x.name === c.vendor); return `<div class="ct"><b>${c.kind === 'ประกัน' ? 'ยังอยู่ในประกัน' : 'มีสัญญาบริการ'} ถึง ${dmy(c.end_date)}</b><span>${esc(c.vendor)}${v?.phone ? ` · <a href="${esc(telHref(String(v.phone).split(/[,/]/)[0].trim()))}">${esc(v.phone)}</a>` : ''}${c.ref_no ? ' · เลขที่ ' + esc(c.ref_no) : ''}${c.cover ? ' · ' + esc(c.cover) : ''} · ติดต่อก่อนเสียค่าซ่อม</span></div>`; }).join('');
function contractPage() {
  if (!D.hasOps) return opsOff;
  const pillC = c => { const d = daysLeft(c.end_date); return d < 0 ? '<span class="pill s-done">หมดแล้ว</span>' : d <= 60 ? `<span class="pill s-wait">อีก ${d} วัน</span>` : '<span class="pill s-confirm">ใช้ได้</span>'; };
  const rows = D.contracts.slice().sort((a, b) => (daysLeft(a.end_date) < 0) - (daysLeft(b.end_date) < 0) || a.end_date.localeCompare(b.end_date));
  return `<div class="h-row"><h1>ประกัน / สัญญาบริการ</h1><span class="sp"></span>${canPlan() ? '<button class="btn" data-ctedit="">+ เพิ่ม</button>' : ''}</div><p class="sub">ตอนแจ้งซ่อม ระบบเตือนให้ถ้าเครื่องยังอยู่ในประกันหรือสัญญา · เตือนก่อนหมดอายุ 60 วัน</p>
    ${rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>ผู้ให้บริการ</th><th>ประเภท</th><th>เครื่อง</th><th>หมดอายุ</th><th>มูลค่า</th></tr></thead><tbody>${rows.map(c => `<tr><td>${canPlan() ? `<a href="#" class="folio" data-ctedit="${c.id}">${esc(c.vendor)}</a>` : esc(c.vendor)}<div class="sub">${esc([c.ref_no, c.cover].filter(Boolean).join(' · '))}</div></td><td>${esc(c.kind)}</td><td>${esc(c.machines.join(', '))}</td><td>${dmy(c.end_date)} ${pillC(c)}</td><td>${money(c.amount)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีข้อมูลประกันหรือสัญญา</div>'}`;
}
function contractForm(id) {
  const c = id ? D.contracts.find(x => String(x.id) === String(id)) : { kind: 'ประกัน', machines: [] }; if (!c) return;
  const f = (k, l, t = 'text') => `<div class="field"><label for="ct-${k}">${l}</label><input id="ct-${k}" type="${t}" class="inp" value="${esc(c[k] ?? '')}" ${k === 'vendor' ? 'list="ctV"' : ''} ${t === 'number' ? 'min="0"' : ''}></div>`;
  modal(`<h2>${id ? 'แก้ไข' : 'เพิ่ม'}ประกัน / สัญญา</h2><div class="form"><div class="field"><label for="ct-kind">ประเภท</label><select id="ct-kind" class="inp">${opts(['ประกัน', 'สัญญาบริการ'], c.kind)}</select></div>${f('vendor', 'ผู้ให้บริการ *')}<datalist id="ctV">${D.vendors.map(v => `<option>${esc(v.name)}</option>`).join('')}</datalist>${f('ref_no', 'เลขที่สัญญา')}${f('amount', 'มูลค่า (บาท)', 'number')}${f('start_date', 'วันเริ่ม', 'date')}${f('end_date', 'วันหมดอายุ *', 'date')}
    <div class="field full"><label for="ct-cover">ครอบคลุมอะไร</label><input id="ct-cover" class="inp" value="${esc(c.cover || '')}" placeholder="เช่น ค่าแรงและอะไหล่ ยกเว้นวัสดุสิ้นเปลือง"></div>
    <div class="field full"><span class="flabel">เครื่อง *</span><div class="gd-ms">${D.machines.filter(m => m.status !== 'Inactive' || c.machines.includes(m.machine_no)).map(m => `<label><input type="checkbox" value="${esc(m.machine_no)}" ${c.machines.includes(m.machine_no) ? 'checked' : ''}> <b>${esc(m.machine_no)}</b> ${esc(m.machine_name || '')}</label>`).join('')}</div></div></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="ctGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button>${id ? '<button class="btn ghost bad-t" id="ctDel">ลบ</button>' : ''}</div>`, 'wide');
  $('#ctGo').onclick = e => { const g = k => $('#ct-' + k).value.trim() || null, row = { kind: g('kind'), vendor: g('vendor'), ref_no: g('ref_no'), amount: g('amount') == null ? null : Number(g('amount')), start_date: g('start_date'), end_date: g('end_date'), cover: g('cover'), machines: [...$$('.gd-ms input:checked')].map(i => i.value) };
    if (!row.vendor || !row.end_date) return toast('กรอกผู้ให้บริการและวันหมดอายุ'); if (!row.machines.length) return toast('เลือกเครื่องอย่างน้อย 1 เครื่อง'); if (row.start_date && row.start_date > row.end_date) return toast('วันเริ่มต้องไม่หลังวันหมดอายุ');
    saveOps(e.currentTarget, id ? sb.from('contracts').update(row).eq('id', id) : sb.from('contracts').insert(row), 'บันทึกแล้ว'); };
  $('#ctDel') && ($('#ctDel').onclick = e => { const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันลบ?'; return; } saveOps(b, sb.from('contracts').delete().eq('id', id), 'ลบแล้ว'); });
}

/* ---------- เครื่องเสียซ้ำ · MTBF ---------- */
const REPEAT_N = 3, REPEAT_DAYS = 90;
const failsOf = (no, days) => D.requests.filter(q => isRepair(q) && q.machine_no === no && Date.now() - new Date(q.created_at) <= days * 864e5);
const repeatList = () => D.machines.filter(m => m.status !== 'Inactive').map(m => ({ m, js: failsOf(m.machine_no, REPEAT_DAYS) })).filter(x => x.js.length >= REPEAT_N).sort((a, b) => b.js.length - a.js.length);
const repeatBox = m => { const js = isOp() ? [] : failsOf(m.machine_no, REPEAT_DAYS); return js.length >= REPEAT_N ? `<div class="gd-warn"><b>เสียซ้ำ ${js.length} ครั้งใน ${REPEAT_DAYS} วัน</b> ${esc([...new Set(js.map(q => q.symptom))].slice(0, 3).join(' · '))} · ควรหาสาเหตุหลักก่อนซ่อมแบบเดิม</div>` : ''; };
function repeatPage() {
  const first = Math.min(...D.requests.map(q => +new Date(q.created_at)), Date.now()), win = Math.min(365, Math.max(1, Math.ceil((Date.now() - first) / 864e5)));
  const l = repeatList(), all = D.machines.filter(m => m.status !== 'Inactive').map(m => { const js = failsOf(m.machine_no, 365), dn = js.reduce((a, q) => a + Number(q.downtime_min || 0), 0); return { m, n: js.length, dn, mtbf: js.length ? Math.max(0, win - dn / 1440) / js.length : null, cost: js.reduce((a, q) => a + Number(q.cost_thb || 0), 0) }; }).filter(x => x.n).sort((a, b) => a.mtbf - b.mtbf);
  const a = no => `<a href="?m=${encodeURIComponent(no)}" class="folio" data-scan="${esc(no)}">${esc(no)}</a>`;
  return `<h1>เครื่องเสียซ้ำ</h1><p class="sub">แจ้งซ่อมตั้งแต่ ${REPEAT_N} ครั้งขึ้นไปใน ${REPEAT_DAYS} วัน</p>
    ${l.length ? `<div class="gd-rows">${l.map(({ m, js }) => `<div class="box gd-r"><div><b>${a(m.machine_no)} ${esc(m.machine_name || '')}</b> <span class="pill s-rej">${js.length} ครั้ง</span><div class="sub">${js.slice(0, 5).map(q => `${dmy(q.created_at)} ${esc(q.symptom)}`).join('<br>')}</div></div></div>`).join('')}</div>` : '<div class="empty">ไม่มีเครื่องเสียซ้ำ</div>'}
    <h3 class="sec">MTBF: ใช้งานได้เฉลี่ยกี่วันก่อนเสียอีกครั้ง</h3><p class="sub">(${win} วันที่มีข้อมูล − เวลาหยุดซ่อม) ÷ จำนวนครั้งที่แจ้งซ่อม · นับตามปฏิทิน ไม่ใช่ชั่วโมงเดินเครื่อง · ยิ่งมากยิ่งดี</p>
    ${all.length ? `<div class="tbl-wrap"><table><thead><tr><th>เครื่อง</th><th>MTBF (วัน)</th><th>แจ้งซ่อม</th><th>Downtime (ชม.)</th><th>ค่าซ่อม</th></tr></thead><tbody>${all.map(x => `<tr><td>${a(x.m.machine_no)} ${esc(x.m.machine_name || '')}</td><td><b>${x.mtbf.toFixed(0)}</b></td><td>${x.n}</td><td>${(x.dn / 60).toFixed(1)}</td><td>${money(x.cost)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีประวัติซ่อม</div>'}`;
}

/* ---------- งบประมาณรายปี ---------- */
const BKIND = { PM: 'PM', CAL: 'CAL', REPAIR: 'งานซ่อม', PURCHASE: 'อะไหล่ / คำขอซื้อ' };
const bKindOf = q => q.job_type === 'pmcal' ? (q.pmcal_kind === 'CAL' ? 'CAL' : 'PM') : q.job_type === 'purchase' ? 'PURCHASE' : 'REPAIR';
// ประมาณการ PM / CAL ของปี: จำนวนรอบ × ค่าใช้จ่ายครั้งล่าสุดที่มีราคา
function forecast(y) {
  const o = { PM: 0, CAL: 0, miss: 0 };
  planList().forEach(x => { const last = D.requests.filter(q => q.job_type === 'pmcal' && q.status === 'closed' && q.machine_no === x.m.machine_no && q.pmcal_kind === x.kind && Number(q.cost_thb) > 0).sort((a, b) => new Date(doneAt(b)) - new Date(doneAt(a)))[0];
    let n = 0; for (let d = x.next; +d.slice(0, 4) <= y; d = addMonths(d, x.iv)) if (+d.slice(0, 4) === y) n++;
    if (n && !last) o.miss++; o[x.kind] += n * Number(last?.cost_thb || 0); });
  return o;
}
function budgetPage() {
  if (!D.hasOps) return opsOff;
  const now = new Date().getFullYear(), y = S.bgYear || now, f = forecast(y), sum = a => a.reduce((t, q) => t + q, 0);
  const rows = Object.keys(BKIND).map(k => { const js = D.requests.filter(q => bKindOf(q) === k), bud = D.budgets.find(b => b.year === y && b.kind === k)?.amount;
    return { k, bud: bud == null ? null : Number(bud), used: sum(js.filter(q => q.status === 'closed' && new Date(doneAt(q)).getFullYear() === y).map(q => Number(q.cost_thb || 0))), hold: y === now ? sum(js.filter(q => OPEN(q.status)).map(q => Number(q.quotation_amount || 0))) : 0 }; });
  const tot = rows.reduce((a, r) => ({ bud: a.bud + (r.bud || 0), used: a.used + r.used, hold: a.hold + r.hold }), { bud: 0, used: 0, hold: 0 });
  const card = (l, r) => { const left = (r.bud || 0) - r.used - r.hold, p = v => r.bud ? Math.min(100, v / r.bud * 100) : 0; return `<div class="box bg"><div class="h-row" style="margin:0"><h3 style="margin:0">${l}</h3><span class="sp"></span>${r.bud == null ? `<span class="pill s-done">${l === 'รวมทั้งปี' ? 'ตั้งงบให้ครบทุกหมวดก่อน' : 'ยังไม่ตั้งงบ'}</span>` : left < 0 ? `<span class="pill s-rej">เกินงบ ${money(-left)}</span>` : `<span class="pill ${left < r.bud * .1 ? 's-wait' : 's-confirm'}">เหลือ ${money(left)}</span>`}</div>
    <div class="bgb"><i style="width:${p(r.used)}%"></i><u style="width:${Math.min(100 - p(r.used), p(r.hold))}%"></u></div><div class="sub">ใช้แล้ว <b>${money(r.used)}</b> · รอจ่าย ${money(r.hold)} · งบ ${r.bud == null ? '-' : money(r.bud)}</div></div>`; };
  return `<div class="h-row"><h1>งบประมาณ ${y}</h1><span class="sp"></span><select id="bgY" class="inp" style="width:auto" aria-label="ปี">${[now - 1, now, now + 1].map(v => `<option ${v === y ? 'selected' : ''}>${v}</option>`).join('')}</select>${canPlan() ? '<button class="btn" id="bgSet">ตั้งงบ</button>' : ''}</div>
    <p class="sub">ใช้แล้ว = ค่าใช้จ่ายของใบงานที่ปิดในปีนี้ · รอจ่าย = ราคาในใบเสนอราคาของงานที่ยังไม่ปิด</p>
    <div class="grid2">${card('รวมทั้งปี', { ...tot, bud: rows.every(r => r.bud != null) ? tot.bud : null })}${rows.map(r => card(BKIND[r.k], r)).join('')}</div>
    <div class="box" style="margin-top:14px"><h3>ประมาณการ PM / CAL ปี ${y}</h3><p>PM <b>${money(f.PM)}</b> · CAL <b>${money(f.CAL)}</b></p><p class="sub">คิดจากรอบที่ยังเหลือในปีนั้น × ค่าใช้จ่ายครั้งล่าสุดของแต่ละเครื่อง${f.miss ? ` · อีก ${f.miss} แผนยังไม่เคยมีราคา จึงไม่ได้รวม` : ''}</p></div>`;
}
function budgetForm(y) {
  const v = k => D.budgets.find(b => b.year === y && b.kind === k)?.amount ?? '', f = forecast(y);
  modal(`<h2>ตั้งงบปี ${y}</h2><div class="form">${Object.entries(BKIND).map(([k, l]) => `<div class="field"><label for="bg-${k}">${l} (บาท)</label><input id="bg-${k}" type="number" min="0" class="inp" value="${esc(v(k))}">${f[k] ? `<small class="sub">ประมาณการ ${money(f[k])}</small>` : ''}</div>`).join('')}</div><div class="btns" style="margin-top:12px"><button class="btn" id="bgGo">บันทึก</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#bgGo').onclick = e => { const rows = Object.keys(BKIND).filter(k => $('#bg-' + k).value !== '').map(k => ({ id: y + '-' + k, year: y, kind: k, amount: Number($('#bg-' + k).value) })); if (!rows.length) return toast('ใส่งบอย่างน้อย 1 ช่อง'); if (rows.some(r => !(r.amount >= 0))) return toast('งบต้องไม่ติดลบ'); saveOps(e.currentTarget, sb.from('budgets').upsert(rows), 'บันทึกงบแล้ว'); };
}
function bindOps() {
  bindDuty();
  $$('[data-cwt]').forEach(b => b.onclick = () => { S.cwT = b.dataset.cwt; render(); }); $$('[data-cwg]').forEach(b => b.onclick = () => { S.cwG = b.dataset.cwg; if (S.cwG && !KSH[S.cwG].includes(S.cwS)) S.cwS = ''; if (S.cwY && !skItems(S.cwG).some(m => typOf(m) === S.cwY)) S.cwY = ''; render(); });
  $$('#main [data-cut]').forEach(b => b.onclick = () => { S.cwCut = { ...S.cwCut, [b.dataset.cut]: !skCut(b.dataset.cut) }; render(); }); $('#cwAll') && ($('#cwAll').onclick = () => { S.cwAll = true; render(); });
  $$('#main .cw-x').forEach(d => d.ontoggle = () => { S.cwOpen = { ...S.cwOpen, [d.dataset.cwo]: d.open }; }); if ($('.cw-me')) $('.cw-me').ontoggle = e => { S.cwMe = e.target.open; }; if ($('.cw-fl')) $('.cw-fl').ontoggle = e => { S.cwFl = e.target.open; };
  $$('[data-rate]').forEach(b => b.onclick = () => rateForm(b.dataset.rate)); $('#cwShift') && ($('#cwShift').onclick = crewShiftForm); $('#cwSet') && ($('#cwSet').onclick = crewSetup); $('#cwXls') && ($('#cwXls').onclick = crewXls); $('#cwY') && ($('#cwY').onchange = e => { S.cwY = e.target.value; render(); });
  if ($('#mxW')) { $('#mxW').scrollTo(S.mxX || 0, S.mxT || 0); $('#mxW').onscroll = e => { S.mxX = e.target.scrollLeft; S.mxT = e.target.scrollTop; }; } $$('[data-cws]').forEach(b => b.onclick = () => { S.cwS = b.dataset.cws; render(); });
  $$('[data-cwp]').forEach(b => b.onclick = () => crewForm(b.dataset.cwp)); $$('[data-cwm]').forEach(b => b.onclick = () => crewMachineForm(b.dataset.cwm));
  $('#cwQ') && ($('#cwQ').oninput = e => { S.cwQ = e.target.value; clearTimeout(S.cwX); S.cwX = setTimeout(() => { render(); const i = $('#cwQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); });
  const on = (sel, fn) => $$(sel).forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); fn(b); });
  on('[data-bknew]', b => bookForm(b.dataset.bknew)); on('[data-bkday]', b => { S.bkDay = b.dataset.bkday; render(); const h = b.classList.contains('cday') && $('#bkDayBox .h-row'); if (h && h.getBoundingClientRect().bottom > innerHeight - 160) h.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
  $('#bkF') && ($('#bkF').onchange = e => { S.bkM = e.target.value; render(); }); $('#bkMy') && ($('#bkMy').onclick = () => { S.bkMine = !S.bkMine; render(); });
  on('[data-bkdel]', b => { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันยกเลิก?'; return; } saveOps(b, sb.from('bookings').delete().eq('id', b.dataset.bkdel), 'ยกเลิกจองแล้ว'); });
  on('#snNew', shiftForm); on('[data-snack]', b => saveOps(b, sb.rpc('shift_mark', { p_id: +b.dataset.snack, p_done: false }), 'รับทราบแล้ว')); on('[data-sndone]', b => saveOps(b, sb.rpc('shift_mark', { p_id: +b.dataset.sndone, p_done: true }), 'ปิดเรื่องแล้ว')); on('[data-sndel]', b => saveOps(b, sb.from('shift_notes').delete().eq('id', b.dataset.sndel), 'ลบแล้ว'));
  on('[data-review]', b => reviewForm(b.dataset.review)); on('[data-ctedit]', b => contractForm(b.dataset.ctedit));
  $('#bgY') && ($('#bgY').onchange = e => { S.bgYear = +e.target.value; render(); }); on('#bgSet', () => budgetForm(S.bgYear || new Date().getFullYear()));
}

/* ---------- ผลสอบเทียบ (CAL): ค่าที่วัดได้เทียบเกณฑ์ · ผลล่าสุดไม่ผ่าน = ห้ามใช้เครื่อง ---------- */
const CALV = { pass: ['ผ่าน', 's-confirm'], limited: ['ผ่านแบบจำกัดการใช้', 's-wait'], fail: ['ไม่ผ่าน · ห้ามใช้', 's-rej'] };
const calOf = no => (D.cal || []).filter(r => r.machine_no === no);      // ใหม่ก่อน
const calBan = no => { const r = calOf(no)[0]; return r && r.verdict === 'fail' ? r : null; };
const calShow = m => D.hasCal && !!(m.cal_interval_month || m.cal_last_date || calOf(m.machine_no).length);
const canCal = m => D.hasCal && !isOp() && (canFD(m.machine_no) || m.responsibility === S.me.email);
const calPill = r => `<span class="pill ${CALV[r.verdict][1]}">${CALV[r.verdict][0]}</span>`;
const n6 = v => v == null || v === '' ? '-' : String(+Number(v).toFixed(6));
const calLimit = p => p.tk === 'pct' ? Math.abs(p.ref) * p.tol / 100 : Number(p.tol);
const calOk = p => Math.abs(p.read - p.ref) <= calLimit(p) + 1e-9;
const calNgText = r => (r.points || []).filter(p => !p.ok).map(p => `${p.t} ที่ ${n6(p.ref)} ${p.u || ''} อ่านได้ ${n6(p.read)} (เกณฑ์ ±${n6(p.tol)}${p.tk === 'pct' ? '%' : ''})`).join(' / ');
function calBanBox(m, act) {
  const r = calBan(m.machine_no), last = calOf(m.machine_no)[0];
  if (!r) return last?.verdict === 'limited' ? `<div class="ban lim" role="note"><b>ใช้ได้แบบจำกัด</b><span>${esc(last.note || '')} · สอบเทียบ ${dmy(last.cal_date)}</span></div>` : '';
  const fixing = D.requests.some(q => q.machine_no === m.machine_no && OPEN(q.status) && !['pmcal', 'purchase'].includes(q.job_type));
  return `<div class="ban" role="alert"><b>ห้ามใช้เครื่องนี้</b><span>สอบเทียบไม่ผ่าน ${dmy(r.cal_date)}${r.note ? ' · ' + esc(r.note) : ''}</span><small>ใช้ได้อีกครั้งเมื่อบันทึกผลสอบเทียบใหม่ที่ผ่าน</small>
    ${act && canReport() && !fixing ? `<button class="btn sm" data-calrep="${esc(r.id)}">แจ้งซ่อมจากผลสอบเทียบ</button>` : act && fixing ? '<small>มีใบแจ้งซ่อมเปิดอยู่แล้ว</small>' : ''}</div>`;
}
function calCard(m) {
  if (!calShow(m)) return '';
  const rs = calOf(m.machine_no);
  return `<section class="box" id="mCal"><div class="dash-h"><h3>ผลสอบเทียบ (${rs.length})</h3>${canCal(m) ? `<button class="btn ghost sm" data-calnew="${esc(m.machine_no)}">+ บันทึกผลสอบเทียบ</button>` : ''}</div>
    ${rs.length ? `<div class="tbl-wrap"><table><thead><tr><th>วันที่</th><th>ผล</th><th>จุดที่วัด</th><th>เลขที่ Certificate</th><th>ผู้สอบเทียบ</th></tr></thead><tbody>${rs.map(r => `<tr class="click" data-calres="${esc(r.id)}"><td class="num"><a href="#" class="folio" onclick="return false">${dmy(r.cal_date)}</a></td><td>${calPill(r)}</td><td>${r.points.length ? `${r.points.length} จุด${r.ng_count ? ` · <b class="bad-t">ไม่ผ่าน ${r.ng_count}</b>` : ''}` : '<span class="sub">ไม่ได้กรอก</span>'}</td><td class="mono">${esc(r.cert_no || '-')}</td><td>${esc(r.lab || '-')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ยังไม่มีผลสอบเทียบในระบบ</div>'}</section>`;
}
function calDetail(r) {
  return `<dl class="kv">${[['วันที่สอบเทียบ', dmy(r.cal_date)], ['เลขที่ Certificate', esc(r.cert_no || '-')], ['ผู้สอบเทียบ', esc(r.lab || '-')], ['หมายเหตุ', esc(r.note || '-')], ['บันทึกโดย', `${esc(nm(r.actor))} · ${fd(r.created_at)}`]].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    ${r.points.length ? `<div class="tbl-wrap"><table class="cal-t"><thead><tr><th>รายการ</th><th class="num">ค่ามาตรฐาน</th><th class="num">อ่านได้</th><th class="num">ค่าผิดพลาด</th><th class="num">เกณฑ์</th><th class="num">ความไม่แน่นอน</th><th>ผล</th></tr></thead><tbody>${r.points.map(p => `<tr><td>${esc(p.t)}</td><td class="num">${n6(p.ref)} ${esc(p.u)}</td><td class="num">${n6(p.read)} ${esc(p.u)}</td><td class="num">${p.err > 0 ? '+' : ''}${n6(p.err)}</td><td class="num">±${n6(p.tol)}${p.tk === 'pct' ? '%' : ''}</td><td class="num">${p.unc == null ? '-' : '±' + n6(p.unc)}</td><td><span class="pill ${p.ok ? 's-confirm' : 's-rej'}">${p.ok ? 'ผ่าน' : 'ไม่ผ่าน'}</span></td></tr>`).join('')}</tbody></table></div>` : ''}`;
}
function calView(id) {
  const r = (D.cal || []).find(x => String(x.id) === String(id)); if (!r) return;
  modal(`<div class="h-row" style="margin:0 0 8px"><h2 style="margin:0;flex:1">ผลสอบเทียบ ${esc(r.machine_no)}</h2>${calPill(r)}<button class="btn ghost" data-close>ปิด</button></div>${calDetail(r)}
    <div class="btns" style="margin-top:12px">${(r.files || []).map((f, i) => `<button class="btn ghost sm" data-calfile="${i}">เปิด ${esc(f.name)}</button>`).join('')}${r.request_id ? `<button class="btn ghost sm" id="calJob">ใบงาน ${esc(r.request_id)}</button>` : ''}${isAdmin() ? '<button class="btn ghost sm bad-t" id="calDel">ลบผลนี้</button>' : ''}</div>`, 'wide');
  $$('#modal [data-calfile]').forEach(b => b.onclick = async () => { const { data, error } = await sb.storage.from('request-photos').createSignedUrl(r.files[b.dataset.calfile].path, 600); if (error) return fail(error); window.open(data.signedUrl, '_blank', 'noopener'); });
  $('#calJob') && ($('#calJob').onclick = () => { closeModal(); openDetail(r.request_id); });
  $('#calDel') && ($('#calDel').onclick = async e => {
    const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันลบ? (รอบ CAL ของเครื่องไม่เปลี่ยน)'; return; }
    const { error } = await sb.from('cal_results').delete().eq('id', r.id); if (error) return fail(error);
    closeModal(); toast('ลบผลสอบเทียบแล้ว'); reload();
  });
}
function calReport(id) {
  const r = (D.cal || []).find(x => String(x.id) === String(id)); if (!r) return;
  S.prefill = r.machine_no; S.prefillSym = `สอบเทียบไม่ผ่าน ${dmy(r.cal_date)}: ` + [calNgText(r), r.note].filter(Boolean).join(' · ');
  closeModal(); S.view = 'new'; render(); window.scrollTo(0, 0);
}
const calRow = (p = {}) => `<div class="cr-row"><label class="cr-t"><span>รายการ / ย่าน</span><input class="inp" data-c="t" value="${esc(p.t || '')}" placeholder="เช่น แรงดึง"></label><label><span>หน่วย</span><input class="inp" data-c="u" value="${esc(p.u || '')}" placeholder="N"></label>
  ${[['ref', 'ค่ามาตรฐาน', p.ref], ['read', 'ค่าที่อ่านได้', p.read], ['tol', 'เกณฑ์ ±', p.tol]].map(([k, l, v]) => `<label><span>${l}</span><input class="inp" data-c="${k}" type="number" step="any" ${k === 'tol' ? 'min="0"' : ''} value="${v ?? ''}"></label>`).join('')}
  <label><span>เกณฑ์เป็น</span><select class="inp" data-c="tk"><option value="abs">ตามหน่วย</option><option value="pct" ${p.tk === 'pct' ? 'selected' : ''}>% มาตรฐาน</option></select></label><label><span>ความไม่แน่นอน ±</span><input class="inp" data-c="unc" type="number" step="any" min="0" value="${p.unc ?? ''}"></label>
  <div class="cr-end"><b class="cr-res" aria-live="polite">-</b><button type="button" class="attx" data-crdel aria-label="ลบจุดนี้">×</button></div></div>`;
// ช่องกรอกผล: จุดวัดและเกณฑ์ดึงจากครั้งก่อน เหลือกรอกแค่ค่าที่อ่านได้
function calFields(no, q) {
  const prev = calOf(no).find(r => r.points.length), pts = prev ? prev.points.map(p => ({ t: p.t, u: p.u, ref: p.ref, tol: p.tol, tk: p.tk })) : [{}];
  return `<div class="form"><div class="field"><label for="crDate">วันที่สอบเทียบ (ตามใบ Certificate) *</label><input id="crDate" class="inp" type="date" max="${todayStr()}" value="${q?.vendor_date && q.vendor_date <= todayStr() ? q.vendor_date : ''}"></div>
    <div class="field"><label for="crCert">เลขที่ Certificate</label><input id="crCert" class="inp"></div>
    <div class="field"><label for="crLab">ผู้สอบเทียบ / Lab</label><input id="crLab" class="inp" value="${esc(q?.vendor || calOf(no)[0]?.lab || '')}"></div></div>
    <p class="sub" style="margin:10px 0 6px">${prev ? `จุดวัดและเกณฑ์ดึงมาจากครั้งก่อน (${dmy(prev.cal_date)}) กรอกค่าที่อ่านได้ใหม่` : 'กรอกจุดวัดตามใบ Certificate ครั้งหน้าระบบจะดึงจุดและเกณฑ์มาให้'} · ผ่านเมื่อผลต่างไม่เกินเกณฑ์ (ไม่นำความไม่แน่นอนมาคิด)</p>
    <div id="crRows">${pts.map(calRow).join('')}</div><button type="button" class="btn ghost sm" id="crAdd">+ เพิ่มจุดวัด</button>
    <div class="form" style="margin-top:12px"><div class="field"><label for="crVerdict">สรุปผล *</label><select id="crVerdict" class="inp"><option value="">— เลือกผล —</option>${Object.entries(CALV).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select></div>
    <div class="field"><label for="crNote" id="crNoteL">หมายเหตุ</label><input id="crNote" class="inp"></div></div>`;
}
const crRead = el => { const o = {}; el.querySelectorAll('[data-c]').forEach(i => { const v = i.value.trim(); o[i.dataset.c] = ['ref', 'read', 'tol', 'unc'].includes(i.dataset.c) ? (v === '' ? null : Number(v)) : v; }); return o; };
const crFull = p => p.ref != null && p.read != null && p.tol != null;
function calWire() {
  const box = $('#crRows'), vd = $('#crVerdict'); let touched = false;
  const upd = () => {
    const ps = [...box.children].map(el => { const p = crRead(el), r = el.querySelector('.cr-res'), f = crFull(p), k = f && calOk(p); r.textContent = f ? (k ? 'ผ่าน' : 'ไม่ผ่าน') : '-'; r.className = 'cr-res ' + (f ? (k ? 'ok-t' : 'bad-t') : 'sub'); return f ? k : null; });
    const ng = ps.includes(false);
    vd.querySelector('[value=pass]').disabled = ng;
    if (!touched || (ng && vd.value === 'pass')) vd.value = ng ? 'fail' : ps.length && ps.every(x => x === true) ? 'pass' : '';
    $('#crNoteL').textContent = vd.value === 'limited' ? 'ช่วงหรือเงื่อนไขที่ใช้ได้ *' : vd.value === 'fail' && !ng ? 'เหตุผลที่ไม่ผ่าน *' : 'หมายเหตุ';
  };
  box.oninput = box.onchange = upd;
  box.onclick = e => { const x = e.target.closest('[data-crdel]'); if (x) { x.closest('.cr-row').remove(); upd(); } };
  $('#crAdd').onclick = () => { const l = box.lastElementChild ? crRead(box.lastElementChild) : {}; box.insertAdjacentHTML('beforeend', calRow({ t: l.t, u: l.u, tol: l.tol, tk: l.tk })); upd(); };
  vd.onchange = () => { touched = true; upd(); };
  upd();
}
function readCal() {
  const v = id => $('#' + id).value.trim(), no = m => { toast(m); return null; };
  if (!v('crDate')) return no('กรอกวันที่สอบเทียบ');
  if (v('crDate') > todayStr()) return no('วันที่สอบเทียบเป็นวันในอนาคตไม่ได้');
  const points = [];
  for (const [i, el] of [...$('#crRows').children].entries()) {
    const p = crRead(el);
    if (!p.t && p.ref == null && p.read == null && p.tol == null) continue;      // แถวว่าง
    if (!p.t || !crFull(p)) return no(`จุดที่ ${i + 1} กรอกไม่ครบ (รายการ ค่ามาตรฐาน ค่าที่อ่านได้ เกณฑ์) หรือกด × เพื่อลบจุดนี้`);
    if (p.tol < 0 || p.unc < 0) return no(`จุดที่ ${i + 1} เกณฑ์และความไม่แน่นอนต้องไม่ติดลบ`);
    points.push(p);
  }
  const verdict = v('crVerdict'), ng = points.some(p => !calOk(p));
  if (!verdict) return no('เลือกสรุปผลสอบเทียบ');
  if (verdict === 'limited' && !v('crNote')) return no('ระบุช่วงหรือเงื่อนไขที่ใช้งานได้');
  if (verdict === 'fail' && !ng && !v('crNote')) return no('ระบุเหตุผลที่ไม่ผ่าน');
  return { cal_date: v('crDate'), cert_no: v('crCert') || null, lab: v('crLab') || null, points, verdict, note: v('crNote') || null };
}
// บันทึกผลจากหน้าเครื่อง (ผลย้อนหลัง หรือสอบเทียบใหม่หลังซ่อม ที่ไม่ได้ผ่านใบงาน CAL)
function calForm(no) {
  const m = M(no), job = D.requests.find(q => q.machine_no === no && q.job_type === 'pmcal' && q.pmcal_kind === 'CAL' && OPEN(q.status));
  modal(`<div class="h-row" style="margin:0 0 4px"><h2 style="margin:0;flex:1">บันทึกผลสอบเทียบ · ${esc(no)}</h2><button class="btn ghost" data-close>ปิด</button></div><p class="sub" style="margin-top:0">${esc(m.machine_name || '')}</p>
    ${job ? `<div class="note" style="margin-bottom:10px">มีใบงาน CAL ${esc(job.id)} เปิดอยู่ ถ้าเป็นผลของรอบนี้ ให้กรอกตอนปิดใบงาน ไม่ต้องกรอกที่นี่</div>` : ''}
    ${calFields(no)}<div class="field" style="margin-top:10px"><label for="crFiles">ใบ Certificate (PDF / รูป)</label><input id="crFiles" class="inp" type="file" accept=".pdf,image/*" multiple></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="crGo">บันทึกผลสอบเทียบ</button></div>`, 'wide');
  calWire();
  $('#crGo').onclick = async () => {
    const r = readCal(); if (!r) return;
    const go = $('#crGo'); go.disabled = true;
    try {
      const files = await uploadFiles('cal/' + no.replace(/[^\w.\-]+/g, '_'), 'cert', filesOf('crFiles'));
      const { error } = await sb.from('cal_results').insert({ machine_no: no, ...r, files }); if (error) throw error;
      closeModal(); await reload();
      const ban = calBan(no); toast(ban ? `บันทึกแล้ว · เครื่อง ${no} ขึ้นสถานะห้ามใช้` : 'บันทึกผลสอบเทียบแล้ว');
    } catch (e) { go.disabled = false; fail(e); }
  };
}

/* ---------- แผนผังโรงงาน: หมุดเครื่อง สีตามผลตรวจก่อนใช้งานวันนี้ ---------- */
const PINTXT = { todo: 'ยังไม่ตรวจ', ng: 'พบ NG', ok: 'ตรวจแล้ว ปกติ', na: 'ไม่ต้องตรวจวันนี้' };
const pinSt = m => { if (!ckOf(m)) return 'na'; const k = ckCell(m, todayIso()); return ['idle', 'down'].includes(k) ? 'na' : k; };
function mapPage() {
  const head = extra => `<div class="h-row"><h1>แผนผังเครื่อง</h1>${extra || ''}</div>`;
  if (!D.hasMap) return head() + '<div class="empty">ยังไม่ได้เปิดใช้ · ผู้ดูแลระบบ รัน supabase/install.sql ใน Supabase</div>';
  if (!D.plans.length) return head() + `<div class="empty">ยังไม่มีผังโรงงาน${isAdmin() ? '<br><button class="btn" data-mpnew="1" style="margin-top:12px">+ เพิ่มผังแรก</button>' : ' · แจ้งผู้ดูแลระบบให้อัปโหลดรูปผัง'}</div>`;
  const cur = D.plans.find(x => x.id === S.mapPlan) || D.plans[0]; S.mapPlan = cur.id;
  const edit = !!S.mapEdit && isAdmin(), zoom = S.mapZoom || 1;
  const ms = D.machines.filter(m => m.map_plan === cur.id && m.map_x != null && m.map_y != null && m.status !== 'Inactive');
  const cnt = k => ms.filter(m => pinSt(m) === k).length;
  const show = ms.filter(m => edit || !S.mapTodo || ['todo', 'ng'].includes(pinSt(m)));
  const pins = show.map(m => { const k = pinSt(m); return `<button class="pin p-${k} ${S.mapPick === m.machine_no ? 'picked' : ''}" style="left:${(m.map_x * 100).toFixed(2)}%;top:${(m.map_y * 100).toFixed(2)}%" data-pin="${esc(m.machine_no)}" title="${esc(m.machine_no + ' · ' + (m.machine_name || '') + ' · ' + PINTXT[k])}" aria-label="${esc(m.machine_no)} ${PINTXT[k]}"><i></i><span>${esc(m.machine_no)}</span></button>`; }).join('');
  const others = D.machines.filter(m => m.status !== 'Inactive' && !(m.map_plan === cur.id && m.map_x != null));
  const pick = S.mapPick ? M(S.mapPick) : null;
  const editBar = edit ? `<div class="map-edit">
      <div class="map-ed1"><b>ปักหมุด</b><span class="sub">${pick ? `เลือก <b class="mono">${esc(pick.machine_no)}</b> แล้ว · คลิกจุดบนผังเพื่อวาง` : 'เลือกเครื่องจากรายการ หรือคลิกหมุดบนผังเพื่อย้าย แล้วคลิกจุดบนผัง'}</span>
        ${pick && pick.map_plan === cur.id && pick.map_x != null ? `<button class="btn ghost sm bad-t" data-pinrm="${esc(pick.machine_no)}">เอาหมุดออก</button>` : ''}${pick ? '<button class="btn ghost sm" data-pinpick="">ยกเลิก</button>' : ''}</div>
      <label class="sr" for="mapQ">ค้นหาเครื่อง</label><input id="mapQ" class="search" placeholder="ค้นหาเครื่องที่ยังไม่ได้ปักบนผังนี้ (${others.length})">
      <div class="map-list">${others.map(m => `<button class="${S.mapPick === m.machine_no ? 'on' : ''}" data-pinpick="${esc(m.machine_no)}" data-q="${ckQ(m)}"><b class="mono">${esc(m.machine_no)}</b> ${esc(m.machine_name || '')}${m.map_plan ? ` <span class="sub">(อยู่ผัง ${esc((D.plans.find(x => x.id === m.map_plan) || {}).name || '')})</span>` : ''}</button>`).join('')}</div>
    </div>` : '';
  return head(`<span class="sp"></span>${isAdmin() ? `<button class="btn ${edit ? '' : 'ghost'}" data-mapedit="1">${edit ? 'เสร็จสิ้น' : 'แก้ไขผัง / ปักหมุด'}</button>${moreMenu([`<button class="mi" data-mpset="${esc(cur.id)}">ตั้งค่าผังนี้ (ชื่อ / รูป)</button>`, '<button class="mi" data-mpnew="1">+ เพิ่มผังใหม่</button>'])}` : ''}`) + `
    ${D.plans.length > 1 ? `<div class="map-plans" role="tablist">${D.plans.map(x => `<button role="tab" aria-selected="${x.id === cur.id}" class="${x.id === cur.id ? 'on' : ''}" data-plan="${esc(x.id)}">${esc(x.name)}<span class="tn">${D.machines.filter(m => m.map_plan === x.id && m.status !== 'Inactive' && pinSt(m) === 'todo').length || ''}</span></button>`).join('')}</div>` : ''}
    <div class="map-bar"><span class="lg todo"><i></i>ยังไม่ตรวจ <b>${cnt('todo')}</b></span><span class="lg ng"><i></i>พบ NG <b>${cnt('ng')}</b></span><span class="lg ok"><i></i>ปกติ <b>${cnt('ok')}</b></span><span class="lg na"><i></i>ไม่ต้องตรวจ <b>${cnt('na')}</b></span>
      <label class="map-only"><input type="checkbox" id="mapTodo" ${S.mapTodo ? 'checked' : ''}> แสดงเฉพาะที่ต้องดู</label>
      <span class="sp"></span><span class="map-zoom"><button class="iconbtn ghosty" data-mapzoom="-1" aria-label="ย่อ">−</button><span>${Math.round(zoom * 100)}%</span><button class="iconbtn ghosty" data-mapzoom="1" aria-label="ขยาย">+</button></span></div>
    ${editBar}
    <div class="map-wrap"><div class="map-cv ${edit ? 'edit' : ''} ${edit && pick ? 'placing' : ''}" id="mapCv" style="width:${zoom * 100}%">${cur.image_path ? imgTag(cur.image_path, 'ผัง ' + cur.name, 'map-img') : '<div class="map-noimg">ยังไม่มีรูปผัง · กด ⋯ → ตั้งค่าผังนี้ เพื่ออัปโหลด</div>'}${pins}</div></div>
    <p class="sub">${edit ? 'ตำแหน่งบันทึกทันทีที่วางหมุด' : 'แตะหมุดเพื่อตรวจ หรือดูผลตรวจวันนี้ · หมุดที่กะพริบ = ยังไม่ได้ตรวจ'}</p>`;
}
function planForm(id) {
  const x = id ? D.plans.find(p => p.id === id) : null;
  modal(`<div class="h-row" style="margin:0 0 4px"><h2 style="margin:0;flex:1">${x ? 'ตั้งค่าผัง' : 'เพิ่มผังใหม่'}</h2><button class="btn ghost" data-close>ยกเลิก</button></div>
    <div class="field"><label for="plName">ชื่อผัง</label><input id="plName" class="inp" value="${esc(x?.name || '')}" placeholder="เช่น ชั้น 1 · Extruder Area"></div>
    <div class="field"><label for="plImg">รูปผังโรงงาน ${x?.image_path ? '(เลือกใหม่ถ้าจะเปลี่ยน · หมุดเดิมอยู่ตำแหน่งเดิมตามสัดส่วน)' : ''}</label><input id="plImg" type="file" accept="image/*"><span class="sub">ใช้รูป Layout จาก PDF / ภาพถ่าย / ภาพหน้าจอก็ได้ ระบบย่อเหลือด้านยาว 2,400 px</span></div>
    <div class="btns" style="margin-top:12px"><button class="btn" id="plGo2">บันทึก</button>${x ? '<button class="btn ghost bad-t" id="plDel">ลบผังนี้</button>' : ''}</div>`);
  $('#plGo2').onclick = async () => {
    const name = $('#plName').value.trim(), f = $('#plImg').files[0];
    if (!name) return toast('ใส่ชื่อผัง'); if (!x && !f) return toast('เลือกรูปผัง');
    $('#plGo2').disabled = true;
    try {
      const pid = x?.id || 'plan-' + Date.now().toString(36);
      const up = f ? await uploadFiles('plans/' + pid, 'plan', [f], 2400) : [];
      const row = { id: pid, name, sort: x ? x.sort : D.plans.length, updated_at: new Date().toISOString() }; if (up[0]) row.image_path = up[0].path;
      const { error } = await sb.from('floor_plans').upsert(row); if (error) throw error;
      S.mapPlan = pid; closeModal(); toast('บันทึกผังแล้ว'); reload();
    } catch (e) { $('#plGo2').disabled = false; fail(e); }
  };
  $('#plDel') && ($('#plDel').onclick = async e => {
    const b = e.currentTarget; if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันลบ? (หมุดบนผังนี้จะหายไป)'; return; }
    try {
      for (const m of D.machines.filter(m => m.map_plan === x.id)) { const r = await sb.from('machines').update({ map_plan: null, map_x: null, map_y: null }).eq('machine_no', m.machine_no); if (r.error) throw r.error; }
      const { error } = await sb.from('floor_plans').delete().eq('id', x.id); if (error) throw error;
      S.mapPlan = null; closeModal(); toast('ลบผังแล้ว'); reload();
    } catch (er) { fail(er); }
  });
}
async function placePin(no, plan, x, y) {
  const m = M(no); if (!m.machine_no) return;
  const patch = plan ? { map_plan: plan, map_x: Math.round(x * 10000) / 10000, map_y: Math.round(y * 10000) / 10000 } : { map_plan: null, map_x: null, map_y: null };
  Object.assign(m, patch); S.mapPick = null; render();
  const { error } = await sb.from('machines').update(patch).eq('machine_no', no);
  if (error) { fail(error); reload(); } else toast(plan ? `วาง ${no} แล้ว` : `เอา ${no} ออกจากผังแล้ว`);
}
function bindMap() {
  if (S.view !== 'map') return;
  $$('[data-plan]').forEach(b => b.onclick = () => { S.mapPlan = b.dataset.plan; S.mapPick = null; render(); });
  $$('[data-mapedit]').forEach(b => b.onclick = () => { S.mapEdit = !S.mapEdit; S.mapPick = null; render(); });
  $$('[data-mpnew]').forEach(b => b.onclick = () => planForm(null));
  $$('[data-mpset]').forEach(b => b.onclick = () => planForm(b.dataset.mpset));
  $$('[data-mapzoom]').forEach(b => b.onclick = () => { S.mapZoom = Math.min(3, Math.max(1, (S.mapZoom || 1) + 0.5 * Number(b.dataset.mapzoom))); render(); });
  $('#mapTodo') && ($('#mapTodo').onchange = e => { S.mapTodo = e.target.checked; render(); });
  $$('[data-pinpick]').forEach(b => b.onclick = () => { S.mapPick = b.dataset.pinpick || null; render(); });
  $$('[data-pinrm]').forEach(b => b.onclick = () => placePin(b.dataset.pinrm, null));
  $('#mapQ') && ($('#mapQ').oninput = e => { const k = e.target.value.trim().toLowerCase(); $$('.map-list [data-q]').forEach(el => el.hidden = !seek(el.dataset.q, k)); });
  $$('[data-pin]').forEach(b => b.onclick = e => {
    e.stopPropagation(); const no = b.dataset.pin;
    if (S.mapEdit && isAdmin()) { S.mapPick = S.mapPick === no ? null : no; return render(); }
    const k = pinSt(M(no));
    if (k === 'todo') return ckForm(no);
    if (k === 'ok' || k === 'ng') return ckView(ckToday(no).id);
    openScan(no);
  });
  const cv = $('#mapCv');
  if (cv) cv.onclick = e => {
    if (!(S.mapEdit && isAdmin() && S.mapPick) || e.target.closest('[data-pin]')) return;
    const img = cv.querySelector('.map-img'); if (!img) return toast('อัปโหลดรูปผังก่อน');
    const r = img.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    placePin(S.mapPick, S.mapPlan, x, y);
  };
}

// เมนู ⋯ ของหน้า PM / CAL (ทุกมุมมอง): Export แผนรูปแบบเดิม + นำเข้าแผน
const calMenu = () => { const y = new Date().getFullYear(); return moreMenu([`<button class="mi" data-planx="${y}">Export แผน ${y} (รูปแบบเดิม)</button>`, `<button class="mi" data-planx="${y + 1}">Export แผน ${y + 1} (รูปแบบเดิม)</button>`, isAdmin() && D.pmAuto != null ? `<button class="mi" id="pmAutoT">${D.pmAuto ? 'ปิดการเปิดใบงานอัตโนมัติ' : 'เปิดการเปิดใบงานอัตโนมัติ'}</button>` : '', isAdmin() ? '<button class="mi" id="pfForm">แบบฟอร์มกรอกวันที่ PM / CAL (Excel)</button>' : '', isAdmin() ? '<label class="mi" for="mImport">นำเข้า Excel (แบบฟอร์มกรอกวันที่ / แผนเดิม)</label><input id="mImport" type="file" accept=".xlsx,.xls" hidden>' : '']); };
/* ---------- สวิตช์เปิดใบงาน PM / CAL อัตโนมัติ + เปิดใบงานเอง ---------- */
const canOpenPm = m => D.pmAuto != null && (isAdmin() || role() === 'foreman_day' || m.responsibility === S.me.email);
async function openPmJob(no, kind) {
  try {
    const { data, error } = await sb.rpc('open_pmcal_job', { p_machine: no, p_kind: kind }); if (error) throw error;
    toast(`เปิดใบงาน ${kind} ${no} แล้ว`); await loadAll(); if (data) openDetail(data); else render();
  } catch (e) { fail(e); }
}
function pmAutoToggle() {
  const on = D.pmAuto, auto = D.requests.filter(q => q.job_type === 'pmcal' && q.reporter === 'system' && q.status === 'quotation' && !q.action_at && !(q.quotes || []).length);
  modal(`<div class="h-row" style="margin:0 0 4px"><h2 style="margin:0;flex:1">${on ? 'ปิดการเปิดใบงาน PM / CAL อัตโนมัติ' : 'เปิดการเปิดใบงาน PM / CAL อัตโนมัติ'}</h2><button class="btn ghost" data-close>ยกเลิก</button></div>
    ${on ? `<ul class="sub" style="padding-left:18px;line-height:1.7">
      <li>ระบบจะไม่สร้างใบงาน PM / CAL เอง ทั้งตอนเปิดเว็บ นำเข้า Excel และสรุปตอน 08:00</li>
      <li>หน้า PM / CAL ยังแสดงแผนและวันครบกำหนดตามเดิม · ผู้รับผิดชอบ / Foreman Day / ผู้ดูแลระบบ กด <b>เปิดใบงาน</b> ทีละแผนเมื่อพร้อม</li>
      <li>การเตือน 3 ขั้น (90 / 60 / 30 วัน) และ “PM / CAL ที่ต้องเริ่มดำเนินการ” ในหน้าหลัก ทำงานเฉพาะแผนที่เปิดใบงานแล้ว</li></ul>
      ${auto.length ? `<label class="pm-del"><input type="checkbox" id="pmDelAuto"> ลบใบงานที่ระบบเปิดไว้และยังไม่เริ่มดำเนินการ (${auto.length} ใบ)</label><p class="sub" style="margin:4px 0 0">${auto.slice(0, 8).map(q => esc(q.id + ' ' + q.machine_no + ' ' + q.pmcal_kind)).join(' · ')}${auto.length > 8 ? ' …' : ''}</p>` : ''}`
      : '<p class="sub">ระบบจะเปิดใบงาน PM / CAL ให้เองเมื่อเหลือ 90 วันก่อนครบกำหนด และส่งแจ้งเตือน 3 ขั้น (เปิดใบงานที่ถึงเกณฑ์ให้ทันที)</p>'}
    <div class="btns" style="margin-top:12px"><button class="btn" id="pmAutoGo">${on ? 'ปิดอัตโนมัติ' : 'เปิดอัตโนมัติ'}</button></div>`);
  $('#pmAutoGo').onclick = async () => {
    $('#pmAutoGo').disabled = true;
    try {
      const { error } = await sb.rpc('set_pmcal_auto', { p_on: !on }); if (error) throw error;
      let del = 0;
      if (on && $('#pmDelAuto')?.checked) for (const q of auto) { const r = await sb.from('requests').delete().eq('id', q.id); if (r.error) throw r.error; del++; }
      let made = 0; if (!on) { const r = await sb.rpc('ensure_pmcal_jobs'); made = r.data || 0; }
      closeModal(); toast(on ? `ปิดการเปิดใบงานอัตโนมัติแล้ว${del ? ` · ลบใบงาน ${del} ใบ` : ''}` : `เปิดอัตโนมัติแล้ว${made ? ` · เปิดใบงาน ${made} ใบ` : ''}`); reload();
    } catch (e) { $('#pmAutoGo').disabled = false; fail(e); }
  };
}

/* ---------- PM / CAL Tag: สติกเกอร์ 7 × 4 ซม. ---------- */
const TAG_DOC = { PM: '', CAL: 'CP-F-064' };
const calRanges = () => { try { return JSON.parse(localStorage.getItem('capd-cal-range') || '{}'); } catch (e) { return {}; } };
// ค่าเริ่มต้นของ Tag จากข้อมูลเครื่อง + ใบงาน PM/CAL ที่ปิดล่าสุด (แก้ได้ก่อนพิมพ์)
function tagData(m, kind, q) {
  const last = kind === 'PM' ? m.pm_last_date : m.cal_last_date, iv = kind === 'PM' ? m.pm_interval_month : m.cal_interval_month;
  const jobQ = !!q; q = q || D.requests.filter(x => x.job_type === 'pmcal' && x.machine_no === m.machine_no && x.pmcal_kind === kind && x.status === 'closed').sort((a, b) => String(b.end_at).localeCompare(String(a.end_at)))[0];
  // วันที่บน Tag: CAL = วันที่สอบเทียบตามใบ Certificate (ไม่ใช่วันที่ปิดใบงาน) · PM = วันที่ทำเสร็จ (เวลาไทย) · ไม่ได้พิมพ์จากใบงาน = วันล่าสุดในแผน
  const res = kind === 'CAL' ? calOf(m.machine_no).find(x => q && jobQ ? x.request_id === q.id : x.cal_date === last) : null;
  const jd = q?.end_at ? localDay(q.end_at) : '', date = (jobQ ? res?.cal_date || jd : last || jd) || todayIso();
  if (!jobQ && q && (res ? res.request_id !== q.id : Math.abs(new Date(jd) - new Date(date)) > 864e5)) q = null;   // ใบงานเก่ากว่าครั้งล่าสุด
  return { no: m.machine_no, name: m.machine_name || '', kind, iv: iv || '', date, by: q ? (q.vendor || res?.lab || nm(q.closed_by)) : res?.lab || '', resp: m.responsibility ? nm(m.responsibility).split(' ')[0] : '', appr: q?.approved_by ? nm(q.approved_by) : '', range: calRanges()[m.machine_no] || '' };
}
function tagHtml(t) {
  const due = t.date && t.iv ? addMonths(t.date, t.iv) : '';
  const f = (k, v, cls = '') => `<div class="tg-f ${cls}"><span>${k}</span><b>${esc(v || '')}</b></div>`;
  const pm = t.kind === 'PM';
  return `<div class="tag"><div class="tg-head"><b>${pm ? 'PM TAG' : 'CALIBRATION TAG'}</b><small>${esc(C.APP_NAME || 'CAPD')}</small></div>
    <div class="tg-body"><div class="tg-l">${f('ID No.', t.no, 'tgm big')}${f('Equipment', t.name)}
      <div class="tg-2">${pm ? f('Interval', t.iv ? t.iv + ' เดือน' : '') : f('Cal. Range', t.range)}${f(pm ? 'PM by' : 'Cal. by', t.by)}</div>
      <div class="tg-2">${f(pm ? 'PM Date' : 'Cal. Date', dmy(t.date), 'tgm')}${f('Responsible', t.resp)}</div>
      <div class="tg-2">${f('Due Date', dmy(due), 'tgm due')}${pm ? f('Approved', t.appr) : `<div class="tg-f"><span></span><small class="tg-doc">${TAG_DOC.CAL}</small></div>`}</div></div>
    <div class="tg-qr">${typeof qrcode === 'function' ? qrSvg(scanUrl(t.no)) : ''}<small>สแกนดูเครื่อง</small></div></div></div>`;
}
// items: [{ m, kind, q? }]
function printTags(items) {
  items = items.filter(x => x.m && x.m.machine_no);
  if (!items.length) return toast('เครื่องนี้ยังไม่มีแผน PM / CAL');
  const bad = items.filter(x => x.kind === 'CAL' && calOf(x.m.machine_no)[0]?.verdict === 'fail');
  if (bad.length) { items = items.filter(x => !bad.includes(x)); toast(`${bad.map(x => x.m.machine_no).join(', ')} สอบเทียบไม่ผ่าน พิมพ์ CAL Tag ไม่ได้`); if (!items.length) return; }
  const T = items.map(x => tagData(x.m, x.kind, x.q));
  let paper = rollPaper();
  const inp = (i, k, label, type = 'text') => `<label>${label}<input type="${type}" data-tg="${i}" data-k="${k}" value="${esc(T[i][k])}"></label>`;
  modal(`<div class="noprint tag-ui"><div class="h-row" style="margin:0 0 8px"><h2 style="margin:0;flex:1">พิมพ์ Tag PM / CAL (${T.length})</h2><button class="btn" id="tgPrint">พิมพ์</button><button class="btn ghost" data-close>ปิด</button></div>
      ${paperSeg()}
      <p class="sub" id="tgHint"></p>
      ${T.map((t, i) => `<details class="tg-edit" ${T.length === 1 ? 'open' : ''}><summary><b>${t.kind}</b> ${esc(t.no)} <span class="sub">${esc(t.name)}</span></summary><div class="fgrid">
        ${inp(i, 'date', t.kind === 'PM' ? 'PM Date (วันที่ทำ)' : 'Cal. Date (วันที่สอบเทียบ)', 'date')}${inp(i, 'iv', 'Interval (เดือน)', 'number')}
        ${inp(i, 'by', t.kind === 'PM' ? 'PM by (ผู้ทำ / Vendor)' : 'Cal. by (ผู้สอบเทียบ / Vendor)')}${inp(i, 'resp', 'Responsible by')}
        ${t.kind === 'PM' ? inp(i, 'appr', 'Approved by') : inp(i, 'range', 'Cal. Range (เช่น 0–50 kN)')}</div></details>`).join('')}</div>
    <div class="tag-sheet" id="tgSheet"></div>`, 'tag-modal');
  const draw = () => {
    $('#tgSheet').innerHTML = T.map(tagHtml).join('');
    $('#tgSheet').className = 'tag-sheet paper-' + paper;
    $$('[data-paper]').forEach(b => b.classList.toggle('on', b.dataset.paper === paper));
    $('#tgHint').textContent = paper === 'roll' ? ROLL_HINT : 'พิมพ์ลง A4 ได้ 14 ดวงต่อแผ่น (2 × 7) แล้วตัดตามเส้น';
  };
  const page = () => setPaper(paper);
  $$('[data-paper]').forEach(b => b.onclick = () => { paper = b.dataset.paper; try { localStorage.setItem('capd-tag-paper', paper); } catch (e) {} page(); draw(); });
  $$('[data-tg]').forEach(el => el.oninput = () => {
    const t = T[el.dataset.tg]; t[el.dataset.k] = el.value;
    if (el.dataset.k === 'range') { try { const r = calRanges(); r[t.no] = el.value; localStorage.setItem('capd-cal-range', JSON.stringify(r)); } catch (e) {} }
    draw();
  });
  page(); draw();
  document.body.classList.add('printing-tag');
  const bg = $('#modal'); const obs = new MutationObserver(() => { if (!document.body.contains(bg)) { document.body.classList.remove('printing-tag'); setPaper(''); obs.disconnect(); } });
  obs.observe(document.body, { childList: true });
  $('#tgPrint').onclick = () => window.print();
}
const tagsFor = m => [['PM', m.pm_interval_month], ['CAL', m.cal_interval_month]].filter(x => x[1]).map(([kind]) => ({ m, kind }));

/* ---------- machines: form + import ---------- */
const MF = [
  ['machine_no', 'Machine number *', 'text'], ['machine_name', 'Machine Name *', 'text'], ['model', 'Model', 'text'], ['serial_number', 'Serial Number', 'text'],
  ['machine_type', 'Machine Type', OPT.type], ['location', 'Location', OPT.loc], ['status', 'Status', OPT.mstatus], ['priority', 'Priority', OPT.prio],
  ['maintenance_type', 'Maintenance Type', OPT.mtype], ['responsibility', 'Member ผู้รับผิดชอบ (อีเมล)', 'email'], ['eng_foreman', 'Eng, Foreman (อีเมล · ว่าง = ตามประเภทเครื่อง)', 'email'],
  ['supplier', 'Vendor', 'text'], ['contact_person', 'Contact Person', 'text'], ['phone', 'เบอร์โทรศัพท์', 'text'], ['email', 'E-mail Vendor', 'text'], ['other_contact', 'Line / ช่องทางอื่น', 'text'],
  ['pm_last_date', 'PM ล่าสุด', 'date'], ['pm_interval_month', 'PM Interval (เดือน)', OPT.interval], ['cal_last_date', 'CAL ล่าสุด', 'date'], ['cal_interval_month', 'CAL Interval (เดือน)', OPT.interval],
  ['parent_machine', 'เป็นอุปกรณ์ของเครื่อง (ถ้ามี)', 'parent']
];
const mfFields = () => MF.filter(([k]) => k !== 'parent_machine' || D.hasParts);
function machineForm(no) {
  const m = no ? M(no) : { status: 'Active', priority: 'Low', maintenance_type: 'No Plan' };
  const field = ([k, l, t]) => `<div class="field"><label for="mf-${k}">${l}</label>${t === 'parent'
    ? `<select id="mf-${k}" class="inp"><option value="">— ไม่ใช่ (เป็นเครื่องหลัก) —</option>${D.machines.filter(x => x.machine_no !== no && !x.parent_machine).map(x => `<option value="${esc(x.machine_no)}" ${m.parent_machine === x.machine_no ? 'selected' : ''}>${esc(x.machine_no)} · ${esc(x.machine_name)}</option>`).join('')}</select>`
    : Array.isArray(t)
    ? `<select id="mf-${k}" class="inp"><option value=""></option>${opts(t, m[k])}</select>`
    : `<input id="mf-${k}" class="inp" type="${t}" value="${esc(m[k] ?? '')}" ${k === 'machine_no' ? 'maxlength="40"' : ''}>`}${k === 'machine_no' && no ? '<small class="sub">เปลี่ยนเลขได้ ใบงาน เอกสาร รูป ผลตรวจ อะไหล่ จะย้ายตามเลขใหม่ · สติกเกอร์ QR เดิมยังสแกนเจอ</small>' : ''}</div>`;
  modal(`<h2>${no ? 'แก้ไขเครื่อง ' + esc(no) : 'เพิ่มเครื่องจักร'}</h2><form id="fMachine" class="form">${mfFields().map(field).join('')}
    <div class="full btns"><button class="btn" type="submit">บันทึก</button><button class="btn ghost" type="button" data-close>ยกเลิก</button>${no ? '<button class="btn bad" type="button" id="mDel">ลบเครื่อง</button>' : ''}</div></form>`);
  $('#fMachine').onsubmit = async e => {
    e.preventDefault();
    const row = {}; mfFields().forEach(([k]) => { const val = $('#mf-' + k).value.trim(); row[k] = val === '' ? null : val; });
    if (row.parent_machine && kidsOf(row.machine_no).length) return toast('เครื่องนี้มีอุปกรณ์ประกอบอยู่แล้ว จึงเป็นอุปกรณ์ของเครื่องอื่นไม่ได้');
    if (!row.machine_no || !row.machine_name) return toast('กรอก Machine number และ Machine Name');
    if (no && row.machine_no !== no) {
      const b = $('#fMachine [type=submit]');
      if (D.machines.some(x => x.machine_no === row.machine_no)) return toast('มีเครื่อง ' + row.machine_no + ' อยู่แล้ว');
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `ยืนยันเปลี่ยนเลข ${no} → ${row.machine_no}`; return; }
      const r = await sb.rpc('rename_machine', { p_old: no, p_new: row.machine_no }); if (r.error) return fail(r.error);
      if (S.scanNo === no) S.scanNo = row.machine_no;
    }
    ['pm_interval_month', 'cal_interval_month'].forEach(k => row[k] = row[k] ? parseInt(row[k]) : null);
    row.status ||= 'Active'; row.priority ||= 'Low'; row.maintenance_type ||= 'No Plan'; row.updated_at = new Date().toISOString();
    if (!row.eng_foreman) row.eng_foreman = fdOfType(row.machine_type === 'เครื่องทดสอบ' ? 'เครื่องทดสอบ' : 'เครื่องจักร');
    const { error } = await sb.from('machines').upsert(row);
    if (error) return fail(error);
    closeModal(); toast('บันทึกแล้ว'); try { await sb.rpc('ensure_pmcal_jobs'); } catch (e2) {} reload();
  };
  const del = $('#mDel');
  if (del) del.onclick = () => machineDeleteForm(no);
}
// ลบเครื่อง: ถ้ามีใบงานอ้างถึง ให้เลือกเปลี่ยนเป็น Inactive (เก็บประวัติ) หรือลบเครื่องพร้อมใบงานทั้งหมด
async function machineDeleteForm(no) {
  try { await loadAll(); } catch (e) { return fail(e); }
  const m = M(no), jobs = D.requests.filter(q => q.machine_no === no), nOpen = jobs.filter(q => OPEN(q.status)).length;
  const plan = (m.pm_last_date && m.pm_interval_month) || (m.cal_last_date && m.cal_interval_month);
  modal(`<h2>ลบเครื่อง ${esc(no)}</h2>
    ${jobs.length ? `<p>เครื่องนี้มีใบงาน <b>${jobs.length} ใบ</b> (ยังเปิด ${nOpen} · ปิดแล้ว ${jobs.length - nOpen}): ${jobs.slice(0, 8).map(q => esc(q.id)).join(', ')}${jobs.length > 8 ? ' …' : ''}</p>
    <div class="choice">
      <label><input type="radio" name="mdMode" value="inactive" checked> <b>เปลี่ยนสถานะเป็น Inactive</b> · เก็บประวัติไว้ ไม่แสดงในฟอร์มแจ้งซ่อม ไม่เปิดใบงาน PM/CAL อีก (แนะนำสำหรับเครื่องจริงที่เลิกใช้)</label>
      <label><input type="radio" name="mdMode" value="all"> <b>ลบเครื่องพร้อมใบงานทั้งหมด ${jobs.length} ใบ</b> · ใช้ลบข้อมูลทดลอง กู้คืนไม่ได้</label>
    </div>` : `<p>ลบเครื่องนี้ถาวร กู้คืนไม่ได้</p>`}
    ${plan ? '<p class="sub">เครื่องนี้มีแผน PM/CAL ถ้าลบแค่ใบงานแต่ไม่ลบเครื่อง ระบบจะเปิดใบงาน PM/CAL ให้ใหม่เมื่อใกล้ครบกำหนด</p>' : ''}
    <div class="field" id="mdConfirmBox" ${jobs.length ? 'hidden' : ''}><label for="mdConfirm">พิมพ์รหัสเครื่อง <b>${esc(no)}</b> เพื่อยืนยัน</label><input id="mdConfirm" class="inp" autocomplete="off"></div>
    <div class="btns" style="margin-top:12px"><button class="btn ${jobs.length ? '' : 'bad'}" id="mdGo" ${jobs.length ? '' : 'disabled'}>${jobs.length ? 'เปลี่ยนเป็น Inactive' : 'ลบถาวร'}</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  const mode = () => document.querySelector('input[name=mdMode]:checked')?.value || 'all';
  const sync = () => { const all = mode() === 'all'; $('#mdConfirmBox').hidden = !all; $('#mdGo').className = 'btn' + (all ? ' bad' : ''); $('#mdGo').textContent = all ? (jobs.length ? `ลบเครื่องและใบงาน ${jobs.length} ใบ` : 'ลบถาวร') : 'เปลี่ยนเป็น Inactive'; $('#mdGo').disabled = all && $('#mdConfirm').value.trim() !== no; };
  $$('input[name=mdMode]').forEach(r => r.onchange = sync);
  $('#mdConfirm').oninput = sync;
  $('#mdGo').onclick = async () => {
    $('#mdGo').disabled = true;
    if (mode() === 'inactive') {
      const { error } = await sb.from('machines').update({ status: 'Inactive', updated_at: new Date().toISOString() }).eq('machine_no', no);
      if (error) { $('#mdGo').disabled = false; return fail(error); }
      closeModal(); toast(no + ' เปลี่ยนเป็น Inactive แล้ว'); return reload();
    }
    if (jobs.length) {
      const { data, error } = await sb.from('requests').delete().eq('machine_no', no).select();
      if (error) { $('#mdGo').disabled = false; return fail(error); }
      const paths = (data || []).flatMap(q => [...(q.photos || []), ...(q.attachments || []).map(a => a.path)]).filter(Boolean);
      if (paths.length) { try { await sb.storage.from('request-photos').remove(paths); } catch (x) { /* ไฟล์ค้างไม่กระทบการใช้งาน */ } }
    }
    const { data, error } = await sb.from('machines').delete().eq('machine_no', no).select();
    if (error || !data?.length) { $('#mdGo').disabled = false; return fail(error ? { message: 'ลบเครื่องไม่ได้: ' + error.message } : { message: 'ลบเครื่องไม่ได้ (เฉพาะผู้ดูแลระบบ)' }); }
    closeModal(); toast('ลบ ' + no + (jobs.length ? ` และใบงาน ${jobs.length} ใบแล้ว` : ' แล้ว')); S.view = 'machine'; reload();
  };
}
const xDate = v => { if (!v) return null; if (v instanceof Date) return new Date(v.getTime() - v.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); if (typeof v === 'number') return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10); const t = String(v).trim(), th = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (th) { let y = +th[3]; if (y > 2400) y -= 543; return y + '-' + pad(th[2]) + '-' + pad(th[1]); } const d = new Date(t); return isNaN(d) ? null : d.toISOString().slice(0, 10); };
function readBook(wb) {
  const find = (...names) => Object.keys(wb.Sheets).find(n => names.some(x => n.trim().toLowerCase() === x.toLowerCase()));
  const sheet = (...names) => { const n = find(...names); if (!n) return null; return XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: null }).map(r => { const o = {}; for (const k in r) o[k.replace(/\s+/g, ' ').trim().toLowerCase()] = typeof r[k] === 'string' ? r[k].trim() : r[k]; return o; }); };
  const g = (r, ...keys) => { for (const k of keys) if (r[k] != null && r[k] !== '' && r[k] !== '-') return r[k]; return null; };
  return { sheet, g };
}
const ROLE_IN = { 'member': 'member', 'foreman shift': 'foreman_shift', 'foreman day': 'foreman_day', 'manager': 'manager', 'admin': 'admin', 'operator': 'operator', 'ผู้ใช้เครื่อง': 'operator' };
const yes = v => /^(y|yes|ใช่|✓|true|1)$/i.test(String(v ?? '').trim());
function parseUsers(rows, g) {
  const out = [], bad = [];
  for (const r of rows || []) {
    const em = String(g(r, 'อีเมล', 'email', 'e-mail') || '').trim().toLowerCase(); if (!em) continue;
    const ro = ROLE_IN[String(g(r, 'บทบาท', 'role') || 'member').trim().toLowerCase()] || ROLE_IN[String(g(r, 'บทบาท', 'role')).replace(/_/g, ' ').toLowerCase()];
    if (!domainOk(em) || !ro) { bad.push(em); continue; }
    const ft = String(g(r, 'foreman day ดูแลประเภท', 'fd_type') || '').trim();
    const sh = g(r, 'ชื่อย่อ (ใน excel เดิม)', 'ชื่อย่อ', 'short name', 'initials');
    out.push({ email: em, full_name: g(r, 'ชื่อที่แสดง', 'ชื่อ', 'name') || null, ...(hasShort() && sh ? { short_name: String(sh).trim() } : {}), role: ro, fd_type: ro === 'foreman_day' && OPT.fdType.includes(ft) ? ft : null,
      memo_approver: yes(g(r, 'อนุมัติ memo ได้ (y/n)', 'อนุมัติ memo ได้', 'memo')), is_admin: ro === 'admin' || yes(g(r, 'สิทธิ์ admin (y/n)', 'สิทธิ์ admin', 'admin')) });
  }
  return { out, bad };
}
async function importUsers(file) {
  try {
    const { sheet, g } = readBook(XLSX.read(await file.arrayBuffer(), { cellDates: true }));
    const rows = sheet('ผู้ใช้', 'Users');
    if (!rows) return toast('ไม่พบชีท “ผู้ใช้” ในไฟล์');
    const { out, bad } = parseUsers(rows, g);
    if (!out.length) return toast('ไม่พบรายชื่อที่ถูกต้องในชีทผู้ใช้');
    { const seen = {}; for (const u of out) for (const a of aliases(u.short_name)) { if (seen[a] && seen[a] !== u.email) return toast(`ชื่อย่อ ${a} ซ้ำกัน: ${seen[a]} และ ${u.email} แก้ในไฟล์แล้วนำเข้าใหม่`); seen[a] = u.email; } }
    const merged = D.profiles.map(x => out.find(u => u.email === x.email) || x).concat(out.filter(u => !D.profiles.some(x => x.email === u.email)));
    if (!merged.some(x => x.email === S.me.email && x.is_admin)) return toast('ไฟล์นี้จะนำสิทธิ์ผู้ดูแลระบบของคุณออก ให้ใส่ Y ในคอลัมน์สิทธิ์ Admin ของตัวเองก่อน');
    const { error } = await sb.from('app_users').upsert(out);
    if (error) throw error;
    toast(`นำเข้าผู้ใช้ ${out.length} คน` + (bad.length ? ` · ข้าม ${bad.length} แถว (อีเมล/บทบาทไม่ถูกต้อง: ${bad.slice(0, 3).join(', ')})` : ''));
    reload();
  } catch (e) { fail(e); }
}
/* ---------- แผน PM / CAL รูปแบบเดิม (ชีท LAB EQUIP.PLAN): นำเข้า + Export ---------- */
const PLAN_SHEET = 'LAB EQUIP.PLAN';
const MON3 = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const isGreen = c => { const h = c?.s?.fgColor?.rgb; if (!h || h.length < 6) return false; const x = h.slice(-6), r = parseInt(x.slice(0, 2), 16), g = parseInt(x.slice(2, 4), 16), b = parseInt(x.slice(4, 6), 16); return g > 120 && g > r + 40 && g > b + 40; };
// "1 ปี" "1ปี" "2 เดือน" "4ครั้ง/1 ปี" → เดือน · "ไม่มีการ Cal." → null
function planIv(v) {
  const t = String(v ?? '').replace(/\s+/g, '');
  if (!t || /ไม่มี/.test(t)) return null;
  let m = t.match(/^(\d+)ครั้ง\/(\d*)ปี/); if (m) return Math.max(1, Math.round(12 * (Number(m[2]) || 1) / Number(m[1])));
  m = t.match(/^(\d+(?:\.\d+)?)(ปี|year|yr|y)/i); if (m) return Math.round(Number(m[1]) * 12);
  m = t.match(/^(\d+)(เดือน|month|m)/i); if (m) return Number(m[1]);
  return null;
}
// วันที่ในช่องเดือน: Date จริง · "PM5/3/26" · "29-30/1/25" · "PM14.11.26" · "Pm 1/9/2027" (วัน/เดือน/ปี)
function planDate(v) {
  if (v instanceof Date) return xDate(v);
  const m = String(v ?? '').match(/(\d{1,2})(?:\s*-\s*(\d{1,2}))?\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{2,4})/);
  if (!m) return null;
  let d = Number(m[2] || m[1]), mo = Number(m[3]), y = Number(m[4]); if (y < 100) y += 2000; if (y > 2400) y -= 543;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
const PHONE_RE = /0\d{1,2}[-\s]?\d{3}[-\s]?\d{3,4}/;
function parsePlanSheet(ws) {
  const R = XLSX.utils.decode_range(ws['!ref']), cell = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
  const val = (r, c) => { const x = cell(r, c); if (!x || x.v == null) return null; return typeof x.v === 'string' ? x.v.replace(/\s+/g, ' ').trim() || null : x.v; };
  let hr = -1; const col = {};
  for (let r = R.s.r; r <= Math.min(R.e.r, 30) && hr < 0; r++) for (let c = R.s.c; c <= Math.min(R.e.c, 40); c++) if (/^machine\s*number$/i.test(String(val(r, c) || ''))) { hr = r; break; }
  if (hr < 0) return null;
  for (let c = R.s.c; c <= R.e.c; c++) {
    const h = String(val(hr, c) || '').toLowerCase().replace(/\s+/g, ' ');
    if (!h) continue;
    const k = /^machine/.test(h) ? 'no' : /^desc/.test(h) ? 'name' : /^sp.?art|spare/.test(h) ? 'spare' : /^supplier|^vendor/.test(h) ? 'supplier' : /^respons/.test(h) ? 'resp' : /^eng/.test(h) ? 'eng' : /^contact/.test(h) ? 'contact' : /^activity/.test(h) ? 'act' : /period|interval/.test(h) ? 'iv' : MON3.includes(h.slice(0, 3)) && h.length <= 9 ? 'm' + MON3.indexOf(h.slice(0, 3)) : null;
    if (k && col[k] == null) col[k] = c;
  }
  if (col.act == null || col.m0 == null) return null;
  // ค่าในเซลล์ที่รวม (merge) อยู่มุมซ้ายบน → กระจายให้ทุกแถวในช่วงนั้น
  const mergedVal = {}; (ws['!merges'] || []).forEach(m => { for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) mergedVal[r + ':' + c] = val(m.s.r, m.s.c); });
  const V = (r, c) => c == null ? null : (val(r, c) ?? mergedVal[r + ':' + c] ?? null);
  const years = {}; const cells = [];
  const out = new Map(), notes = [], skipped = [];
  let cur = null;
  for (let r = hr + 1; r <= R.e.r; r++) {
    const a = val(r, col.no);
    if (a != null) {
      const id = String(a).trim();
      if (/^[A-Za-z]{1,6}[-_ ]?\d[\w\-./]*$/.test(id) && id.length <= 30) {
        cur = out.get(id) || { no: id, row: r + 1, name: '', supplier: null, resp: null, eng: null, contact: null, phone: null, spare: null, inactive: false, kinds: {}, other: [] };
        const name = String(V(r, col.name) || '').trim();
        cur.inactive = /ยกเลิก|ขายซาก/.test(name);
        cur.name = name.replace(/\s*ยกเลิก(ใช้งาน|ใช้)?\s*$/, '').trim() || id;
        cur.supplier = V(r, col.supplier) && String(V(r, col.supplier)).trim();
        cur.resp = V(r, col.resp) && String(V(r, col.resp)).trim();
        cur.eng = V(r, col.eng) && String(V(r, col.eng)).trim();
        const ct = String(V(r, col.contact) || ''); const ph = ct.match(PHONE_RE);
        cur.phone = ph ? ph[0].replace(/\s/g, '') : null; cur.contact = ct.replace(PHONE_RE, '').replace(/[\s,]+$/, '').trim() || null;
        cur.spare = V(r, col.spare);
        out.set(id, cur);
      } else if (!mergedVal[r + ':' + col.no] || mergedVal[r + ':' + col.no] === a) { notes.push({ row: r + 1, text: String(a).trim() }); cur = null; continue; }
    }
    if (!cur) continue;
    const actRaw = String(val(r, col.act) || '').trim(); if (!actRaw) continue;
    const up = actRaw.toUpperCase().replace(/\s+/g, ' ');
    const kinds = /^LOAD/.test(up) ? ['LOAD'] : /^PM\s*[,/&]\s*CAL$/.test(up) ? ['PM', 'CAL'] : up === 'PM' ? ['PM'] : up === 'CAL' ? ['CAL'] : [];
    const ivRaw = val(r, col.iv), iv = planIv(ivRaw);
    const mcells = [];
    for (let k = 0; k < 12; k++) {
      const c = col['m' + k]; if (c == null) continue;
      const x = cell(r, c); const v = x && x.v != null && x.v !== '' ? x.v : null;
      if (v == null && !isGreen(x)) continue;
      const d = planDate(v), green = isGreen(x);
      if (d) years[d.slice(0, 4)] = (years[d.slice(0, 4)] || 0) + 1;
      if (typeof v === 'string' && /ยกเลิก|ขายซาก|รอสั่งซื้อเครื่องใหม่/.test(v)) cur.inactive = true;
      mcells.push({ month: k, raw: v == null ? '' : v instanceof Date ? xDate(v) : String(v).trim(), date: d, green });
    }
    if (!kinds.length) { cur.other.push({ act: actRaw, iv: ivRaw }); skipped.push({ no: cur.no, act: actRaw }); continue; }
    kinds.forEach(kind => { cur.kinds[kind] = { kind, ivRaw, iv, cells: mcells }; cells.push(cur.kinds[kind]); });
  }
  const year = Number(Object.entries(years).sort((a, b) => b[1] - a[1])[0]?.[0]) || new Date().getFullYear();
  const today = todayIso();
  // วันที่ทำล่าสุด: ช่องสีเขียวที่มีวันที่ (มั่นใจ) > ช่องสีเขียวไม่มีวันที่ = วันที่ 1 ของเดือนนั้น (ต้องตรวจ) > วันที่ในอดีตที่ไม่ได้ทำสีเขียว (ต้องตรวจ)
  for (const k of cells) {
    const g = k.cells.filter(c => c.green && c.date && c.date <= today).map(c => c.date).sort();
    const gm = k.cells.filter(c => c.green && !c.date).map(c => `${year}-${pad(c.month + 1)}-01`).filter(d => d <= today).sort();
    const past = k.cells.filter(c => !c.green && c.date && c.date <= today).map(c => c.date).sort();
    k.last = g.at(-1) || null; k.how = k.last ? 'green' : null;
    if (gm.length && (!k.last || gm.at(-1) > k.last)) { k.last = gm.at(-1); k.how = 'month'; }
    if (!k.last && past.length) { k.last = past.at(-1); k.how = 'past'; }
    k.odd = k.cells.some(c => c.date && Number(c.date.slice(5, 7)) !== c.month + 1);
  }
  return { list: [...out.values()], notes, skipped, year, header: hr + 1 };
}
const planMap = () => { try { return JSON.parse(localStorage.getItem('capd-plan-initials') || '{}'); } catch (e) { return {}; } };
function planReview(P, fileName) {
  const map = planMap(), users = D.profiles.filter(p => p.active !== false);
  const initials = [...new Set(P.list.map(m => m.resp).filter(Boolean).map(x => x.toUpperCase()))].sort();
  const autoUser = ini => byShort(ini) || map[ini] || users.find(u => (u.full_name || '').toUpperCase() === ini || u.email.split('@')[0].toUpperCase() === ini)?.email || '';
  const pick = {}; initials.forEach(i => pick[i] = autoUser(i));
  const has = P.list.filter(m => Object.keys(m.kinds).length);
  const sel = new Set(has.map(m => m.no));
  const flag = k => !k ? '' : !k.iv ? '<span class="pill s-done">ไม่มีรอบ</span>' : !k.last ? '<span class="pill s-wait">ไม่มีวันที่ทำ</span>' : k.how === 'green' ? '' : `<span class="pill s-wait" title="${k.how === 'month' ? 'ช่องสีเขียวไม่มีวันที่ ใช้วันที่ 1 ของเดือน' : 'วันที่ในอดีตที่ไม่ได้ทำสีเขียว'}">ตรวจวันที่</span>`;
  const kcell = (m, kind) => { const k = m.kinds[kind]; if (!k) return '<span class="sub">-</span>'; return `<span class="sub">${esc(k.ivRaw || '-')}</span>${k.iv ? ` <b>${k.iv} ด.</b>` : ''}<br><input type="date" class="pl-d" data-no="${esc(m.no)}" data-kind="${kind}" value="${k.last || ''}" ${k.iv ? '' : 'disabled'}> ${flag(k)}${k.odd ? ' <span class="pill s-rej" title="วันที่ในช่องไม่ตรงกับคอลัมน์เดือน">เดือนไม่ตรง</span>' : ''}`; };
  const exists = no => D.machines.some(x => x.machine_no === no);
  const ks = has.flatMap(m => Object.values(m.kinds)).filter(k => k.iv), cnt = { ok: ks.filter(k => k.last && k.how === 'green').length, chk: ks.filter(k => k.last && k.how !== 'green').length, none: ks.filter(k => !k.last).length };
  modal(`<div class="h-row" style="margin:0 0 6px"><h2 style="margin:0;flex:1">นำเข้าแผน PM / CAL รูปแบบเดิม</h2><button class="btn ghost" data-close>ยกเลิก</button></div>
    <p class="sub" style="margin-top:0">${esc(fileName)} · ชีท ${PLAN_SHEET} · แผนปี ${P.year} · ระบบอ่าน “วันที่ทำล่าสุด” จากช่อง<b style="color:#2e9b4f">สีเขียว</b> (Complete) แก้วันที่ได้ก่อนบันทึก</p>
    <div class="pl-sum"><div><b>${has.length}</b><span>เครื่องที่มี PM / CAL</span></div><div><b>${cnt.ok}</b><span>แผนที่มีวันที่ทำ (ช่องเขียว)</span></div><div class="w"><b>${cnt.chk}</b><span>ควรตรวจวันที่</span></div><div class="x"><b>${cnt.none}</b><span>ยังไม่มีวันที่ทำ</span></div></div>
    ${cnt.none ? `<p class="sub" style="margin:0 0 6px">แผนที่ยังไม่มีวันที่ทำ: นำเข้ารอบ (Interval) ไว้ก่อน แล้วกรอกวันที่ในตารางนี้ หรือกด “ทำแล้ววันนี้” ในหน้า PM / CAL ภายหลัง ระบบจึงจะคำนวณวันครบกำหนดได้</p>` : ''}
    ${initials.length ? `<details class="pl-box" open><summary><b>ผู้รับผิดชอบ (Responsibility)</b> · จับคู่จากช่อง “ชื่อย่อ” ในหน้าผู้ใช้แล้ว ${initials.filter(i => byShort(i)).length} / ${initials.length} · ที่เหลือเลือกเองได้</summary>${hasShort() ? '<p class="sub" style="margin:6px 0 0">อักษรย่อที่เลือกเองจะบันทึกเป็น “ชื่อย่อ” ของผู้ใช้คนนั้นให้ (ถ้ายังไม่มี) ครั้งหน้าจับคู่อัตโนมัติ · หน้าเว็บแสดงชื่อจริง</p>' : ''}<div class="pl-ini">${initials.map(i => `<label class="${byShort(i) ? 'auto' : ''}"><b>${esc(i)}</b><select data-ini="${esc(i)}"><option value="">— ไม่ระบุ —</option>${users.map(u => `<option value="${esc(u.email)}" ${pick[i] === u.email ? 'selected' : ''}>${esc(nm(u.email))}</option>`).join('')}</select></label>`).join('')}</div></details>` : ''}
    <div class="pl-opt"><label>ประเภทเครื่อง (เฉพาะเครื่องใหม่)<select id="plType">${OPT.type.map(t => `<option ${t === 'เครื่องทดสอบ' ? 'selected' : ''}>${t}</option>`).join('')}</select></label><label>Location (เฉพาะเครื่องใหม่)<select id="plLoc"><option value="">— ไม่ระบุ —</option>${OPT.loc.map(t => `<option>${esc(t)}</option>`).join('')}</select></label></div>
    <div class="tbl-wrap pl-tbl"><table><thead><tr><th><input type="checkbox" id="plAll" checked aria-label="เลือกทั้งหมด"></th><th>Machine</th><th>PM</th><th>CAL</th><th>Vendor / ผู้รับผิดชอบ</th></tr></thead><tbody>
      ${has.map(m => `<tr><td><input type="checkbox" class="pl-on" data-no="${esc(m.no)}" checked></td><td><b class="mono">${esc(m.no)}</b> ${exists(m.no) ? '<span class="pill s-confirm">มีแล้ว · อัปเดต</span>' : '<span class="pill s-queue">ใหม่</span>'}${m.inactive ? ' <span class="pill s-done">Inactive</span>' : ''}<br><span class="sub">${esc(m.name)}</span></td><td>${kcell(m, 'PM')}</td><td>${kcell(m, 'CAL')}</td><td>${esc(m.supplier || '-')}<br><span class="sub">${esc(m.resp || '')}${m.other.length ? ' · ข้าม: ' + esc(m.other.map(o => o.act).join(', ')) : ''}</span></td></tr>`).join('')}</tbody></table></div>
    ${P.notes.length || P.skipped.length ? `<details class="pl-box"><summary>แถวที่ไม่นำเข้า (${P.notes.length + P.skipped.length})</summary><ul class="pl-skip">${P.notes.map(n => `<li>แถว ${n.row}: บันทึก “${esc(n.text.slice(0, 80))}”</li>`).join('')}${P.skipped.map(x => `<li>${esc(x.no)}: ${esc(x.act)} (ระบบรองรับ PM / CAL)</li>`).join('')}</ul></details>` : ''}
    <div class="btns" style="margin-top:12px"><button class="btn" id="plGo">นำเข้า <span id="plN">${sel.size}</span> เครื่อง</button><span class="sub">เครื่องที่มีอยู่แล้ว: อัปเดตเฉพาะช่องที่ไฟล์มีข้อมูล และไม่ย้อนวันที่ทำล่าสุดให้เก่ากว่าในระบบ</span></div>`, 'wide');
  const n = () => { $('#plN').textContent = sel.size; };
  $$('.pl-on').forEach(c => c.onchange = () => { c.checked ? sel.add(c.dataset.no) : sel.delete(c.dataset.no); n(); });
  $('#plAll').onchange = e => { $$('.pl-on').forEach(c => { c.checked = e.target.checked; c.onchange(); }); };
  $$('[data-ini]').forEach(s2 => s2.onchange = () => { pick[s2.dataset.ini] = s2.value; });
  $$('.pl-d').forEach(d => d.onchange = () => { const k = P.list.find(m => m.no === d.dataset.no).kinds[d.dataset.kind]; k.last = d.value || null; k.how = 'green'; });
  $('#plGo').onclick = async () => {
    const go = $('#plGo'); go.disabled = true;
    try {
      try { localStorage.setItem('capd-plan-initials', JSON.stringify({ ...map, ...pick })); } catch (e) {}
      if (hasShort()) for (const [ini, em] of Object.entries(pick)) { if (!em || byShort(ini)) continue; const u = D.profiles.find(x => x.email === em); if (u && !u.short_name) { const { error } = await sb.from('app_users').update({ short_name: ini }).eq('email', em); if (!error) u.short_name = ini; } }
      const type = $('#plType').value, loc = $('#plLoc').value || null, now = new Date().toISOString();
      const rows = has.filter(m => sel.has(m.no)).map(m => {
        const old = D.machines.find(x => x.machine_no === m.no), pm = m.kinds.PM, cal = m.kinds.CAL;
        const later = (a, b) => !a ? b || null : !b ? a : a > b ? a : b;
        const row = { machine_no: m.no, machine_name: m.name, updated_at: now,
          supplier: m.supplier || old?.supplier || null, contact_person: m.contact || old?.contact_person || null, phone: m.phone || old?.phone || null,
          responsibility: pick[(m.resp || '').toUpperCase()] || old?.responsibility || null,
          status: m.inactive ? 'Inactive' : old?.status || 'Active',
          maintenance_type: pm?.iv && cal?.iv ? 'PM & CAL' : pm?.iv ? 'PM' : cal?.iv ? 'CAL' : old?.maintenance_type || 'No Plan',
          pm_interval_month: pm?.iv || old?.pm_interval_month || null, pm_last_date: later(old?.pm_last_date, pm?.iv ? pm.last : null),
          cal_interval_month: cal?.iv || old?.cal_interval_month || null, cal_last_date: later(old?.cal_last_date, cal?.iv ? cal.last : null) };
        // คอลัมน์ Eng,Foreman ในไฟล์เดิมไม่นำเข้า · เครื่องใหม่ใช้ Foreman Day ตามประเภทเครื่อง
        if (!old) Object.assign(row, { machine_type: type, location: loc, priority: 'Low', eng_foreman: fdOfType(type === 'เครื่องทดสอบ' ? 'เครื่องทดสอบ' : 'เครื่องจักร') });
        return row;
      });
      const groups = {}; rows.forEach(r => { const k = Object.keys(r).sort().join(','); (groups[k] ||= []).push(r); });
      for (const g2 of Object.values(groups)) { const { error } = await sb.from('machines').upsert(g2); if (error) throw error; }
      let created = 0; try { const { data } = await sb.rpc('ensure_pmcal_jobs'); created = data || 0; } catch (e) {}
      closeModal(); toast(`นำเข้าแผน PM / CAL ${rows.length} เครื่อง` + (created ? ` · เปิดใบงาน PM/CAL ใหม่ ${created}` : '')); reload();
    } catch (e) { go.disabled = false; fail(e); }
  };
}
// Export แผน 12 เดือน หน้าตาเหมือนไฟล์เดิม: เหลือง = แผน · เขียว = ทำแล้ว (วันที่) · ต้องใช้ ExcelJS (โหลดเมื่อกด)
const loadJs = src => new Promise((ok, no) => { if ([...document.scripts].some(s2 => s2.src === src)) return ok(); const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = () => no(new Error('โหลดตัวสร้าง Excel ไม่สำเร็จ')); document.head.appendChild(el); });
async function exportPlan(year) {
  try {
    if (typeof ExcelJS === 'undefined') await loadJs('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
    year = year || new Date().getFullYear();
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(PLAN_SHEET, { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] });
    const Y = 'FFFFFF00', G = 'FF92D050', fill = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
    const thin = { style: 'thin', color: { argb: 'FF999999' } }, border = { top: thin, left: thin, bottom: thin, right: thin };
    ws.getCell('A1').value = 'Plan'; ws.getCell('A1').fill = fill(Y); ws.getCell('A2').value = 'Complete'; ws.getCell('A2').fill = fill(G);
    ws.getCell('C1').value = `PM / CAL Plan ${year}`; ws.getCell('C1').font = { bold: true, size: 14 };
    ws.getCell('C2').value = `${C.APP_NAME} · Export ${dmy(todayIso())}`; ws.getCell('C2').font = { size: 9, color: { argb: 'FF666666' } };
    const head = ['Machine number', 'Description', 'Location', 'Supplier', 'Responsibility', 'Eng,Foreman', 'Contact\nPerson', 'Activity', 'PM\nPeriod', ...['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']];
    const hr = ws.getRow(4); head.forEach((h, i) => { const c = hr.getCell(i + 1); c.value = h; c.font = { bold: true }; c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.fill = fill('FFD9E1F2'); c.border = border; }); hr.height = 30;
    [16, 40, 18, 16, 16, 14, 22, 8, 10, ...Array(12).fill(11)].forEach((w, i) => ws.getColumn(i + 1).width = w);
    const per = n => !n ? 'ไม่มีการ PM/Cal.' : n % 12 === 0 ? `${n / 12} ปี` : `${n} เดือน`;
    const ms = D.machines.filter(m => m.pm_interval_month || m.cal_interval_month || m.pm_last_date || m.cal_last_date).sort((a, b) => a.machine_no.localeCompare(b.machine_no));
    let r = 5;
    for (const m of ms) {
      const info = [m.machine_no, (m.machine_name || '') + (m.status === 'Inactive' ? ' ยกเลิกใช้งาน' : ''), m.location || '', m.supplier || '', m.responsibility ? nm(m.responsibility) : '', m.eng_foreman ? nm(m.eng_foreman) : '', [m.contact_person, m.phone].filter(Boolean).join(' ')];
      [['PM', m.pm_last_date, m.pm_interval_month], ['CAL', m.cal_last_date, m.cal_interval_month]].forEach(([kind, last, iv], j) => {
        const row = ws.getRow(r + j);
        if (j === 0) info.forEach((v, i) => row.getCell(i + 1).value = v);
        row.getCell(8).value = kind; row.getCell(9).value = per(iv);
        const done = {}; D.requests.filter(q => q.job_type === 'pmcal' && q.machine_no === m.machine_no && q.pmcal_kind === kind && q.status === 'closed' && q.end_at && localDay(q.end_at).startsWith(String(year))).forEach(q => { const d = localDay(q.end_at); done[Number(d.slice(5, 7)) - 1] = d; });
        if (last && String(last).startsWith(String(year))) done[Number(String(last).slice(5, 7)) - 1] ||= String(last).slice(0, 10);
        const plan = {}; if (last && iv) { let d = addMonths(last, iv), guard = 0; while (d.slice(0, 4) <= String(year) && guard++ < 60) { if (d.startsWith(String(year))) plan[Number(d.slice(5, 7)) - 1] = d; d = addMonths(d, iv); } }
        for (let k = 0; k < 12; k++) { const c = row.getCell(10 + k); if (done[k]) { c.value = `${kind} ${dmy(done[k])}`; c.fill = fill(G); } else if (plan[k]) { c.value = kind; c.fill = fill(Y); } c.alignment = { horizontal: 'center', vertical: 'middle' }; c.font = { size: 9 }; }
        for (let i = 1; i <= 21; i++) { const c = row.getCell(i); c.border = border; if (i <= 9) c.alignment = { vertical: 'middle', wrapText: true }; }
      });
      for (let c = 1; c <= 7; c++) ws.mergeCells(r, c, r + 1, c);
      r += 2;
    }
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = `PM-CAL-Plan-${year}.xlsx`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast(`Export แผน PM / CAL ปี ${year} · ${ms.length} เครื่อง`);
  } catch (e) { fail(e); }
}

/* ---------- แบบฟอร์มกรอกวันที่ PM / CAL: Export ให้ผู้รับผิดชอบกรอก → นำเข้ากลับ ---------- */
const FORM_SHEET = 'กรอกวันที่ PM-CAL';
const formPlans = () => D.machines.filter(m => m.status !== 'Inactive').flatMap(m => [['PM', m.pm_last_date, m.pm_interval_month], ['CAL', m.cal_last_date, m.cal_interval_month]].filter(x => x[2]).map(([kind, last, iv]) => ({ m, kind, last, iv })))
  .sort((a, b) => nm(a.m.responsibility || '').localeCompare(nm(b.m.responsibility || ''), 'th') || a.m.machine_no.localeCompare(b.m.machine_no) || a.kind.localeCompare(b.kind));
async function exportForm() {
  try {
    if (typeof ExcelJS === 'undefined') await loadJs('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
    const rows = formPlans(); if (!rows.length) return toast('ยังไม่มีเครื่องที่มีรอบ PM / CAL');
    const wb = new ExcelJS.Workbook(), fill = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
    const thin = { style: 'thin', color: { argb: 'FFB7C4BF' } }, border = { top: thin, left: thin, bottom: thin, right: thin };
    const hw = wb.addWorksheet('วิธีกรอก'); hw.getColumn(1).width = 110;
    [['แบบฟอร์มกรอกวันที่ PM / CAL · ' + C.APP_NAME, { bold: true, size: 14 }], ['สร้างเมื่อ ' + dmy(todayIso()) + ' · ' + rows.length + ' แผน · ยังไม่มีวันที่ ' + rows.filter(r => !r.last).length + ' แผน (ช่องสีเหลือง)', { color: { argb: 'FF555555' } }], ['', {}],
      ['1. ไปที่ชีท “' + FORM_SHEET + '” แล้วกดลูกศรที่หัวคอลัมน์ “ผู้รับผิดชอบ” เลือกชื่อตัวเอง', {}],
      ['2. กรอกคอลัมน์สีเขียว “วันที่ทำล่าสุด (กรอก)” เป็นวัน/เดือน/ปี ค.ศ. เช่น 15/03/2026 · ดูจาก Certificate CAL, รายงาน PM หรือ Tag ที่เครื่อง', {}],
      ['   Location: กดช่องแล้วกดลูกศรเลือกจากรายการ (เครื่องที่มี PM และ CAL ใส่แถวเดียวก็พอ) · ช่องสีเหลือง = ยังไม่มีข้อมูล', {}],
      ['3. ถ้ารอบไม่ถูก แก้คอลัมน์ “รอบ (เดือน)” ได้ · มีอะไรเพิ่มเติมเขียนในคอลัมน์ “หมายเหตุ”', {}],
      ['4. ไม่รู้วันที่ ปล่อยว่างไว้ · ห้ามเพิ่ม ลบ หรือสลับคอลัมน์ · แก้ได้เฉพาะคอลัมน์สีเขียว', {}],
      ['5. บันทึกไฟล์แล้วส่งกลับให้ผู้ดูแลระบบ นำเข้าที่หน้า PM / CAL → ⋯ → นำเข้า Excel (ส่งไฟล์แยกคนละไฟล์ได้ นำเข้าทีละไฟล์)', {}]].forEach(([t, f], i) => { const c = hw.getCell(i + 1, 1); c.value = t; c.font = f; c.alignment = { wrapText: true }; });
    const ws = wb.addWorksheet(FORM_SHEET, { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
    const lists = wb.addWorksheet('ตัวเลือก', { state: 'hidden' }); lists.getCell(1, 1).value = 'Location'; OPT.loc.forEach((l, i) => lists.getCell(i + 2, 1).value = l);
    const locRef = `'ตัวเลือก'!$A$2:$A$${OPT.loc.length + 1}`;
    const cols = [['Machine number', 16], ['ชื่อเครื่อง', 36], ['Location', 20], ['งาน', 7], ['รอบ (เดือน)', 10], ['วันที่ทำล่าสุด (ในระบบ)', 14], ['วันที่ทำล่าสุด (กรอก)', 16], ['ครบกำหนดถัดไป', 14], ['ผู้รับผิดชอบ', 22], ['Vendor', 22], ['หมายเหตุ', 30]];
    cols.forEach(([h, w], i) => { ws.getColumn(i + 1).width = w; const c = ws.getCell(1, i + 1); c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill([2, 4, 6, 10].includes(i) ? 'FF2E7D4F' : 'FF2F4A43'); c.alignment = { wrapText: true, vertical: 'middle' }; c.border = border; });
    ws.getRow(1).height = 32;
    rows.forEach((r, k) => {
      const row = ws.getRow(k + 2), n = k + 2;
      const v = [r.m.machine_no, r.m.machine_name || '', r.m.location || '', r.kind, r.iv, r.last ? new Date(r.last + 'T00:00:00Z') : null, null, { formula: `IF(G${n}<>"",EDATE(G${n},E${n}),IF(F${n}<>"",EDATE(F${n},E${n}),""))` }, r.m.responsibility ? nm(r.m.responsibility) : '(ยังไม่ระบุ)', r.m.supplier || '', ''];
      v.forEach((x, i) => { const c = row.getCell(i + 1); c.value = x; c.border = border; c.alignment = { vertical: 'middle', wrapText: i === 1 }; });
      [6, 7, 8].forEach(i => row.getCell(i).numFmt = 'dd/mm/yyyy');
      [3, 5, 7, 11].forEach(i => { row.getCell(i).fill = fill((i === 7 && !r.last) || (i === 3 && !r.m.location) ? 'FFFFF2B3' : 'FFE6F4EA'); row.getCell(i).protection = { locked: false }; });
    });
    // 1 ช่วงต่อคอลัมน์ (ใส่ทีละเซลล์แล้ว ExcelJS รวมช่วงซ้อนกัน ทำให้ Excel ขึ้นซ่อมไฟล์)
    const last = rows.length + 1;
    ws.dataValidations.add(`C2:C${last}`, { type: 'list', allowBlank: true, formulae: [locRef], showErrorMessage: true, errorTitle: 'Location', error: 'เลือกจากรายการ (กดลูกศรที่ช่อง)' });
    ws.dataValidations.add(`E2:E${last}`, { type: 'whole', operator: 'between', allowBlank: false, formulae: [1, 120], showErrorMessage: true, error: 'รอบเป็นจำนวนเดือน 1–120' });
    ws.dataValidations.add(`G2:G${last}`, { type: 'date', operator: 'between', allowBlank: true, formulae: [new Date(Date.UTC(2015, 0, 1)), new Date(Date.UTC(2035, 11, 31))], showErrorMessage: true, errorTitle: 'วันที่ไม่ถูกต้อง', error: 'กรอกเป็นวันที่ เช่น 15/03/2026' });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: cols.length } };
    await ws.protect('', { selectLockedCells: true, selectUnlockedCells: true, autoFilter: true, sort: true, formatColumns: true });
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = `CAPD-PMCAL-Dates-${todayIso()}.xlsx`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast(`สร้างแบบฟอร์มแล้ว ${rows.length} แผน · ยังไม่มีวันที่ ${rows.filter(r => !r.last).length}`);
  } catch (e) { fail(e); }
}
function parseForm(rows, g) {
  const out = [], bad = [];
  for (const r of rows) {
    const no = String(g(r, 'machine number') || '').trim(), kind = String(g(r, 'งาน') || '').trim().toUpperCase();
    if (!no || !['PM', 'CAL'].includes(kind)) continue;
    const m = D.machines.find(x => x.machine_no === no); if (!m) { bad.push(`${no}: ไม่พบเครื่องในระบบ`); continue; }
    const rawD = r['วันที่ทำล่าสุด (กรอก)'], d = rawD instanceof Date ? xDate(rawD) : rawD != null && rawD !== '' ? planDate(rawD) || (typeof rawD === 'number' ? xDate(rawD) : null) : null;
    const ivIn = parseInt(g(r, 'รอบ (เดือน)')), old = kind === 'PM' ? m.pm_last_date : m.cal_last_date, oldIv = kind === 'PM' ? m.pm_interval_month : m.cal_interval_month;
    const note = g(r, 'หมายเหตุ'), locIn = String(g(r, 'location') || '').trim();
    const loc = locIn && locIn !== (m.location || '') ? (OPT.loc.includes(locIn) ? locIn : (bad.push(`${no}: Location “${locIn}” ไม่อยู่ในรายการ`), null)) : null;
    if (rawD != null && rawD !== '' && !d) { bad.push(`${no} ${kind}: อ่านวันที่ “${rawD}” ไม่ได้`); continue; }
    if (d && d > todayIso()) { bad.push(`${no} ${kind}: วันที่ ${dmy(d)} อยู่ในอนาคต`); continue; }
    const ivChange = ivIn > 0 && ivIn !== oldIv ? ivIn : null;
    if (!d && !ivChange && !loc) continue;
    out.push({ m, kind, d, old, older: d && old && d < old, same: d && d === old, iv: ivChange, oldIv, note, loc });
  }
  return { out: out.filter(x => !(x.same && !x.iv && !x.loc)), bad: [...new Set(bad)] };
}
function formReview(F, fileName) {
  const use = new Set(F.out.map((x, i) => i).filter(i => !F.out[i].older));
  modal(`<div class="h-row" style="margin:0 0 6px"><h2 style="margin:0;flex:1">นำเข้าแบบฟอร์มกรอกวันที่ PM / CAL</h2><button class="btn ghost" data-close>ยกเลิก</button></div>
    <p class="sub" style="margin-top:0">${esc(fileName)} · พบการเปลี่ยนแปลง ${F.out.length} แผน${F.bad.length ? ` · ข้าม ${F.bad.length} แถว` : ''}</p>
    ${F.out.length ? `<div class="tbl-wrap pl-tbl"><table><thead><tr><th><input type="checkbox" id="fmAll" aria-label="เลือกทั้งหมด" checked></th><th>Machine</th><th>งาน</th><th>วันที่ทำล่าสุด</th><th>รอบ</th><th>Location</th><th>ผู้รับผิดชอบ</th><th>หมายเหตุ</th></tr></thead><tbody>
      ${F.out.map((x, i) => `<tr><td><input type="checkbox" class="fm-on" data-i="${i}" ${use.has(i) ? 'checked' : ''}></td><td><b class="mono">${esc(x.m.machine_no)}</b><br><span class="sub">${esc(x.m.machine_name || '')}</span></td><td>${x.kind}</td>
        <td>${x.d ? `${x.old ? `<span class="sub">${dmy(x.old)} →</span> ` : ''}<b>${dmy(x.d)}</b>${x.older ? ' <span class="pill s-wait" title="เก่ากว่าวันที่ในระบบ ติ๊กเลือกถ้าต้องการแก้ให้ย้อนกลับ">เก่ากว่าในระบบ</span>' : ''}${!x.old ? ' <span class="pill s-confirm">ใหม่</span>' : ''}` : '<span class="sub">-</span>'}</td>
        <td>${x.iv ? `<span class="sub">${x.oldIv || '-'} →</span> <b>${x.iv} เดือน</b>` : `<span class="sub">${x.oldIv} เดือน</span>`}</td><td>${x.loc ? `<span class="sub">${esc(x.m.location || '-')} →</span> <b>${esc(x.loc)}</b>` : `<span class="sub">${esc(x.m.location || '-')}</span>`}</td><td>${esc(nm(x.m.responsibility))}</td><td class="sub">${esc(x.note || '')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">ไม่มีวันที่หรือรอบที่เปลี่ยนจากในระบบ</div>'}
    ${F.bad.length ? `<details class="pl-box" open><summary>แถวที่ข้าม (${F.bad.length})</summary><ul class="pl-skip">${F.bad.map(b => `<li>${esc(b)}</li>`).join('')}</ul></details>` : ''}
    ${F.out.length ? `<div class="btns" style="margin-top:12px"><button class="btn" id="fmGo">บันทึก <span id="fmN">${use.size}</span> แผน</button><span class="sub">แผนที่วันที่เก่ากว่าในระบบไม่ถูกเลือกไว้ ติ๊กเองถ้าต้องการแก้ย้อนกลับ</span></div>` : ''}`, 'wide');
  const n = () => { const e = $('#fmN'); if (e) e.textContent = use.size; };
  $$('.fm-on').forEach(c => c.onchange = () => { c.checked ? use.add(+c.dataset.i) : use.delete(+c.dataset.i); n(); });
  $('#fmAll') && ($('#fmAll').onchange = e => $$('.fm-on').forEach(c => { c.checked = e.target.checked; c.onchange(); }));
  $('#fmGo') && ($('#fmGo').onclick = async () => {
    const go = $('#fmGo'); go.disabled = true;
    try {
      const per = {};
      [...use].map(i => F.out[i]).forEach(x => { const u = per[x.m.machine_no] ||= {}; const k = x.kind === 'PM' ? 'pm' : 'cal'; if (x.d) u[k + '_last_date'] = x.d; if (x.iv) u[k + '_interval_month'] = x.iv; if (x.loc) u.location = x.loc; });
      for (const [no, u] of Object.entries(per)) { const { error } = await sb.from('machines').update({ ...u, updated_at: new Date().toISOString() }).eq('machine_no', no); if (error) throw error; }
      let created = 0; try { const { data } = await sb.rpc('ensure_pmcal_jobs'); created = data || 0; } catch (e) {}
      closeModal(); toast(`บันทึกวันที่ PM / CAL ${use.size} แผน (${Object.keys(per).length} เครื่อง)` + (created ? ` · เปิดใบงาน PM/CAL ใหม่ ${created}` : '')); reload();
    } catch (e) { go.disabled = false; fail(e); }
  });
}

async function importExcel(file) {
  try {
    const wb0 = XLSX.read(await file.arrayBuffer(), { cellDates: true, cellStyles: true });
    const pn = Object.keys(wb0.Sheets).find(n => n.trim().toUpperCase() === PLAN_SHEET);
    const fn = Object.keys(wb0.Sheets).find(n => n.trim() === FORM_SHEET);
    if (fn) { const { sheet: sh2, g: g2 } = readBook(wb0); const F = parseForm(sh2(FORM_SHEET) || [], g2); return formReview(F, file.name); }
    if (pn) { const P = parsePlanSheet(wb0.Sheets[pn]); if (!P) return toast('อ่านหัวตารางในชีท ' + PLAN_SHEET + ' ไม่ได้ (ต้องมีคอลัมน์ Machine number, Activity, Jan–Dec)'); return planReview(P, file.name); }
    const { sheet, g } = readBook(wb0);
    const mm = sheet('Machine Master') || [];
    const skip = no => /^ตัวอย่าง|^example/i.test(no);
    const engOf = t => fdOfType(t === 'เครื่องทดสอบ' ? 'เครื่องทดสอบ' : 'เครื่องจักร');
    const rows = mm.filter(r => g(r, 'machine number') && !skip(String(g(r, 'machine number')))).map(r => {
      const type = g(r, 'machine type'), eng = String(g(r, 'eng,foreman', 'eng, foreman') || '');
      const pmD = xDate(g(r, 'pm date')), pmI = parseInt(g(r, 'pm interval')) || null, calD = xDate(g(r, 'cal date')), calI = parseInt(g(r, 'cal interval')) || null;
      const row = {
        machine_no: String(g(r, 'machine number')).trim(), machine_name: String(g(r, 'machine name') || g(r, 'machine number')),
        model: g(r, 'model'), serial_number: g(r, 'serial number') && String(g(r, 'serial number')), machine_type: type, location: g(r, 'location'),
        status: g(r, 'staus', 'status') || 'Active', priority: mPrio(g(r, 'priority')), maintenance_type: g(r, 'maintenance type') || 'No Plan',
        responsibility: g(r, 'responsibility') && String(g(r, 'responsibility')).toLowerCase(), eng_foreman: domainOk(eng.trim()) ? eng.trim().toLowerCase() : engOf(type),
        supplier: g(r, 'vendor', 'supplier'), contact_person: g(r, 'contact person'), phone: g(r, 'เบอร์โทรศัพท์') && String(g(r, 'เบอร์โทรศัพท์')), email: g(r, 'e-mail'), other_contact: g(r, 'line/ช่องทางอื่น'),
        updated_at: new Date().toISOString()
      };
      // คอลัมน์ PM/CAL ในชีทเดียวกัน (แบบฟอร์มใหม่) — ใส่เฉพาะเมื่อมีข้อมูล เพื่อไม่ลบค่าที่ระบบอัปเดตไว้
      if ('pm date' in r || 'pm interval' in r) Object.assign(row, { pm_last_date: pmD, pm_interval_month: pmI });
      if ('cal date' in r || 'cal interval' in r) Object.assign(row, { cal_last_date: calD, cal_interval_month: calI });
      return row;
    });
    let users = 0;
    const ur = sheet('ผู้ใช้');
    if (ur) {
      const { out } = parseUsers(ur, g);
      const merged = D.profiles.map(x => out.find(u => u.email === x.email) || x).concat(out.filter(u => !D.profiles.some(x => x.email === u.email)));
      if (out.length && merged.some(x => x.email === S.me.email && (x.role === 'admin' || x.is_admin))) { const { error } = await sb.from('app_users').upsert(out); if (error) throw error; users = out.length; await loadAll(); rows.forEach(r => { if (!r.eng_foreman) r.eng_foreman = engOf(r.machine_type); }); }
    }
    // upsert แยกตามชุดคอลัมน์ (PostgREST ต้องการคีย์เท่ากันทุกแถว)
    const groups = {}; rows.forEach(r => { const k = Object.keys(r).sort().join(','); (groups[k] ||= []).push(r); });
    for (const g2 of Object.values(groups)) { const { error } = await sb.from('machines').upsert(g2); if (error) throw error; }
    // คอลัมน์ "อุปกรณ์ของเครื่อง" (ถ้ามี): ใส่หลังบันทึกเครื่องทั้งหมดแล้ว เพื่อให้อ้างเครื่องในไฟล์เดียวกันได้
    if (D.hasParts) for (const r of mm) {
      if (!('อุปกรณ์ของเครื่อง' in r || 'parent machine' in r)) continue;
      const no = String(g(r, 'machine number') || '').trim(); if (!no || skip(no)) continue;
      const par = String(g(r, 'อุปกรณ์ของเครื่อง', 'parent machine') || '').trim() || null;
      if (par === no) continue;
      const { error } = await sb.from('machines').update({ parent_machine: par }).eq('machine_no', no); if (error) throw error;
    }
    let plan = 0;
    for (const [sh, dk] of [['PM Master', 'pm'], ['CAL Master', 'cal']]) {
      for (const r of (sheet(sh) || []).filter(r => g(r, 'machine number'))) {
        const { error } = await sb.from('machines').update({ [dk + '_last_date']: xDate(g(r, dk + ' date')), [dk + '_interval_month']: parseInt(g(r, 'interval')) || null }).eq('machine_no', String(g(r, 'machine number')));
        if (!error) plan++;
      }
    }
    plan += rows.filter(r => r.pm_last_date || r.cal_last_date).length;
    let created = 0; try { const { data } = await sb.rpc('ensure_pmcal_jobs'); created = data || 0; } catch (e) {}
    // Vendors + Spare Parts (v3.6)
    let nv = 0, np = 0;
    const list = v => String(v || '').split(/[,\s]+/).map(x => x.trim()).filter(Boolean);
    if (D.hasParts) {
      const vrows = (sheet('Vendors') || []).filter(r => g(r, 'vendor') && !/^ตัวอย่าง/.test(String(g(r, 'vendor')))).map(r => ({ name: String(g(r, 'vendor')).trim(), contact_person: g(r, 'contact person'), phone: g(r, 'เบอร์โทรศัพท์') && String(g(r, 'เบอร์โทรศัพท์')), email: g(r, 'e-mail'), other_contact: g(r, 'line/ช่องทางอื่น'), machines: list(g(r, 'machine number (คั่นด้วย ,)', 'machine number')), work_type: g(r, 'ประเภทงาน'), note: g(r, 'หมายเหตุ') }));
      // นำเข้าซ้ำได้: ช่องว่างในไฟล์ไม่ลบข้อมูลเดิม · รายการเครื่องรวมกับที่ผูกไว้แล้ว (เอาเครื่องออกทำในหน้า Vendor)
      const merged = vrows.map(v => { const old = D.vendors.find(x => x.name === v.name); if (!old) return v; const keep = {}; Object.entries(v).forEach(([k, val]) => { if (val != null && val !== '' && k !== 'machines') keep[k] = val; }); return { ...old, ...keep, machines: [...new Set([...(old.machines || []), ...v.machines])] }; });
      if (merged.length) { const { error } = await sb.from('vendors').upsert(merged); if (error) throw error; nv = merged.length; }
      const prows = (sheet('Spare Parts') || []).filter(r => g(r, 'part no') && !/^ตัวอย่าง/.test(String(g(r, 'part no'))));
      for (const r of prows) {
        const pn = String(g(r, 'part no')).trim(), want = Number(g(r, 'คงเหลือ (ยอดยกมา)', 'คงเหลือ') || 0), had = D.parts.find(x => x.part_no === pn);
        const row = { part_no: pn, name: String(g(r, 'ชื่ออะไหล่') || pn), spec: g(r, 'spec'), unit: g(r, 'หน่วย') || 'ชิ้น', min_qty: g(r, 'min') != null ? Number(g(r, 'min')) : null, max_qty: g(r, 'max') != null ? Number(g(r, 'max')) : null, location: g(r, 'ที่เก็บ (rack)', 'ที่เก็บ'), unit_price: g(r, 'ราคา/หน่วย (บาท)') != null ? Number(g(r, 'ราคา/หน่วย (บาท)')) : null, lead_days: g(r, 'lead time (วัน)') != null ? parseInt(g(r, 'lead time (วัน)')) : null, machines: list(g(r, 'machine number (คั่นด้วย ,)', 'machine number')), vendor: g(r, 'vendor') };
        const { error } = await sb.from('spare_parts').upsert(row); if (error) throw error;
        // ยอดยกมาใช้เฉพาะอะไหล่ใหม่ · อะไหล่ที่มีอยู่แล้วไม่เปลี่ยนยอด (นับสต็อกแล้วใช้ปุ่ม ปรับยอด ในเว็บ)
        if (!had && want > 0) { const r2 = await sb.from('part_tx').insert({ part_no: pn, qty: want, kind: 'opening', note: 'ยอดยกมา (นำเข้าจาก Excel)' }); if (r2.error) throw r2.error; }
        np++;
      }
    }
    const later = (D.hasParts ? ['จุดวัดไฟ', 'ทะเบียนเอกสาร'] : ['Vendors', 'Spare Parts', 'จุดวัดไฟ', 'ทะเบียนเอกสาร']).filter(n => sheet(n)?.length);
    toast(`นำเข้าเครื่องจักร ${rows.length} เครื่อง · แผน PM/CAL ${plan} รายการ · เปิดใบงาน PM/CAL ใหม่ ${created}` + (users ? ` · ผู้ใช้ ${users} คน` : '') + (np ? ` · อะไหล่ ${np} รายการ` : '') + (nv ? ` · Vendor ${nv} ราย` : '') + (later.length ? ` · ชีท ${later.join(', ')} จะนำเข้าในระยะ 3` : ''));
    reload();
  } catch (e) { fail(e); }
}

/* ---------- documents ---------- */
// เพิ่มเอกสาร (pre = { machine, kind }) หรือแก้ข้อมูลเอกสาร (pre = { doc })
function docForm(pre = {}) {
  const d0 = pre.doc, rv = pre.rev, dv = d0 || rv;
  modal(`<h2>${d0 ? 'แก้ไขเอกสาร' : rv ? 'ออกฉบับใหม่' : 'เพิ่มเอกสาร'}</h2>${rv ? `<p class="sub">ฉบับเดิม ${esc(docRef(rv) || 'ไม่ได้ระบุ Revision')} จะย้ายไปอยู่ใน "ฉบับเก่า" ให้เอง</p>` : ''}<form id="fDoc" class="form">
    <div class="field full"><label for="dTitle">ชื่อเอกสาร *</label><input id="dTitle" class="inp" required value="${esc(dv?.title || '')}"></div>
    <div class="field"><label for="dNo">เลขที่เอกสาร</label><input id="dNo" class="inp" maxlength="60" value="${esc(dv?.doc_no || '')}" placeholder="เช่น WI-XX-001"></div>
    <div class="field"><label for="dRev">Revision${rv ? ' ใหม่ *' : ''}</label><input id="dRev" class="inp" maxlength="20" ${rv ? 'required' : ''} value="${esc(d0?.rev || '')}" placeholder="เช่น 02"></div>
    <div class="field"><label for="dKind">ประเภท</label><select id="dKind" class="inp">${opts(OPT.docKind, dv?.kind || pre.kind || OPT.docKind[0])}</select></div>
    <div class="field"><label for="dValid">ใช้ได้ถึง (ถ้ามี เช่น ใบ Certificate)</label><input id="dValid" class="inp" type="date" value="${esc(d0?.valid_until || '')}"></div>
    <div class="field"><label for="dMachine">เครื่องจักร</label><select id="dMachine" class="inp"><option value="">— ไม่ระบุ —</option>${D.machines.map(m => `<option value="${esc(m.machine_no)}">${esc(m.machine_no)} · ${esc(m.machine_name)}</option>`).join('')}</select></div>
    <div class="field full"><label for="dTags">คำค้น (คั่นด้วยช่องว่าง)</label><input id="dTags" class="inp" value="${esc(dv?.tags || '')}"></div>
    ${d0 ? `<p class="sub full" style="margin:0">ไฟล์ / ลิงก์เดิมคงไว้ · ถ้าจะเปลี่ยนไฟล์ ให้เพิ่มเอกสารใหม่แล้วลบอันเดิม</p>` : `<div class="field"><label for="dFile">ไฟล์</label><input id="dFile" type="file" class="inp"></div>
    <div class="field"><label for="dUrl">หรือ ลิงก์ (SharePoint / OneDrive)</label><input id="dUrl" class="inp" type="url" placeholder="https://"></div>
    <div class="field full"><label><input type="checkbox" id="dLock" ${rv?.restricted ? 'checked' : ''}> จำกัดสิทธิ์ (เห็นเฉพาะ Foreman Day, Manager และผู้ดูแลระบบ)</label></div>`}
    <div class="full btns"><button class="btn" type="submit" id="dSave">บันทึก</button><button class="btn ghost" type="button" data-close>ยกเลิก</button></div></form>`);
  const mSel = pre.machine || dv?.machine_no; if (mSel) $('#dMachine').value = mSel;
  $('#fDoc').onsubmit = async e => {
    e.preventDefault();
    const vu = $('#dValid').value || null, dn = $('#dNo').value.trim() || null, dr = $('#dRev').value.trim() || null;
    if (rv && dr === rv.rev) return toast('Revision ต้องไม่ซ้ำฉบับเดิม');
    if (d0) {
      const patch = { title: $('#dTitle').value.trim(), kind: $('#dKind').value, machine_no: $('#dMachine').value || null, tags: $('#dTags').value.trim() };
      if (vu || d0.valid_until) patch.valid_until = vu;
      if (dn || d0.doc_no) patch.doc_no = dn; if (dr || d0.rev) patch.rev = dr;
      const { error } = await sb.from('documents').update(patch).eq('id', d0.id); if (error) return fail(error);
      closeModal(); toast('บันทึกแล้ว'); return reload();
    }
    const f = $('#dFile').files[0], url = $('#dUrl').value.trim(), lock = $('#dLock').checked;
    if (!f && !url) return toast('แนบไฟล์หรือใส่ลิงก์');
    $('#dSave').disabled = true;
    let file_path = null;
    if (f) {
      file_path = (lock ? 'restricted/' : 'public/') + Date.now() + '-' + f.name.replace(/[^\w.\-]+/g, '_');
      const { error } = await sb.storage.from('documents').upload(file_path, f);
      if (error) { $('#dSave').disabled = false; return fail(error); }
    }
    const { error } = await sb.from('documents').insert({ ...(vu ? { valid_until: vu } : {}), ...(dn ? { doc_no: dn } : {}), ...(dr ? { rev: dr } : {}), ...(rv ? { replaces: rv.id } : {}), title: $('#dTitle').value.trim(), kind: $('#dKind').value, machine_no: $('#dMachine').value || null, tags: $('#dTags').value.trim(), restricted: lock, file_path, url: url || null, uploaded_by: S.me.email });
    if (error) { $('#dSave').disabled = false; return fail(error); }
    closeModal(); toast(rv ? 'ออกฉบับใหม่แล้ว' : 'เพิ่มเอกสารแล้ว'); reload();
  };
}
const noWiList = (ms, w) => ms.length ? `<p class="sub">นับเฉพาะเครื่องหลักที่ยังใช้งาน ไม่รวมอุปกรณ์ประกอบ</p><div class="gd-rows">${ms.map(m => `<div class="box gd-r"><div><a href="?m=${encodeURIComponent(m.machine_no)}" class="folio" data-scan="${esc(m.machine_no)}">${esc(m.machine_no)}</a> ${esc(m.machine_name || '')}<div class="sub">${esc(m.location || '')}</div></div>${w ? `<button class="btn ghost sm" data-docadd="${esc(m.machine_no)}|SOP/WI">+ เพิ่ม WI</button>` : ''}</div>`).join('')}</div>` : '<div class="empty">ทุกเครื่องมี WI แล้ว</div>';
async function openDoc(id) {
  const d = D.docs.find(x => x.id == id); if (!d) return;
  if (d.url) return /^https?:/i.test(d.url) ? window.open(d.url, '_blank', 'noopener') : toast('ลิงก์ไม่ถูกต้อง');
  const w = window.open('', '_blank'); if (w) w.opener = null;   // เปิดหน้าต่างก่อนรอไฟล์ ไม่ให้มือถือบล็อก
  const { data, error } = await sb.storage.from('documents').createSignedUrl(d.file_path, 600);
  if (error) { w?.close(); return fail(error); }
  if (w) w.location.href = data.signedUrl; else location.href = data.signedUrl;
}
async function delDoc(id, btn) {
  if (btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = 'ยืนยันลบ?'; return; }
  const d = D.docs.find(x => x.id == id);
  if (d?.file_path) await sb.storage.from('documents').remove([d.file_path]);
  const { error } = await sb.from('documents').delete().eq('id', id);
  if (error) return fail(error);
  toast('ลบแล้ว'); reload();
}


/* ---------- Excel สำหรับผู้ดูแลระบบ: แบบฟอร์มกรอกข้อมูลเครื่อง · แบบฟอร์มตรวจ ---------- */
const XJS = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const xFill = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
const xThin = { style: 'thin', color: { argb: 'FF9AA6B5' } }, xBorder = { top: xThin, left: xThin, bottom: xThin, right: xThin };
async function xSave(wb, name) {
  const buf = await wb.xlsx.writeBuffer();
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
// แบบฟอร์มกรอกข้อมูลเครื่อง: หัวคอลัมน์เดียวกับที่ "นำเข้าจาก Excel" อ่าน · มีเครื่องที่อยู่ในระบบแล้ว แก้แล้วนำเข้ากลับได้
async function machineTplExport() {
  if (!isAdmin()) return toast('เฉพาะผู้ดูแลระบบ');
  try {
    if (typeof ExcelJS === 'undefined') await loadJs(XJS);
    const wb = new ExcelJS.Workbook();
    const cols = [['Machine number', 16, 1], ['Machine Name', 30, 1], ['Model', 16], ['Serial Number', 16], ['Machine Type', 15, 0, 'type'], ['Location', 26, 0, 'loc'],
      ['Status', 12, 0, 'mstatus'], ['Priority', 10, 0, 'prio'], ['Maintenance Type', 15, 0, 'mtype'], ['Responsibility', 26, 0, 'user'], ['Eng,Foreman', 26, 0, 'user'],
      ['Vendor', 24], ['Contact Person', 18], ['เบอร์โทรศัพท์', 15], ['E-mail', 24], ['Line/ช่องทางอื่น', 16], ['PM DATE', 12, 0, 'date'], ['PM Interval', 10, 0, 'int'],
      ['CAL DATE', 12, 0, 'date'], ['CAL Interval', 10, 0, 'int'], ...(D.hasParts ? [['อุปกรณ์ของเครื่อง', 16]] : [])];
    const hw = wb.addWorksheet('วิธีกรอก'); hw.getColumn(1).width = 112;
    [['แบบฟอร์มกรอกข้อมูลเครื่องจักร · ' + C.APP_NAME, { bold: true, size: 14 }], ['สร้างเมื่อ ' + dmy(todayIso()) + ' · มีเครื่องในระบบ ' + D.machines.length + ' เครื่อง (อยู่ในชีทแล้ว แก้ไขได้)', { color: { argb: 'FF555555' } }], ['', {}],
      ['1. กรอกที่ชีท “Machine Master” 1 แถว = 1 เครื่อง · ช่องหัวสีเขียวเข้ม (Machine number, Machine Name) ต้องกรอก', {}],
      ['2. Machine Type, Location, Status, Priority, Maintenance Type, Responsibility, Eng,Foreman: กดช่องแล้วกดลูกศรเลือกจากรายการ', {}],
      ['3. Responsibility / Eng,Foreman ใส่อีเมลของผู้ใช้ในระบบ · Priority: High / Medium / Low', {}],
      ['4. PM DATE / CAL DATE = วันที่ทำครั้งล่าสุด (วัน/เดือน/ปี ค.ศ. เช่น 15/03/2026) · PM / CAL Interval = รอบเป็นเดือน (เช่น 12)', {}],
      ...(D.hasParts ? [['5. อุปกรณ์ของเครื่อง: ใส่ Machine number ของเครื่องหลัก (เช่น Extensometer ของเครื่อง UTM) · เครื่องหลักเว้นว่าง', {}]] : []),
      ['แถวที่ขึ้นต้นด้วย “ตัวอย่าง” ระบบจะข้ามให้ · ห้ามเปลี่ยนชื่อหัวคอลัมน์ · ช่องว่าง = ไม่มีข้อมูล (ถ้าเครื่องเดิมมีค่าอยู่ ค่าจะถูกลบ)', {}],
      ['เสร็จแล้วบันทึกไฟล์ แล้วไปที่ ข้อมูลหลัก → เครื่องจักร → นำเข้าจาก Excel', { bold: true }]].forEach(([t, f], i) => { const c = hw.getCell(i + 1, 1); c.value = t; c.font = f; });
    const ws = wb.addWorksheet('Machine Master', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    const users = D.profiles.filter(u => u.active !== false).map(u => u.email).sort();
    const lists = wb.addWorksheet('ตัวเลือก', { state: 'hidden' }), ref = {};
    [['type', OPT.type], ['loc', OPT.loc], ['mstatus', OPT.mstatus], ['prio', OPT.prio], ['mtype', OPT.mtype], ['user', users]].forEach(([k, vals], j) => {
      lists.getCell(1, j + 1).value = k; vals.forEach((v, i) => lists.getCell(i + 2, j + 1).value = v);
      const L = String.fromCharCode(65 + j); ref[k] = `'ตัวเลือก'!$${L}$2:$${L}$${Math.max(2, vals.length + 1)}`;
    });
    cols.forEach(([h, w, req], i) => { ws.getColumn(i + 1).width = w; const c = ws.getCell(1, i + 1); c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = xFill(req ? 'FF1F7A3E' : 'FF1D64A8'); c.alignment = { wrapText: true, vertical: 'middle' }; c.border = xBorder; });
    ws.getRow(1).height = 30;
    const dt = d => d ? new Date(d + 'T00:00:00Z') : null;
    const rows = [['ตัวอย่าง-01', 'ตัวอย่าง: Twin Screw Extruder', 'ZSK 40', 'SN-0001', OPT.type[0], OPT.loc[0], 'Active', 'Medium', 'PM', users[0] || '', '', 'บริษัท ตัวอย่าง จำกัด', '', '', '', '', dt(todayIso()), 12, null, null, ...(D.hasParts ? [''] : [])],
      ...D.machines.slice().sort((a, b) => a.machine_no.localeCompare(b.machine_no)).map(m => [m.machine_no, m.machine_name, m.model, m.serial_number, m.machine_type, m.location, m.status, m.priority, m.maintenance_type, m.responsibility, m.eng_foreman,
        m.supplier, m.contact_person, m.phone, m.email, m.other_contact, dt(m.pm_last_date), m.pm_interval_month, dt(m.cal_last_date), m.cal_interval_month, ...(D.hasParts ? [m.parent_machine || ''] : [])])];
    rows.forEach((v, k) => { const row = ws.getRow(k + 2); v.forEach((x, i) => { const c = row.getCell(i + 1); c.value = x ?? null; c.border = xBorder; if (cols[i][3] === 'date') c.numFmt = 'dd/mm/yyyy'; if (k === 0) c.font = { italic: true, color: { argb: 'FF8A94A3' } }; }); });
    const last = Math.max(rows.length + 1, 300);   // เผื่อแถวว่างให้เพิ่มเครื่องใหม่
    cols.forEach(([, , , kind], i) => {
      const L = ws.getColumn(i + 1).letter, r = `${L}2:${L}${last}`;
      if (ref[kind]) ws.dataValidations.add(r, { type: 'list', allowBlank: true, formulae: [ref[kind]], showErrorMessage: kind !== 'loc', errorStyle: kind === 'loc' ? 'information' : 'stop', errorTitle: cols[i][0], error: 'เลือกจากรายการ (กดลูกศรที่ช่อง)' });
      if (kind === 'int') ws.dataValidations.add(r, { type: 'whole', operator: 'between', allowBlank: true, formulae: [1, 120], showErrorMessage: true, error: 'รอบเป็นจำนวนเดือน 1–120' });
      if (kind === 'date') ws.dataValidations.add(r, { type: 'date', operator: 'between', allowBlank: true, formulae: [new Date(Date.UTC(2000, 0, 1)), new Date(Date.UTC(2040, 11, 31))], showErrorMessage: true, error: 'กรอกเป็นวันที่ เช่น 15/03/2026' });
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: cols.length } };
    await xSave(wb, `CAPD-Machine-Master-${todayIso()}.xlsx`);
    toast('ดาวน์โหลดแบบฟอร์มแล้ว · มีเครื่องเดิม ' + D.machines.length + ' เครื่อง');
  } catch (e) { fail(e); }
}
// แบบฟอร์มตรวจ → Excel: สรุป + หัวข้อทั้งหมด + ใบตรวจรายเดือน (พิมพ์ A4 แนวนอน ใช้เป็นกระดาษสำรองได้)
async function ckTplExport(id) {
  if (!isAdmin()) return toast('เฉพาะผู้ดูแลระบบ');
  const ts = (D.ckTpl || []).filter(t => !id || t.id === id); if (!ts.length) return toast('ยังไม่มีแบบฟอร์ม');
  try {
    if (typeof ExcelJS === 'undefined') await loadJs(XJS);
    const wb = new ExcelJS.Workbook(), ms = t => D.machines.filter(m => m.checklist_template === t.id).sort((a, b) => a.machine_no.localeCompare(b.machine_no));
    const crit = it => it.k === 'num' ? [it.min != null || it.max != null ? `${it.min ?? '…'} – ${it.max ?? '…'}` : 'จดค่า', it.u].filter(Boolean).join(' ') : 'OK / NG';
    const head = (ws, hs, ws2) => { hs.forEach((h, i) => { const c = ws.getCell(1, i + 1); c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = xFill('FF1D64A8'); c.border = xBorder; c.alignment = { vertical: 'middle', wrapText: true }; ws.getColumn(i + 1).width = ws2[i]; }); ws.views = [{ state: 'frozen', ySplit: 1 }]; };
    const cell = (c, v) => { c.value = v ?? null; c.border = xBorder; c.alignment = { vertical: 'top', wrapText: true }; };
    const s1 = wb.addWorksheet('สรุป'); head(s1, ['แบบฟอร์ม', 'จำนวนข้อ', 'ใช้กับเครื่อง', 'แก้ไขล่าสุด'], [36, 10, 70, 14]);
    ts.forEach((t, k) => { const r = s1.getRow(k + 2); [t.name, t.items.length, ms(t).map(m => `${m.machine_no} ${m.machine_name || ''}`.trim()).join('\n') || '(ยังไม่ผูกเครื่อง)', t.updated_at ? dmy(new Date(t.updated_at)) : ''].forEach((v, i) => cell(r.getCell(i + 1), v)); });
    const s2 = wb.addWorksheet('หัวข้อทั้งหมด'); head(s2, ['แบบฟอร์ม', 'ข้อ', 'หัวข้อตรวจ', 'ชนิด', 'ต่ำสุด', 'สูงสุด', 'หน่วย', 'ความถี่'], [30, 6, 64, 10, 9, 9, 10, 15]);
    let n = 2; ts.forEach(t => t.items.forEach((it, i) => { const r = s2.getRow(n++); [t.name, i + 1, it.t, it.k === 'num' ? 'ตัวเลข' : 'OK / NG', it.min ?? null, it.max ?? null, it.u || null, CKF[it.f] || 'ทุกครั้ง'].forEach((v, j) => cell(r.getCell(j + 1), v)); }));
    const used = new Set(['สรุป', 'หัวข้อทั้งหมด']);
    for (const t of ts) {
      let nm0 = String(t.name).replace(/[\\\/*?:\[\]]/g, ' ').trim().slice(0, 28) || 'แบบฟอร์ม', sn = nm0, k = 2; while (used.has(sn)) sn = `${nm0} ${k++}`; used.add(sn);
      const ws = wb.addWorksheet(sn, { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: .3, right: .3, top: .4, bottom: .4, header: .2, footer: .2 } } });
      const D0 = 4, LAST = D0 + 30, NOTE = LAST + 1, mc = ms(t);
      ws.getColumn(1).width = 4; ws.getColumn(2).width = 46; ws.getColumn(3).width = 13; for (let c = D0; c <= LAST; c++) ws.getColumn(c).width = 3.6; ws.getColumn(NOTE).width = 14;
      ws.mergeCells(1, 1, 1, NOTE); Object.assign(ws.getCell(1, 1), { value: 'แบบฟอร์มตรวจก่อนใช้งาน · ' + t.name, font: { bold: true, size: 14 } });
      ws.mergeCells(2, 1, 2, 3); Object.assign(ws.getCell(2, 1), { value: 'เครื่อง: ' + (mc.map(m => m.machine_no).join(', ') || '................................'), font: { size: 11 }, alignment: { wrapText: true, vertical: 'top' } });
      ws.mergeCells(2, D0, 2, NOTE); Object.assign(ws.getCell(2, D0), { value: 'เดือน .............................  ปี .................', alignment: { horizontal: 'right' } });
      ws.getRow(2).height = mc.length > 6 ? 30 : 18;
      ['ข้อ', 'หัวข้อตรวจ', 'เกณฑ์ / ความถี่'].forEach((h, i) => { const c = ws.getCell(3, i + 1); c.value = h; });
      for (let d = 1; d <= 31; d++) ws.getCell(3, D0 + d - 1).value = d;
      ws.getCell(3, NOTE).value = 'หมายเหตุ';
      for (let c = 1; c <= NOTE; c++) { const x = ws.getCell(3, c); x.font = { bold: true }; x.fill = xFill('FFE5EEF8'); x.border = xBorder; x.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; }
      t.items.forEach((it, i) => {
        const r = ws.getRow(4 + i); r.height = it.t.length > 55 ? 30 : 18;
        [i + 1, it.t, crit(it) + (CKF[it.f] ? '\n' + CKF[it.f] : '')].forEach((v, j) => { const c = r.getCell(j + 1); c.value = v; c.alignment = { vertical: 'middle', wrapText: true, horizontal: j === 1 ? 'left' : 'center' }; });
        for (let c = 1; c <= NOTE; c++) { r.getCell(c).border = xBorder; if (it.k === 'num' && c >= D0 && c <= LAST) r.getCell(c).fill = xFill('FFF6F8FB'); }
        if (CKF[it.f] || it.k === 'num') r.getCell(3).font = { size: 9 };
      });
      const sig = 4 + t.items.length, r = ws.getRow(sig); r.height = 30;
      ws.mergeCells(sig, 1, sig, 3); Object.assign(r.getCell(1), { value: 'ผู้ตรวจ (ลงชื่อ)', font: { bold: true }, alignment: { vertical: 'middle' } });
      for (let c = 1; c <= NOTE; c++) r.getCell(c).border = xBorder;
      ws.mergeCells(sig + 1, 1, sig + 1, NOTE);
      Object.assign(ws.getCell(sig + 1, 1), { value: 'ใส่เครื่องหมาย  √ = ปกติ   × = ไม่ปกติ (เขียนอาการในหมายเหตุ แล้วแจ้งหัวหน้างาน)   - = ไม่ได้ตรวจ  · ข้อที่เป็นตัวเลข กรอกค่าที่วัดได้ · สัปดาห์ละ / เดือนละครั้ง ตรวจเฉพาะครั้งแรกของสัปดาห์ (เริ่มวันจันทร์) / ของเดือน', font: { size: 9 }, alignment: { wrapText: true } });
      ws.getRow(sig + 1).height = 26;
      ws.mergeCells(sig + 2, 1, sig + 2, NOTE);
      Object.assign(ws.getCell(sig + 2, 1), { value: `Export จาก ${C.APP_NAME} ${dmy(todayIso())} · ตรวจผ่านระบบ: สแกน QR ที่เครื่อง`, font: { size: 9, color: { argb: 'FF8A94A3' } } });
      ws.pageSetup.printTitlesRow = '3:3';
    }
    await xSave(wb, id ? `CAPD-Checklist-${String(ts[0].name).replace(/[\\\/:*?"<>|]/g, ' ').trim()}.xlsx` : `CAPD-Checklist-Forms-${todayIso()}.xlsx`);
    toast(`Export แล้ว ${ts.length} แบบฟอร์ม`);
  } catch (e) { fail(e); }
}

/* ---------- export ---------- */
function exportRequests() {
  const rows = D.requests.map(q => { const m = M(q.machine_no); return {
    'เลขที่ใบงาน': q.id, 'Machine number': q.machine_no, 'Machine Name': m.machine_name, 'Location': m.location, 'ประเภทงาน': jobType(q), 'สถานะ': SL[q.status] || q.status,
    'ผู้เปิดใบงาน': q.reporter, 'วันที่เปิด': fd(q.created_at), 'อาการที่พบ': q.symptom, 'วิธีแก้ไขเบื้องต้น': q.first_fix, 'ความเร่งด่วน': q.urgency, 'กำหนดเสร็จ': sla(q) ? fdt(sla(q).due) : '', 'ทันกำหนด': sla(q) && q.status === 'closed' ? (isLate(q) ? 'เกิน' : 'ทัน') : '',
    'อนุมัติโดย': q.approved_by, 'ผู้รับผิดชอบ': q.assignee, 'เลขที่ SAP/K2': q.external_ref, 'Vendor': q.vendor, 'ราคาใบเสนอราคา': q.quotation_amount != null ? Number(q.quotation_amount) : null,
    'เลขที่ MEMO': q.memo_no, 'ผู้อนุมัติ MEMO': (q.memo_approvers || []).join(' → '), 'เลขที่ PO': q.po_no, 'วันนัด Vendor': q.vendor_date, 'ครบกำหนด PM/CAL': q.due_date,
    'วิธีการแก้ไข': q.fix_detail, 'สาเหตุ': q.root_cause, 'อะไหล่ที่ใช้': q.parts_used, 'ค่าใช้จ่าย(บาท)': q.cost_thb != null ? Number(q.cost_thb) : null,
    'เริ่ม': fd(q.start_at), 'เสร็จ': fd(q.end_at), 'Downtime (นาที)': q.downtime_min, 'ปิดงานโดย': q.closed_by }; });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Maintenance Requests');
  // หัวคอลัมน์เดียวกับแบบฟอร์ม Excel → แก้แล้วนำเข้ากลับได้
  const mm = D.machines.map(m => ({ 'Machine number': m.machine_no, 'Machine Name': m.machine_name, 'Model': m.model, 'Serial Number': m.serial_number, 'Machine Type': m.machine_type, 'Location': m.location, 'Status': m.status, 'Priority': m.priority, 'Maintenance Type': m.maintenance_type, 'Responsibility': m.responsibility, 'Eng,Foreman': m.eng_foreman,
    'Vendor': m.supplier, 'Contact Person': m.contact_person, 'เบอร์โทรศัพท์': m.phone, 'E-mail': m.email, 'Line/ช่องทางอื่น': m.other_contact, 'PM DATE': m.pm_last_date, 'PM Interval': m.pm_interval_month, 'CAL DATE': m.cal_last_date, 'CAL Interval': m.cal_interval_month, ...(D.hasParts ? { 'อุปกรณ์ของเครื่อง': m.parent_machine || '' } : {}) }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mm), 'Machine Master');
  XLSX.writeFile(wb, 'CAPD-Maintenance-' + todayStr() + '.xlsx');
}

/* ---------- ลบไฟล์แนบ ---------- */
// คนที่แนบไฟล์ลบได้ระหว่างขั้นตอนของตัวเอง · Admin ลบได้ทุกเวลา · ไฟล์ใบเสนอราคา/MEMO ล็อกหลังส่ง MEMO
function canRemoveAtt(q, a) {
  if (isAdmin()) return true;
  const me = S.me.email; if (!OPEN(q.status) || (a.by && a.by !== me) || (!a.by && q.reporter !== me)) return false;
  if (['pending_fd', 'returned'].includes(q.status)) return q.reporter === me;
  if (['quotation', 'memo_rejected'].includes(q.status)) return q.assignee === me || role() === 'foreman_day';
  if (q.status === 'po_vendor') return !['quotation', 'memo'].includes(a.kind) && (q.assignee === me || canFD(q.machine_no));
  return false;
}
async function removeAtt(path, btn) {
  const q = D.requests.find(x => x.id === S.sel); if (!q) return;
  const a = S.att.find(x => x.path === path) || (q.attachments || []).find(x => x.path === path) || { path, name: path.split('/').pop() };
  if (btn.dataset.sure !== '1') { btn.dataset.sure = '1'; btn.textContent = 'ลบ?'; btn.classList.add('sure'); setTimeout(() => { if (document.body.contains(btn)) { btn.dataset.sure = ''; btn.textContent = '×'; btn.classList.remove('sure'); } }, 4000); return; }
  btn.disabled = true;
  const patch = { attachments: (q.attachments || []).filter(x => x.path !== path) };
  if ((q.photos || []).includes(path)) patch.photos = q.photos.filter(x => x !== path);
  if ((q.quotes || []).some(x => x.file === path)) patch.quotes = q.quotes.map(x => x.file === path ? { ...x, file: null } : x);
  const { error } = await sb.from('requests').update(patch).eq('id', q.id);
  if (error) { btn.disabled = false; return fail(error); }
  if (isAdmin()) { try { await sb.storage.from('request-photos').remove([path]); } catch (x) { /* ไฟล์ค้างไม่กระทบการใช้งาน */ } }
  await addLog(q.id, `ลบไฟล์แนบ (${ATT[a.kind] || 'ไฟล์'}): ${a.name}`);
  toast('ลบไฟล์แล้ว'); await loadAll(); openDetail(q.id, false);
}

/* ---------- แก้ไข / ลบใบงาน ---------- */
// ผู้เปิดใบงานแก้ข้อมูลแจ้งซ่อมได้จนกว่า FD จะอนุมัติ · Admin แก้ได้ทุกสถานะ (ฐานข้อมูลตรวจซ้ำใน guard_request)
const canEdit = q => isAdmin() || (q.reporter === S.me.email && ['pending_fd', 'returned'].includes(q.status));
const EDIT_BASE = [['machine_no', 'เครื่องจักร', 'machine'], ['urgency', 'ความเร่งด่วน', OPT.prio], ['symptom', 'อาการที่พบ', 'area'], ['first_fix', 'วิธีแก้ไขเบื้องต้น', 'area']];
const EDIT_ADMIN = [['external_ref', 'เลขที่แจ้ง SAP / K2', 'text'], ['vendor', 'Vendor', 'text'], ['quotation_amount', 'ราคาใบเสนอราคา (บาท)', 'number'], ['memo_no', 'เลขที่ MEMO', 'text'], ['po_no', 'เลขที่ PO', 'text'], ['vendor_date', 'วันนัด Vendor', 'date']];
const EDIT_CLOSED = [['fix_detail', 'วิธีการแก้ไข', 'area'], ['root_cause', 'สาเหตุ', 'text'], ['parts_used', 'อะไหล่ที่ใช้', 'text'], ['cost_thb', 'ค่าใช้จ่าย (บาท)', 'number'], ['downtime_min', 'Downtime (นาที)', 'number'], ['start_at', 'เริ่ม', 'datetime-local'], ['end_at', 'เสร็จ', 'datetime-local']];
function editForm(q) {
  const fields = [...EDIT_BASE, ...(isAdmin() ? EDIT_ADMIN : []), ...(isAdmin() && q.status === 'closed' ? EDIT_CLOSED : [])];
  const val = (k, t) => q[k] == null ? '' : t === 'datetime-local' ? localInput(q[k]) : q[k];
  const field = ([k, l, t]) => `<div class="field ${t === 'area' ? 'full' : ''}"><label for="ed-${k}">${l}</label>${
    t === 'machine' ? `<select id="ed-${k}" class="inp">${D.machines.map(m => `<option value="${esc(m.machine_no)}" ${m.machine_no === q.machine_no ? 'selected' : ''}>${esc(m.machine_no)} · ${esc(m.machine_name)}</option>`).join('')}</select>`
    : Array.isArray(t) ? `<select id="ed-${k}" class="inp">${opts(t, q[k])}</select>`
    : t === 'area' ? `<textarea id="ed-${k}" class="inp" rows="2">${esc(val(k, t))}</textarea>`
    : `<input id="ed-${k}" class="inp" type="${t}" ${t === 'number' ? 'min="0" step="any"' : ''} value="${esc(val(k, t))}">`}</div>`;
  modal(`<h2>แก้ไขใบงาน ${esc(q.id)}</h2>
    ${isAdmin() ? '' : '<p class="sub" style="margin-top:0">แก้ได้จนกว่า Foreman Day จะอนุมัติ</p>'}
    <form id="fEdit" class="form">${fields.map(field).join('')}
    <div class="full btns"><button class="btn" type="submit" id="edSave">บันทึก</button><button class="btn ghost" type="button" data-close>ยกเลิก</button></div></form>`);
  $('#fEdit').onsubmit = async e => {
    e.preventDefault();
    const patch = {}, changed = [];
    for (const [k, l, t] of fields) {
      let v = $('#ed-' + k).value.trim();
      v = v === '' ? null : t === 'number' ? Number(v) : t === 'datetime-local' ? new Date(v).toISOString() : v;
      const old = q[k] == null ? null : t === 'number' ? Number(q[k]) : t === 'datetime-local' ? new Date(q[k]).toISOString() : String(q[k]);
      if (v !== old) { patch[k] = v; changed.push(l); }
    }
    if ('symptom' in patch && !patch.symptom) return toast('กรอกอาการที่พบ');
    if (!changed.length) { closeModal(); return toast('ไม่มีการเปลี่ยนแปลง'); }
    $('#edSave').disabled = true;
    const { error } = await sb.from('requests').update(patch).eq('id', q.id);
    if (error) { $('#edSave').disabled = false; return fail(error); }
    await addLog(q.id, 'แก้ไขข้อมูล: ' + changed.join(', '));
    closeModal(); toast('บันทึกการแก้ไขแล้ว'); await loadAll(); openDetail(q.id, false);
  };
}
// ยกเลิกใบงาน: ใบงานและประวัติยังอยู่ (ต่างจากลบ) · Admin ทุกสถานะที่ยังเปิด · ผู้เปิดก่อน FD อนุมัติ
const canCancel = q => OPEN(q.status) && (isAdmin() || (q.reporter === S.me.email && ['pending_fd', 'returned'].includes(q.status)) || (canFD(q.machine_no) && ['pending_fd', 'returned', 'wait_admin', 'quotation', 'memo_rejected'].includes(q.status)));
function cancelForm(q) {
  modal(`<h2>ยกเลิกใบงาน ${esc(q.id)}</h2>
    <p style="margin-top:0">ใบงานจะเปลี่ยนเป็น <b>ยกเลิก</b> และหยุดอยู่ที่ขั้นนี้ ประวัติและไฟล์แนบยังเก็บไว้ครบ</p>${q.job_type === 'pmcal' ? '<p class="sub">แผนรอบนี้ยังอยู่ กดเปิดใบงานใหม่ได้ในหน้าแผน PM / CAL · ถ้าเปิดอัตโนมัติไว้และไม่มีใครเปิดใน 7 วัน ระบบจะเปิดให้</p>' : ''}
    <div class="field"><label for="cxNote">เหตุผลที่ยกเลิก *</label><input id="cxNote" class="inp" placeholder="เช่น เปิดซ้ำกับ MR-…, เครื่องกลับมาใช้งานได้เอง"></div>
    <div class="btns" style="margin-top:14px"><button class="btn bad" id="cxGo">ยกเลิกใบงาน</button><button class="btn ghost" data-close>ไม่ยกเลิก</button></div>`);
  $('#cxGo').onclick = async () => {
    const note = $('#cxNote').value.trim(); if (!note) return toast('กรอกเหตุผลที่ยกเลิก');
    $('#cxGo').disabled = true;
    const { error } = await sb.from('requests').update({ status: 'cancelled', return_note: note }).eq('id', q.id);
    if (error) { $('#cxGo').disabled = false; return fail(error); }
    await addLog(q.id, 'ยกเลิกใบงาน · ' + note);
    closeModal(); toast('ยกเลิก ' + q.id + ' แล้ว'); await loadAll(); openDetail(q.id, false);
  };
}
// สำรองข้อมูลทั้งหมดเป็น Excel ไฟล์เดียว (Admin)
async function backupAll() {
  const btn = $('#backupBtn'); if (btn) btn.disabled = true;
  try {
    const { data: logs, error } = await pageAll('request_logs');
    if (error) throw error; logs.sort(byAt('at'));
    const runs = D.hasChecklist ? await pageAll('checklist_runs') : { data: [] }; if (runs.error) throw runs.error;
    const flat = rows => rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v != null && typeof v === 'object' ? JSON.stringify(v) : v])));
    const wb = XLSX.utils.book_new();
    const txr = D.hasParts ? await pageAll('part_tx') : { data: [] }; if (txr.error) throw txr.error; const tx = txr.data.sort(byAt('at'));
    [['requests', D.requests], ['request_logs', logs || []], ['machines', D.machines], ['app_users', D.profiles], ['documents', D.docs], ['spare_parts', D.parts], ['part_tx', tx], ['vendors', D.vendors], ['cal_results', D.cal || []], ['fix_guides', D.guides || []], ['contracts', D.contracts], ['budgets', D.budgets], ['vendor_reviews', D.reviews], ['bookings', D.bookings], ['shift_notes', D.shifts], ['qr_reports', D.qrReps || []], ['duty_tasks', D.dutyT || []], ['duty_entries', D.duty || []], ['checklist_templates', D.ckTpl], ['checklist_runs', runs.data.reverse()], ['checklist_idle', D.ckIdle || []], ['crew', D.crew], ['crew_tasks', D.tasks || []], ['crew_skills', D.skills]]
      .forEach(([n, rows]) => XLSX.utils.book_append_sheet(wb, rows.length ? XLSX.utils.json_to_sheet(flat(rows)) : XLSX.utils.aoa_to_sheet([['(ไม่มีข้อมูล)']]), n));
    XLSX.writeFile(wb, 'CAPD-Backup-' + todayStr() + '.xlsx');
    toast(`สำรองแล้ว: ใบงาน ${D.requests.length} · ประวัติ ${(logs || []).length} · เครื่อง ${D.machines.length} · ผู้ใช้ ${D.profiles.length}`);
  } catch (e) { fail(e); } finally { if (btn) btn.disabled = false; }
}

function deleteForm(q) {
  modal(`<h2>ลบใบงาน ${esc(q.id)}</h2>
    <p>ใบงาน ประวัติการดำเนินการ และไฟล์แนบทั้งหมดจะถูกลบถาวร <b>กู้คืนไม่ได้</b></p>
    <p class="sub">ถ้าเป็นใบงานจริงที่ไม่ต้องทำต่อ ควร Export Excel เก็บไว้ก่อน</p>
    <div class="field"><label for="delConfirm">พิมพ์เลขที่ใบงาน <b>${esc(q.id)}</b> เพื่อยืนยัน</label><input id="delConfirm" class="inp" autocomplete="off"></div>
    <div class="btns" style="margin-top:12px"><button class="btn bad" id="delGo" disabled>ลบถาวร</button><button class="btn ghost" data-close>ยกเลิก</button></div>`);
  $('#delConfirm').oninput = e => { $('#delGo').disabled = e.target.value.trim() !== q.id; };
  $('#delGo').onclick = async () => {
    $('#delGo').disabled = true;
    const paths = [...(q.photos || []), ...(q.attachments || []).map(a => a.path)].filter(Boolean);
    const { data, error } = await sb.from('requests').delete().eq('id', q.id).select();
    if (error || !data?.length) { $('#delGo').disabled = false; return fail(error || { message: 'ลบไม่สำเร็จ (ไม่มีสิทธิ์ หรือใบงานถูกลบไปแล้ว)' }); }
    if (paths.length) { try { await sb.storage.from('request-photos').remove(paths); } catch (x) { /* ไฟล์ค้างไม่กระทบการใช้งาน */ } }
    closeModal(); toast('ลบ ' + q.id + ' แล้ว'); S.sel = null; S.view = 'list'; await loadAll(); render();
  };
}

/* ---------- modal ---------- */
function modal(html, cls = '') { closeModal(); const bg = document.createElement('div'); bg.className = 'modal-bg ' + cls; bg.id = 'modal'; bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`; bg.onclick = e => { if (e.target === bg || e.target.hasAttribute('data-close')) closeModal(); }; document.body.appendChild(bg); }
function closeModal() { $('#modal')?.remove(); }

/* ---------- bind ---------- */
function bind() {
  const sn = $('.subnav'), on = sn && sn.querySelector('.chip.on'); if (on) sn.scrollLeft = on.offsetLeft - sn.offsetLeft - 16; const fc = $('.fchips'), fo = fc && fc.querySelector('.chip.on'); if (fo) fc.scrollLeft = fo.offsetLeft - fc.offsetLeft - 16;   // เลื่อนแถบเมนูย่อยไปหาเมนูที่เลือก
  $$('[data-nav]').forEach(b => b.onclick = e => { e.preventDefault(); goNav(b); });
  $$('[data-open]').forEach(r => r.onclick = e => { e.preventDefault(); if (r.dataset.goact) S.goAct = true; openDetail(r.dataset.open); });
  $('#hmSentAll') && ($('#hmSentAll').onclick = () => { S.view = 'list'; S.listView = 'list'; S.filter = 'open'; S.q = S.me.email; render(); window.scrollTo(0, 0); });
  $('#hmPlanAll') && ($('#hmPlanAll').onclick = () => { S.view = 'cal'; S.calView = 'list'; S.calWho = S.me.email; render(); window.scrollTo(0, 0); });
  if (S.goAct && S.view === 'detail') { const a = $('.box.action'); if (a) { S.goAct = false; setTimeout(() => a.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60); } }
  $$('[data-filter]').forEach(b => b.onclick = () => { S.filter = b.dataset.filter; render(); });
  $$('[data-kind]').forEach(b => b.onclick = () => { S.docKind = b.dataset.kind; render(); });
  $$('[data-act]').forEach(b => b.onclick = () => act(b.dataset.act));
  bindSap();
  $$('[data-noti]').forEach(b => b.onclick = () => { const q = D.requests.find(x => x.id === S.sel); if (q) notiSend([q]); });
  $$('[data-sapc]').forEach(b => b.onclick = async () => {
    const q = D.requests.find(x => x.id === S.sel), k = b.dataset.sapc; if (!q) return;
    const row = k === 'all' ? null : sapRows(q)[k];
    if (!await copyText(row ? row[1] : sapText(q))) return toast('คัดลอกไม่ได้ · ลากคลุมข้อความแล้วกด Ctrl+C แทน');
    $$('.sapc .done').forEach(x => x.classList.remove('done')); b.classList.add('done'); toast(row ? `คัดลอก ${row[0]} แล้ว` : 'คัดลอกข้อมูลแล้ว นำไปวางได้เลย');
  });
  $$('[data-doc]').forEach(b => b.onclick = () => openDoc(b.dataset.doc));
  $$('[data-docdel]').forEach(b => b.onclick = () => delDoc(b.dataset.docdel, b));
  $$('[data-attdel]').forEach(b => b.onclick = e => { e.preventDefault(); removeAtt(b.dataset.attdel, b); });
  $$('[data-memo]').forEach(b => b.onclick = () => { const q = D.requests.find(x => x.id === S.sel); if (q) openMemo(q); });
  $('#qHold') && ($('#qHold').onclick = () => { const q = D.requests.find(x => x.id === S.sel); if (q) holdForm(q); });
  $$('details.more .mi').forEach(b => b.addEventListener('click', () => b.closest('details').open = false));
  bindTabs(); buildActbar(); playDash();
  document.body.classList.toggle('view-detail', ['detail', 'scan'].includes(S.view));
  $('#memoPrev') && ($('#memoPrev').onclick = () => { const q = D.requests.find(x => x.id === S.sel); if (q) previewMemo(q); });
  $$('input[name=mdM]').forEach(r => r.onchange = () => { $('#mdSp').hidden = document.querySelector('input[name=mdM]:checked').value !== 'special'; });
  $$('input[name=qC], [id^=qA]').forEach(el => { el.addEventListener('change', authHint); el.addEventListener('input', authHint); });
  if ($('#authHint')) authHint();
  $('#qEdit') && ($('#qEdit').onclick = () => { const q = D.requests.find(x => x.id === S.sel); if (q) editForm(q); });
  $('#ptAdd') && ($('#ptAdd').onclick = () => partForm(null));
  $('#prNew') && ($('#prNew').onclick = () => purchaseForm());
  $('#prLow') && ($('#prLow').onclick = () => purchaseForm(lowParts().slice(0, 5).map(x => ({ part_no: x.part_no, name: x.name, unit: x.unit, qty: Math.max(1, Number(x.max_qty ?? x.min_qty ?? 1) - Number(x.stock)) }))));
  $$('[data-pdetail]').forEach(b => b.onclick = e => { if (e.target.closest('[data-pissue],[data-pbuy]')) return; e.preventDefault(); e.stopPropagation(); partDetail(b.dataset.pdetail); });
  $('#ptIssue') && ($('#ptIssue').onclick = () => issueForm());
  $$('[data-pissue]').forEach(b => b.onclick = e => { e.stopPropagation(); issueForm(b.dataset.pissue); });
  $$('[data-missue]').forEach(b => b.onclick = () => issueForm(null, b.dataset.missue));
  $$('[data-muse]').forEach(b => b.onclick = () => machineUsage(b.dataset.muse));
  $$('[data-pbuy]').forEach(b => b.onclick = e => { e.stopPropagation(); buyPart(b.dataset.pbuy); });
  $$('[data-pfilter]').forEach(b => b.onclick = () => { S.pfilter = b.dataset.pfilter; render(); });
  $$('[data-fkind]').forEach(b => b.onclick = () => { S.fkind = b.dataset.fkind; S.fsel = null; render(); });
  $$('[data-fnode]').forEach(b => b.onclick = () => { S.fsel = S.fsel === b.dataset.fnode ? null : b.dataset.fnode; render(); });
  $$('[data-fdays]').forEach(b => b.onclick = () => { S.fdays = +b.dataset.fdays; render(); });
  $$('[data-mpview]').forEach(b => b.onclick = () => { const ps = mPhotos(S.scanNo); photoViewer(ps, Math.max(0, ps.findIndex(x => String(x.id) === b.dataset.mpview))); });
  $$('[data-jpview]').forEach(b => b.onclick = () => photoViewer(jobPhotos(S.scanNo), +b.dataset.jpview));
  $('#mpAdd') && ($('#mpAdd').onchange = e => addMachinePhotos(e.target.dataset.mp, e.target.files));
  $$('[data-vlink]').forEach(b => b.onclick = () => vendorLink(b.dataset.vlink));
  $$('[data-vedit]').forEach(a => a.onclick = e => { e.preventDefault(); vendorForm(a.dataset.vedit); });
  $('#vAdd') && ($('#vAdd').onclick = () => vendorForm(null));
  $$('[data-listview]').forEach(b => b.onclick = () => { S.listView = b.dataset.listview; if (S.view === 'flow') S.view = 'list'; try { localStorage.setItem('capd-list-view', S.listView); } catch (e) {} render(); });
  $$('[data-calview]').forEach(b => b.onclick = () => { S.calView = b.dataset.calview; S.calDay = null; try { localStorage.setItem('capd-cal-view', S.calView); } catch (e) {} render(); });
  $$('[data-calweek]').forEach(b => b.onclick = () => { S.calWeek = b.dataset.calweek || null; render(); });
  $$('[data-calmonth]').forEach(b => b.onclick = () => { S.calMonth = b.dataset.calmonth || null; S.calDay = null; render(); });
  $$('[data-calday]').forEach(b => b.onclick = () => { S.calDay = S.calDay === b.dataset.calday ? null : b.dataset.calday; render(); });
  $('#qCancel') && ($('#qCancel').onclick = () => { const q = D.requests.find(x => x.id === S.sel); if (q) cancelForm(q); });
  $('#backupBtn') && ($('#backupBtn').onclick = backupAll);
  $('#qDel') && ($('#qDel').onclick = () => { const q = D.requests.find(x => x.id === S.sel); if (q) deleteForm(q); });
  $$('[data-scan]').forEach(a => a.onclick = e => { e.preventDefault(); openScan(a.dataset.scan); });
  $$('[data-dash]').forEach(b => b.onclick = () => { S.dashType = b.dataset.dash; render(); });
  $('#dashPrint') && ($('#dashPrint').onclick = () => window.print());
  $$('[data-repopen]').forEach(b => b.onclick = () => repOpen(b.dataset.repopen)); $$('[data-repno]').forEach(b => b.onclick = () => repDismiss(b.dataset.repno));
  $$('[data-cfok]').forEach(b => b.onclick = async () => { b.disabled = true; if (!await sendConfirm(b.dataset.cfok, true)) b.disabled = false; });
  $$('[data-cfbad]').forEach(b => b.onclick = () => confirmBad(b.dataset.cfbad));
  bindPick('apType', 'fd_approve', v => v === 'special' ? 'อนุมัติ · Special' : 'อนุมัติ · ส่ง ' + v);
  bindPick('ntUnit', 'night_approve', v => 'อนุมัติซ่อมด่วน · ส่ง ' + v);
  $$('[data-newfor]').forEach(b => b.onclick = () => { if (S.rep) { S.rep = null; S.prefillSym = null; } S.prefill = b.dataset.newfor; S.view = 'new'; render(); window.scrollTo(0, 0); });
  bindOps();
  $$('[data-gdedit]').forEach(b => b.onclick = () => guideForm(b.dataset.gdedit));
  $$('[data-guidejob]').forEach(b => b.onclick = () => guideFromJob(b.dataset.guidejob));
  $('#gdAdd') && ($('#gdAdd').onclick = () => guideForm());
  $('#gdQ') && ($('#gdQ').oninput = e => { S.guideQ = e.target.value; clearTimeout(S.gqT); S.gqT = setTimeout(() => { render(); const i = $('#gdQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); });
  $$('[data-calnew]').forEach(b => b.onclick = () => calForm(b.dataset.calnew));
  $$('[data-calres]').forEach(b => b.onclick = () => calView(b.dataset.calres));
  $$('[data-calrep]').forEach(b => b.onclick = () => calReport(b.dataset.calrep));
  if ($('#main #crRows')) calWire();
  $$('[data-qr]').forEach(b => b.onclick = () => printQR([M(b.dataset.qr)]));
  $$('[data-tag]').forEach(b => b.onclick = () => { const [no, kind] = b.dataset.tag.split('|'); const m = M(no); printTags(kind ? [{ m, kind }] : tagsFor(m)); });
  $$('[data-tagjob]').forEach(b => b.onclick = () => { const q = D.requests.find(x => x.id === S.sel); if (q) printTags([{ m: M(q.machine_no), kind: q.pmcal_kind || 'PM', q: q.status === 'closed' ? q : null }]); });
  $('#qrAll') && ($('#qrAll').onclick = () => printQR(D.machines.filter(m => m.status !== 'Inactive')));
  $$('[data-medit]').forEach(b => b.onclick = () => machineForm(b.dataset.medit));
  $$('[data-mdel]').forEach(b => b.onclick = () => machineDeleteForm(b.dataset.mdel));
  $$('[data-done]').forEach(b => b.onclick = async () => {
    const [no, kind] = b.dataset.done.split('|');
    const { error } = await sb.from('machines').update({ [kind === 'PM' ? 'pm_last_date' : 'cal_last_date']: todayStr() }).eq('machine_no', no);
    if (error) return fail(error); toast(`บันทึก ${kind} ${no} แล้ว`); reload();
  });
  const admins = list => list.filter(x => x.active !== false && (x.role === 'admin' || x.is_admin)).length;
  $$('[data-psave]').forEach(b => b.onclick = async () => {
    const i = b.dataset.psave, p = D.profiles[i];
    const row = { full_name: $('#pn' + i).value.trim() || null, role: $('#pr' + i).value, fd_type: $('#pf' + i).value || null, is_admin: $('#pa' + i).checked, memo_approver: $('#pm' + i).checked, active: $('#pact' + i).checked };
    if ($('#pml' + i)) row.memo_level = +$('#pml' + i).value || null;
    if ($('#pne' + i)) row.notify_email = $('#pne' + i).checked;
    if ($('#psn' + i)) { row.short_name = $('#psn' + i).value.trim() || null; const dup = shortClash(row.short_name, p.email); if (dup) return toast(`ชื่อย่อ ${dup[0]} ใช้กับ ${nm(dup[1].email)} แล้ว`); }
    if (row.role !== 'foreman_day') row.fd_type = null;
    if (admins(D.profiles.map(x => x.email === p.email ? { ...x, ...row } : x)) < 1) return toast('ต้องมีผู้ดูแลระบบอย่างน้อย 1 คน');
    if (p.email === S.me.email && !row.is_admin) return toast('นำสิทธิ์ผู้ดูแลระบบของตัวเองออกไม่ได้ ให้ผู้ดูแลระบบคนอื่นทำ');
    const { error } = await sb.from('app_users').update(row).eq('email', p.email);
    if (error) return fail(error); toast('บันทึกแล้ว'); reload();
  });
  $$('[data-pdel]').forEach(b => b.onclick = async () => {
    const em = b.dataset.pdel;
    if (em === S.me.email) return toast('ลบบัญชีของตัวเองไม่ได้');
    if (admins(D.profiles.filter(x => x.email !== em)) < 1) return toast('ต้องมีผู้ดูแลระบบอย่างน้อย 1 คน');
    if (D.requests.some(q => [q.reporter, q.assignee, q.approved_by, q.closed_by].includes(em))) return toast('ผู้ใช้นี้มีประวัติในใบงาน ให้เอาติ๊ก “ใช้งาน” ออกแทนการลบ');
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'ยืนยันลบ?'; return; }
    const { error } = await sb.from('app_users').delete().eq('email', em);
    if (error) return fail(error); toast('ลบ ' + em + ' แล้ว'); reload();
  });
  const fp = $('#fPreset');
  if (fp) fp.onsubmit = async e => {
    e.preventDefault(); const em = $('#psEmail').value.trim().toLowerCase();
    if (!domainOk(em)) return toast('ใช้ได้เฉพาะอีเมล @' + C.ALLOWED_DOMAIN);
    if (D.profiles.some(x => x.email === em)) return toast(em + ' มีอยู่แล้ว แก้ไขในตารางด้านบน');
    const r = $('#psRole').value;
    const sh = $('#psShort') ? $('#psShort').value.trim() || null : undefined;
    const dup = sh && shortClash(sh, em); if (dup) return toast(`ชื่อย่อ ${dup[0]} ใช้กับ ${nm(dup[1].email)} แล้ว`);
    const { error } = await sb.from('app_users').insert({ email: em, full_name: $('#psName').value.trim() || null, ...(sh !== undefined ? { short_name: sh } : {}), role: r, fd_type: r === 'foreman_day' ? ($('#psFd').value || null) : null, is_admin: $('#psAdmin').checked, memo_approver: $('#psMemo').checked });
    if (error) return fail(error); toast('เพิ่มผู้ใช้แล้ว'); reload();
  };
  $$('[data-rolesel]').forEach(sel => sel.onchange = () => { const k = sel.dataset.rolesel, f = $(k === 'ps' ? '#psFd' : '#pf' + k); f.disabled = sel.value !== 'foreman_day'; if (f.disabled) f.value = ''; });
  $('#uImport') && ($('#uImport').onchange = e => { const f = e.target.files[0]; if (f) importUsers(f); e.target.value = ''; });
  $('#logout') && ($('#logout').onclick = async () => { await logout(); S.view = 'home'; renderLogin(); });
  $('#themeBtn') && ($('#themeBtn').onclick = cycleTheme);
  const tbs = $('#tbSearch'); if (tbs) machSearch(tbs, $('#tbMf'), () => D.machines, openScan);
  $$('.side .side-more').forEach(d => d.ontoggle = () => { S.moreMenu = d.open; });
  $('#moreBtn') && ($('#moreBtn').onclick = moreSheet);
  $$('[data-scanqr]').forEach(b => b.onclick = openScanner);
  $('#refresh').onclick = () => { reload(); toast('รีเฟรชข้อมูลแล้ว'); };
  const live = (id, key) => { const el = $('#' + id); if (el) el.oninput = () => { S[key] = el.value; const pos = el.selectionStart; render(); const n = $('#' + id); n.focus(); n.setSelectionRange(pos, pos); }; };
  live('q', 'q'); live('dq', 'docQ'); live('mq', 'mq'); live('pq', 'pq'); live('vq', 'vq'); live('calq', 'calQ');
  $$('[data-calst]').forEach(b => b.onclick = () => { S.calSt = b.dataset.calst; render(); });
  $('#calKind') && ($('#calKind').onchange = e => { S.calKind = e.target.value; render(); });
  $('#calWho') && ($('#calWho').onchange = e => { S.calWho = e.target.value; render(); });
  $('#calClr') && ($('#calClr').onclick = () => { S.calQ = S.calKind = S.calWho = ''; S.calSt = 'all'; render(); });
  $$('#expReq').forEach(b => b.onclick = exportRequests);
  $$('[data-planx]').forEach(b => b.onclick = () => exportPlan(Number(b.dataset.planx)));
  bindMap();
  $$('[data-ck]').forEach(b => b.onclick = e => { e.preventDefault(); ckForm(b.dataset.ck); });
  $$('[data-idle]').forEach(b => b.onclick = () => idleAsk(b.dataset.idle, b.dataset.idd || todayIso()));
  $$('[data-iday]').forEach(b => b.onclick = () => idleDay(b.dataset.iday));
  $$('[data-ckt]').forEach(b => b.onclick = () => { S.ckT = b.dataset.ckt; render(); });
  $$('[data-ckjob]').forEach(b => b.onclick = () => ckToJob(D.ckRuns.find(r => String(r.id) === b.dataset.ckjob)));
  $('#ckSo') && ($('#ckSo').onchange = e => { S.ckS = e.target.value; render(); });
  if ($('#ckMx')) $('#ckMx').scrollLeft = 1e4;   // เห็นวันล่าสุดก่อน
  $$('[data-ckview]').forEach(b => b.onclick = e => { e.preventDefault(); ckView(b.dataset.ckview); });
  $$('[data-cktpl]').forEach(b => b.onclick = () => ckTplEdit(b.dataset.cktpl));
  $$('[data-ckx]').forEach(b => b.onclick = () => ckExport(Number(b.dataset.ckx)));
  $('#ckNg') && ($('#ckNg').onchange = e => { S.ckNg = e.target.checked; render(); });
  const ckF = () => { const k = (S.ckq || '').trim().toLowerCase(); $$('#main [data-q]').forEach(el => el.hidden = !seek(el.dataset.q, k)); };
  const uF = () => { const k = (S.uq || '').trim().toLowerCase(), rs = [...$$('#main [data-uq]')]; rs.forEach(el => el.hidden = !seek(el.dataset.uq, k)); $('#uqN').textContent = k ? `พบ ${rs.filter(el => !el.hidden).length} คน` : ''; };
  if ($('#uq')) { $('#uq').oninput = e => { e.stopPropagation(); S.uq = e.target.value; uF(); }; uF(); $('#uAdd').onclick = () => { $('#fPreset').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#psEmail').focus({ preventScroll: true }); }; }
  $('#ckq') && ($('#ckq').oninput = e => { S.ckq = e.target.value; ckF(); }); ckF();
  $('#pfForm') && ($('#pfForm').onclick = exportForm);
  $('#mTplX') && ($('#mTplX').onclick = machineTplExport);
  $$('[data-ckfx]').forEach(b => b.onclick = () => ckTplExport(b.dataset.ckfx));
  $('#pmAutoT') && ($('#pmAutoT').onclick = pmAutoToggle);
  $$('[data-pmopen]').forEach(b => b.onclick = () => { const [no, kind] = b.dataset.pmopen.split('|'); b.disabled = true; openPmJob(no, kind); });
  $('#mAdd') && ($('#mAdd').onclick = () => machineForm(null));
  $('#mImport') && ($('#mImport').onchange = e => { const f = e.target.files[0]; if (f) importExcel(f); e.target.value = ''; });
  $('#dAdd') && ($('#dAdd').onclick = () => docForm());
  $$('[data-docadd]').forEach(b => b.onclick = () => { const [machine, kind] = b.dataset.docadd.split('|'); docForm({ machine, kind }); });
  $$('[data-docrev]').forEach(b => b.onclick = () => { const d = D.docs.find(x => String(x.id) === b.dataset.docrev); if (d) docForm({ rev: d }); });
  $$('[data-docedit]').forEach(b => b.onclick = () => { const d = D.docs.find(x => String(x.id) === b.dataset.docedit); if (d) docForm({ doc: d }); });
  $$('[data-tabgo]').forEach(b => b.onclick = () => { const t = document.querySelector(`[data-tabbtn="${b.dataset.tabgo}"]`); if (t) { t.click(); t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
  $$('[data-goto]').forEach(b => b.onclick = () => document.getElementById(b.dataset.goto)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  if ($('#prRows') && !$('#modal')) itemBind();
  $$('input[name=rtMode]').forEach(r => r.onchange = () => { const self = document.querySelector('input[name=rtMode]:checked').value === 'self'; $('#rtSelf').hidden = !self; $('#rtResubmit').hidden = self; });

  const ms = $('#nMachine');
  if (ms) {
    ms.onchange = () => { const m = M(ms.value); const mp0 = mPhotos(ms.value)[0]; $('#mInfo').innerHTML = ms.value ? `${mp0 ? `<div class="minfo-ph">${imgTag(mp0.path, 'รูปเครื่อง ' + ms.value)}</div>` : ''}<div class="mcard"><div><span>Model</span>${esc(m.model || '-')}</div><div><span>Serial</span>${esc(m.serial_number || '-')}</div><div><span>Location</span>${esc(m.location || '-')}</div><div><span>Priority</span>${esc(m.priority)}</div><div><span>Member ผู้รับผิดชอบ</span>${esc(nm(m.responsibility))}</div><div><span>Vendor</span>${esc(m.supplier || '-')}</div>${m.parent_machine ? `<div><span>เป็นอุปกรณ์ของ</span>${esc(m.parent_machine)} ${esc(M(m.parent_machine).machine_name || '')}</div>` : ''}</div>` : ''; };
    const mOn = ms.onchange; ms.onchange = () => { mOn(); nGuides(); };
    if (S.prefill) { ms.onchange(); S.prefill = null; }
    if (S.rep?.machine_down) { $('#nDown').checked = true; $('#nDownBox').hidden = false; $('#nDownAt').value = localInput(S.rep.created_at); }
    if (S.prefillFirst) { $('#nFirst').value = S.prefillFirst; S.prefillFirst = null; }
    const mq = $('#nMachineQ');
    if (mq) machSearch(mq, $('#nMf'), () => D.machines.filter(m => m.status !== 'Inactive'), no => { ms.value = no; ms.onchange(); mq.value = ''; }, no => { if (ms.value !== no) { ms.value = no; ms.onchange(); } });
    $('#nDown') && ($('#nDown').onchange = () => { $('#nDownBox').hidden = !$('#nDown').checked; const st = $('#sfStart'); if ($('#nDown').checked && st) st.value = $('#nDownAt').value; });
    $('#nDownAt') && ($('#nDownAt').onchange = () => { const st = $('#sfStart'); if (st) st.value = $('#nDownAt').value; });
    $$('input[name=nMode]').forEach(r => r.onchange = () => { const self = document.querySelector('input[name=nMode]:checked').value === 'self'; $('#selfBox').hidden = !self; $('#bSubmit').textContent = self ? 'บันทึกและปิดงาน' : 'ส่งให้ Foreman Day อนุมัติ'; });
    $('#bSubmit').textContent = 'ส่งให้ Foreman Day อนุมัติ';
    if (S.prefillFix) { const r = $('#nModeSelf'); if (r) { r.checked = true; r.onchange(); $('#sfFix').value = S.prefillFix; } S.prefillFix = null; }
    $$('input[name=nUrg]').forEach(r => r.onchange = () => { const u = pickedUrg('nUrg'); $('#nUrgDue').innerHTML = `กำหนดเสร็จ <b>${fdt(Date.now() + SLA_DAYS[u] * 864e5)}</b> · นับจากเวลาส่ง ไม่นับช่วงพักงาน`; });
    $('#fNew').onsubmit = async e => {
      e.preventDefault();
      const sym = $('#nSym').value.trim(); if (!ms.value || !sym) return toast('เลือกเครื่องและกรอกอาการที่พบ');
      if (!pickedUrg('nUrg')) return toast('เลือกความเร่งด่วน');
      const self = document.querySelector('input[name=nMode]:checked').value === 'self';
      let closed = null; if (self) { closed = readClose('sf'); if (!closed) return; }
      $('#bSubmit').disabled = true;
      const rep = S.rep && S.rep.machine_no === ms.value ? S.rep : null;
      try {
        if (rep) { const { data: now } = await sb.from('qr_reports').select('*').eq('id', rep.id); if (now?.[0] && now[0].status !== 'new') { toast('มีคนจัดการเรื่องนี้แล้ว'); S.rep = null; S.prefillSym = null; S.view = 'home'; return reload(); } }
        const folder = crypto.randomUUID();
        const attachments = [...(rep ? rep.photos.map((p, i) => ({ kind: 'photo', name: `qr-${i + 1}.jpg`, path: p, by: S.me.email, at: rep.created_at })) : []), ...await uploadFiles(folder, 'photo', filesOf('nPhoto')), ...(self ? await uploadFiles(folder, 'close', filesOf('sfFiles')) : [])];
        const down = $('#nDown').checked, downAt = down && $('#nDownAt').value ? new Date($('#nDownAt').value).toISOString() : null;
        const row = { machine_no: ms.value, reporter: S.me.email, symptom: sym, machine_down: down, down_since: downAt, first_fix: $('#nFirst').value.trim() || null, urgency: document.querySelector('input[name=nUrg]:checked').value, attachments };
        Object.assign(row, self ? { ...closed, job_type: 'self_fix' } : { status: 'pending_fd' });
        const { data, error } = await sb.from('requests').insert(row).select().single();
        if (error) throw error;
        await addLog(data.id, self ? 'เปิดใบงานและแก้ไขเอง · ปิดงาน · ' + closed.fix_detail : 'เปิดใบงานแจ้งซ่อม ส่ง Foreman Day อนุมัติ');
        toast(data.id + (self ? ' บันทึกและปิดงานแล้ว' : ' ส่งแล้ว รอ Foreman Day อนุมัติ'));
        if (rep) { const h = await sb.rpc('qr_report_handle', { p_id: rep.id, p_request: data.id, p_note: null }); if (h.error) toast('เปิดใบงานแล้ว แต่ปิดเรื่องจาก QR ไม่สำเร็จ: ' + h.error.message); }
        S.rep = null; S.prefillSym = null; await loadAll(); openDetail(data.id);
      } catch (err) { $('#bSubmit').disabled = false; fail(err); }
    };
  }
}

/* =================== BOOT =================== */
let channel = null;
// โหลดข้อมูลใหม่อัตโนมัติทุก 1 นาที และเมื่อกลับมาที่แท็บ · ไม่ทำตอนกำลังกรอกฟอร์มหรือเปิดหน้าต่างค้างไว้
let lastSync = Date.now(), dirty = false;
document.addEventListener('input', e => { if (e.target.closest('#main, #modal')) dirty = true; });
async function autoSync(force = false) {
  if (!S.me || document.hidden || $('#modal') || dirty || ['new'].includes(S.view)) return;
  if (!force && Date.now() - lastSync < 55e3) return;
  if (document.activeElement?.matches('input,textarea,select')) return;
  lastSync = Date.now();
  const y = window.scrollY;
  try { await loadAll(true); } catch (e) { return; }
  if ($('#modal') || dirty) return;
  if (S.view === 'detail') await openDetail(S.sel, false); else render();
  window.scrollTo(0, y);
}
setInterval(() => autoSync(), 60e3);
document.addEventListener('click', e => $$('details.more[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; }));
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastSync > 15e3) autoSync(true); });
function subscribe() {
  if (!channel) channel = sb.channel('requests').on('postgres_changes', { event: '*', schema: 'public', table: 'requests' }, () => {
    loadAll(true).then(() => { if (!$('#modal') && !document.activeElement?.matches('input,textarea,select') && S.view !== 'detail') render(); });
  }).subscribe();
}
async function boot() {
  if (C.SUPABASE_URL.includes('YOUR-PROJECT')) { $('#app').innerHTML = '<div class="login"><div class="login-card"><h1>ยังไม่ได้ตั้งค่า Supabase</h1><p>แก้ไขไฟล์ js/config.js ตามคู่มือใน README.md</p></div></div>'; return; }
  const err = urlAuthError();
  sb.auth.onAuthStateChange((ev, session) => {
    if (ev === 'SIGNED_IN' && session) setTimeout(() => enter(session), 0);
    else if (ev === 'SIGNED_OUT' && S.me) { S.me = null; renderLogin('ออกจากระบบแล้ว'); }
  });
  const { data } = await sb.auth.getSession();
  if (data?.session && !err) await enter(data.session);
  else if (TRIAL_USER) await enter({ user: { email: TRIAL_USER } });
  else if (QC_KEY && !err) await qcPage();
  else if (!S.me) renderLogin(err);
}
boot();
})();
