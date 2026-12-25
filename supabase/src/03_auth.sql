-- ===== 03 auth: ผู้ใช้ (app_users) · ตรวจสิทธิ์ทุกขั้นของใบงาน · RLS =====
-- ---------- 1. ผู้ใช้ ----------
create table if not exists public.app_users (
  email          text primary key check (email = lower(email) and email like '%@' || public.allowed_domain()),
  full_name      text,
  role           text not null check (role in ('member','foreman_shift','foreman_day','manager','admin','operator')),
  fd_type        text check (fd_type is null or fd_type in ('เครื่องจักร','เครื่องทดสอบ')),  -- Foreman Day ดูแลประเภทเครื่อง (ว่าง = สำรองทุกประเภท)
  is_admin       boolean not null default false,   -- สิทธิ์ผู้ดูแลระบบ (เพิ่มจากบทบาทหลักได้ เช่น Member + Admin)
  memo_approver  boolean not null default false,   -- เลือกเป็นผู้อนุมัติ MEMO (App 1–3) ได้
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);

-- ชื่อย่อในไฟล์ Excel เดิม (เช่น MM, OH, Nutt) ใช้จับคู่ตอนนำเข้า · หน้าเว็บแสดง full_name
alter table public.app_users add column if not exists short_name text;
create unique index if not exists app_users_short_name_uniq on public.app_users (upper(btrim(short_name))) where short_name is not null and btrim(short_name) <> '';

-- รายชื่อผู้ใช้ไม่เก็บใน GitHub (repo เป็น Public)
-- ติดตั้งใหม่: รันไฟล์ users_seed.local.sql ที่ Admin เก็บไว้ หรือเพิ่ม Admin คนแรกด้วยคำสั่งนี้ แล้วนำเข้าผู้ใช้จาก Excel ในหน้าเว็บ
--   insert into public.app_users(email, full_name, role, is_admin) values ('ชื่อ@scg.com', 'ชื่อ นามสกุล', 'member', true);

-- helpers (security definer: อ่าน app_users ได้แม้ RLS ปิดกั้น)
-- ระดับอำนาจอนุมัติ MEMO: 1 ผจผ. (5,000) · 2 ผจส. (300,000) · 3 ผจฝ. (1 ล้าน) · 4 กจก. / รองกจก. · ว่าง = ยังไม่ระบุ (ไม่ตรวจวงเงิน)
alter table public.app_users add column if not exists memo_level smallint check (memo_level between 1 and 4);

create or replace function public.cur_user() returns public.app_users
language sql stable security definer set search_path = public as $$
  select * from public.app_users where email = public.my_email() and active
$$;
-- ผู้ใช้เครื่อง (operator) ทำได้แค่ตรวจเครื่องก่อนใช้งาน: ไม่นับเป็นผู้ใช้ระบบซ่อมบำรุง (cur_member)
alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users add constraint app_users_role_check check (role in ('member','foreman_shift','foreman_day','manager','admin','operator'));
create or replace function public.cur_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users where email = public.my_email() and active and role <> 'operator')
$$;
-- ทุกคนที่เข้าระบบได้ รวมผู้ใช้เครื่อง
create or replace function public.cur_any() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users where email = public.my_email() and active)
$$;
create or replace function public.cur_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.app_users where email = public.my_email() and active
$$;
-- ผู้ดูแลระบบ (ติ๊ก is_admin): สิทธิ์ทุกอย่าง
create or replace function public.cur_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.app_users where email = public.my_email() and active), false)
$$;
-- บทบาท Admin: รับงานจาก Foreman ไปแจ้งซ่อมใน SAP / K2 และออก PO (ผู้ดูแลระบบทำแทนได้)
create or replace function public.cur_sap() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' or is_admin from public.app_users where email = public.my_email() and active), false)
$$;
-- ย้ายจากรุ่นเดิม (บทบาท Admin เคยได้สิทธิ์ทุกอย่าง): ถ้ายังไม่มีใครเป็นผู้ดูแลระบบ ให้ Admin เดิมเป็นไว้ก่อน กันล็อกตัวเองออก
update public.app_users set is_admin = true
 where role = 'admin' and active and not exists (select 1 from public.app_users where is_admin and active);
-- ประเภทที่ Foreman Day ดูแล: เครื่องทดสอบ → เครื่องทดสอบ, อื่นๆ (เครื่องจักร / Mold / อื่นๆ) → เครื่องจักร
create or replace function public.fd_type_of(p_machine text) returns text
language sql stable security definer set search_path = public as $$
  select case when m.machine_type = 'เครื่องทดสอบ' then 'เครื่องทดสอบ' else 'เครื่องจักร' end
  from public.machines m where m.machine_no = p_machine
$$;
-- Foreman Day ทุกคนที่ดูแลเครื่องนี้ (ถ้าไม่มี ใช้ FD สำรองที่ไม่ระบุประเภท)
create or replace function public.fds_for(p_machine text) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select array_agg(email order by email) from public.app_users where role = 'foreman_day' and active and fd_type = public.fd_type_of(p_machine)),
    (select array_agg(email order by email) from public.app_users where role = 'foreman_day' and active and fd_type is null),
    '{}')
$$;
create or replace function public.fd_for(p_machine text) returns text
language sql stable security definer set search_path = public as $$ select (public.fds_for(p_machine))[1] $$;
create or replace function public.can_fd(p_machine text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.cur_admin() or exists (
    select 1 from public.app_users u where u.email = public.my_email() and u.active and u.role = 'foreman_day'
      and (u.fd_type is null or u.fd_type = public.fd_type_of(p_machine)))
$$;

-- ---------- 3. ตรวจสิทธิ์ทุกขั้นของใบงาน ----------
-- ใบเสนอราคาเทียบราคา + ข้อมูลฟอร์ม MEMO (SC-F-0030) ในใบงาน
alter table public.requests
  add column if not exists quotes        jsonb not null default '[]',   -- [{vendor,no,amount,lead,valid,file,chosen}]
  add column if not exists select_reason text,                          -- เหตุผลที่เลือก Vendor
  add column if not exists quote_reason  text,                          -- เหตุผลที่มีใบเสนอราคาน้อยกว่า 3 ใบ
  add column if not exists memo_doc      jsonb;                         -- ข้อมูลในแบบฟอร์ม MEMO
-- v3.5: เวลาเครื่องหยุด + พักงาน (รออะไหล่ / รอ Vendor)
alter table public.requests
  add column if not exists machine_down  boolean not null default false, -- เครื่องหยุดใช้งานหรือไม่ ตอนแจ้ง
  add column if not exists down_since    timestamptz,                    -- เครื่องหยุดตั้งแต่ (ใช้คำนวณ Downtime)
  add column if not exists hold_reason   text,                           -- พักงาน: เหตุผล (ว่าง = ไม่ได้พัก)
  add column if not exists hold_note     text,
  add column if not exists hold_since    timestamptz,                    -- ระบบใส่เวลาให้เอง
  add column if not exists held_min      int not null default 0;         -- v3.9: นาทีที่พักงานสะสม (ไม่นับในกำหนดเสร็จ)
-- v3.9: ความเร่งด่วนใหม่ High / Medium / Low = ต้องเสร็จใน 1 / 3 / 7 วัน
--   ใบงานเดิม Critical → High · High → Medium · Normal → Low (ทำครั้งเดียว รันซ้ำได้)
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'requests_urgency_check' and conrelid = 'public.requests'::regclass
             and pg_get_constraintdef(oid) like '%Critical%') then
    alter table public.requests drop constraint requests_urgency_check;
    alter table public.requests disable trigger user;
    update public.requests set urgency = case urgency when 'Critical' then 'High' when 'High' then 'Medium' else 'Low' end;
    alter table public.requests enable trigger user;
    alter table public.requests add constraint requests_urgency_check check (urgency in ('High','Medium','Low'));
  end if;
end $$;
alter table public.requests alter column urgency set default 'Medium';
alter table public.requests add column if not exists items jsonb;   -- v3.6: รายการในคำขอซื้อ

create or replace function public.only_changed(o public.requests, n public.requests, cols text[]) returns boolean
language sql immutable as $$
  select (to_jsonb(n) - (cols || array['updated_at'])) = (to_jsonb(o) - (cols || array['updated_at']))
$$;
create or replace function public.only_report_fields_changed(o public.requests, n public.requests) returns boolean
language sql immutable as $$
  select public.only_changed(o, n, array['machine_no','symptom','first_fix','urgency','attachments','technician','machine_down','down_since'])
$$;

-- นอกเวลา Admin (ใช้กับการอนุมัติซ่อมด่วนของ Foreman Shift): 17:00–08:00 และเสาร์–อาทิตย์ ตามเวลาไทย
create or replace function public.night_now() returns boolean
language sql stable set search_path = public as $$
  select extract(hour from (now() at time zone 'Asia/Bangkok')) >= 17
      or extract(hour from (now() at time zone 'Asia/Bangkok')) < 8
      or extract(isodow from (now() at time zone 'Asia/Bangkok')) in (6, 7)
$$;
grant execute on function public.night_now() to authenticated;

create or replace function public.guard_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me  text := public.my_email();
  r   text := coalesce(public.cur_role(), '');
  adm boolean := public.cur_admin();
  sap boolean := public.cur_sap();
  sys boolean := coalesce(current_setting('capd.system', true), '') = '1';
  ok  boolean := false;
  step_app text;
  fdok boolean;
  need int;
  lv int[];
begin
  if tg_op = 'INSERT' then
    if sys then return new; end if;                                   -- ใบงาน PM/CAL ที่ระบบเปิดเอง
    if not (public.cur_member() or r = 'operator') then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
    if r = 'manager' and not adm then raise exception 'Manager ไม่ได้เปิดใบงาน'; end if;
    -- ผู้ใช้เครื่องแจ้งซ่อมได้ ใบงานไปรอ Foreman อนุมัติเสมอ
    if r = 'operator' and (new.status = 'closed' or new.job_type = 'purchase') then raise exception 'ผู้ใช้เครื่องแจ้งซ่อมได้ ใบงานจะส่งให้ Foreman Day อนุมัติ'; end if;
    new.reporter := me; new.held_min := 0;
    if new.status = 'closed' then
      if new.job_type is distinct from 'self_fix' then raise exception 'ปิดงานทันทีได้เฉพาะงานแก้ไขเอง'; end if;
      new.closed_by := me; new.end_at := coalesce(new.end_at, now());
    else
      new.status := 'pending_fd';
      new.job_type := case when new.job_type = 'purchase' then 'purchase' else null end;   -- คำขอซื้อ (v3.6)
      if new.job_type = 'purchase' and jsonb_array_length(coalesce(new.items, '[]')) = 0 then raise exception 'คำขอซื้อต้องมีรายการอย่างน้อย 1 รายการ'; end if;
    end if;
    if new.technician is null then
      select responsibility into new.technician from public.machines where machine_no = new.machine_no;
    end if;
    return new;
  end if;

  -- UPDATE
  -- เปลี่ยน Machine number (rename_machine): ใบงานย้ายตามโดยไม่นับเป็นการแก้ใบงาน
  if coalesce(current_setting('capd.rename', true), '') = '1' and public.only_changed(old, new, array['machine_no']) then return new; end if;
  if new.id is distinct from old.id or new.reporter is distinct from old.reporter or new.created_at is distinct from old.created_at then
    raise exception 'แก้เลขที่ ผู้เปิด หรือวันที่เปิดใบงานไม่ได้';
  end if;
  new.updated_at := now();
  if not (new.status = 'closed' and old.status in ('quotation','memo_rejected')) then new.in_house := old.in_house; end if;
  -- พักงาน / กลับมาทำต่อ: เวลาเริ่มพักใส่โดยระบบ · เปลี่ยนขั้นแล้วการพักหายเอง
  -- เวลาที่พักงานสะสม (นาที) ไม่นับในกำหนดเสร็จ · คำนวณโดยระบบเท่านั้น
  new.held_min := coalesce(old.held_min, 0) + case when old.hold_since is not null and (new.hold_reason is null or new.status <> old.status)
                  then ceil(extract(epoch from now() - old.hold_since) / 60)::int else 0 end;
  if new.hold_reason is distinct from old.hold_reason then new.hold_since := case when new.hold_reason is null then null else now() end; end if;
  if new.status <> old.status then new.hold_reason := null; new.hold_note := null; new.hold_since := null; end if;
  if sys or adm and new.status = old.status and new.memo_step = old.memo_step then return new; end if;
  if not public.cur_member() then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  step_app := old.memo_approvers[old.memo_step + 1];
  if new.status = old.status and public.only_changed(old, new, array['hold_reason','hold_note','hold_since','held_min']) then
    if old.status in ('wait_admin','ext_repair','quotation','memo_rejected','po_vendor')
       and (me = any(public.next_actors(old)) or public.can_fd(old.machine_no)) then return new; end if;
    raise exception 'ไม่มีสิทธิ์พักงานใบงานนี้';
  end if;
  -- ส่ง MEMO แล้ว ใบเสนอราคาและ MEMO ถูกล็อก (แก้ได้อีกเมื่อถูกส่งกลับ หรือโดย Admin)
  if old.status in ('memo_approval','po_vendor','closed') and (
       new.quotes is distinct from old.quotes or new.memo_doc is distinct from old.memo_doc
    or new.vendor is distinct from old.vendor or new.quotation_amount is distinct from old.quotation_amount
    or new.memo_no is distinct from old.memo_no or new.memo_approvers is distinct from old.memo_approvers
    or new.select_reason is distinct from old.select_reason) then
    raise exception 'ใบเสนอราคาและ MEMO ถูกล็อกหลังส่งอนุมัติแล้ว';
  end if;

  -- Admin (บทบาท): ใส่เลขที่ SAP / K2 ภายหลัง และออก PO
  if new.status = old.status and sap and (
       (old.status in ('wait_admin','ext_repair') and public.only_changed(old, new, array['external_ref']))
    or (old.status = 'po_vendor' and coalesce(old.po_no, '') = '' and public.only_changed(old, new, array['po_no','attachments']))) then
    return new;
  end if;
  fdok := coalesce(public.can_fd(old.machine_no), false);
  if new.status = old.status then
    -- อัปเดตข้อมูลโดยไม่เปลี่ยนขั้น
    ok := case old.status
      -- ผู้เปิดใบงานแก้ข้อมูลแจ้งซ่อมได้ จนกว่า FD จะอนุมัติ (ช่องอื่นต้องไม่เปลี่ยน)
      when 'pending_fd'    then me = old.reporter and public.only_report_fields_changed(old, new)
      when 'returned'      then me = old.reporter and public.only_report_fields_changed(old, new)
      when 'memo_approval' then me = step_app and new.memo_step = old.memo_step + 1 and new.memo_step < coalesce(array_length(old.memo_approvers, 1), 0)
      -- Foreman Day เปลี่ยนหน่วยซ่อม RMT <-> FM ก่อน Admin แจ้ง SAP / K2
      when 'wait_admin'    then fdok and new.repair_unit in ('RMT','FM') and public.only_changed(old, new, array['repair_unit'])
      when 'quotation'     then me = old.assignee or r = 'foreman_day'
      when 'memo_rejected' then me = old.assignee or r = 'foreman_day'
      when 'po_vendor'     then (me = old.assignee or public.can_fd(old.machine_no)) and new.po_no is not distinct from old.po_no
      else false end;
    if not ok then raise exception 'ไม่มีสิทธิ์แก้ไขใบงานนี้ในขั้นตอนนี้'; end if;
    return new;
  end if;

  -- งาน CAL ต้องแนบใบ Certificate ก่อนปิดงาน (ทุกคน รวม Admin)
  if old.status = 'po_vendor' and new.status = 'closed' and old.job_type = 'pmcal' and old.pmcal_kind = 'CAL'
     and not exists (select 1 from jsonb_array_elements(coalesce(new.attachments, '[]'::jsonb)) x where x->>'kind' = 'cert') then
    raise exception 'งาน CAL ต้องแนบใบ Certificate ก่อนปิดงาน';
  end if;
  ok := case
    when old.status = 'pending_fd'    and new.status in ('wait_admin','quotation','returned') then public.can_fd(old.machine_no)
    -- ซ่อมด่วนนอกเวลา Admin: Foreman Shift / Foreman Day อนุมัติงาน High ส่ง RMT/FM ได้เลย · Admin ใส่เลข SAP/K2 ภายหลัง
    when old.status = 'pending_fd'    and new.status = 'ext_repair'
         then (r = 'foreman_shift' or public.can_fd(old.machine_no)) and old.urgency = 'High' and public.night_now()
              and new.job_type = 'normal' and new.repair_unit in ('RMT','FM') and coalesce(new.external_ref, '') = ''
    when old.status = 'returned'      and new.status in ('pending_fd','closed')       then (me = old.reporter or adm or r in ('foreman_shift','foreman_day'))
         and (new.status = 'pending_fd' or (new.job_type = 'self_fix' and old.job_type is distinct from 'purchase'))
    -- เลือกช่องทางซ่อมผิด: Admin (บทบาท) ส่งกลับให้ Foreman Day เลือกใหม่
    when old.status = 'wait_admin'    and new.status = 'pending_fd'                   then (sap or fdok) and coalesce(btrim(new.return_note), '') <> ''
    -- RMT / FM ซ่อมไม่ได้: Foreman Day เปลี่ยนหน่วยซ่อม หรือส่งต่อ Vendor ในใบเดิม
    when old.status = 'ext_repair'    and new.status = 'wait_admin'                   then fdok and new.job_type = 'normal' and new.repair_unit in ('RMT','FM')
    when old.status in ('wait_admin','ext_repair') and new.status = 'quotation'       then fdok and new.job_type = 'special' and new.assignee is not null
    -- PM ที่ทำเองในแผนก: ปิดได้โดยไม่ผ่าน MEMO / PO
    when old.status in ('quotation','memo_rejected') and new.status = 'closed'        then (me = old.assignee or adm or r = 'foreman_day' or fdok)
         and old.job_type = 'pmcal' and old.pmcal_kind = 'PM' and new.job_type = 'pmcal' and new.in_house and coalesce(btrim(new.fix_detail), '') <> ''
    -- Vendor ยกเลิกหลังออก PO: กลับไปขอราคาใหม่ (คำขอซื้อที่รับของแล้วบางส่วนไม่ได้)
    when old.status = 'po_vendor'     and new.status = 'quotation'                    then (me = old.assignee or adm or fdok) and coalesce(btrim(new.return_note), '') <> ''
         and not exists (select 1 from jsonb_array_elements(coalesce(old.items, '[]')) x where coalesce((x ->> 'recv')::numeric, 0) > 0)
    when old.status = 'wait_admin'    and new.status = 'ext_repair'                   then sap
    when old.status = 'ext_repair'    and new.status = 'closed'                       then public.can_fd(old.machine_no)
    when old.status in ('quotation','memo_rejected') and new.status = 'memo_approval' then me = old.assignee or adm or r = 'foreman_day'
    when old.status = 'memo_approval' and new.status in ('po_vendor','memo_rejected') then me = step_app
    -- ยกเลิกใบงาน (ต้องมีเหตุผล): Admin ทุกสถานะที่ยังเปิด · ผู้เปิดใบงานเฉพาะก่อน FD อนุมัติ · Foreman Day จนกว่าจะแจ้ง SAP / K2 หรือส่ง MEMO
    when new.status = 'cancelled' and old.status not in ('closed','cancelled')     then coalesce(btrim(new.return_note), '') <> '' and (adm or (me = old.reporter and old.status in ('pending_fd','returned'))
         or (fdok and old.status in ('pending_fd','returned','wait_admin','quotation','memo_rejected')))
    when old.status = 'po_vendor'     and new.status = 'closed'                       then (me = old.assignee or adm or public.can_fd(old.machine_no)) and coalesce(new.po_no, '') <> ''
         and (old.job_type is distinct from 'pmcal' or old.pmcal_kind is distinct from 'CAL'
              or exists (select 1 from jsonb_array_elements(coalesce(new.attachments, '[]'::jsonb)) x where x->>'kind' = 'cert'))
    else false end;
  if not ok then raise exception 'ไม่มีสิทธิ์เปลี่ยนสถานะจาก % เป็น %', old.status, new.status; end if;

  -- บันทึกผู้ทำรายการจากฐานข้อมูล ไม่เชื่อค่าที่ส่งมาจากหน้าเว็บ
  if new.status = 'pending_fd' and old.job_type = 'purchase' and (jsonb_array_length(coalesce(new.items, '[]')) = 0
     or exists (select 1 from jsonb_array_elements(new.items) x where coalesce(btrim(x ->> 'name'), '') = '' or coalesce((x ->> 'qty')::numeric, 0) <= 0)) then
    raise exception 'คำขอซื้อต้องมีรายการอย่างน้อย 1 รายการ และทุกรายการต้องมีชื่อและจำนวน';
  end if;
  if new.in_house and not old.in_house then new.vendor := null; new.quotation_amount := null; end if;
  if old.status = 'po_vendor' and new.status = 'quotation' then
    new.vendor := null; new.quotation_amount := null; new.po_no := null; new.vendor_date := null; new.memo_step := 0;
  end if;
  if old.status = 'pending_fd' and new.status not in ('returned','cancelled') then new.approved_by := me; new.approved_at := now(); end if;
  if new.status = 'closed' then new.closed_by := me; new.end_at := coalesce(new.end_at, now()); end if;
  if new.status = 'cancelled' then new.closed_by := me; end if;
  -- ส่ง MEMO: Vendor และราคาในใบงานมาจากใบเสนอราคาที่เลือก · ผู้ขออนุมัติและวันที่บันทึกโดยระบบ
  if new.status = 'memo_approval' and old.status <> 'memo_approval' then
    if coalesce(array_length(new.memo_approvers, 1), 0) = 0 then raise exception 'เลือกผู้อนุมัติ MEMO อย่างน้อย 1 คน'; end if;
    if (select count(distinct x) from unnest(new.memo_approvers) x) < array_length(new.memo_approvers, 1) then raise exception 'ผู้อนุมัติซ้ำกัน'; end if;
    if me = any(new.memo_approvers) or old.assignee = any(new.memo_approvers) then raise exception 'ผู้ขออนุมัติหรือผู้รับผิดชอบงาน อนุมัติ MEMO ของตัวเองไม่ได้'; end if;
    if exists (select 1 from unnest(new.memo_approvers) x where not exists (select 1 from public.app_users u where u.email = x and u.active and u.memo_approver)) then
      raise exception 'มีผู้อนุมัติที่ไม่มีสิทธิ์อนุมัติ MEMO'; end if;
    new.memo_step := 0;
    if jsonb_array_length(coalesce(new.quotes, '[]')) > 0 then
      new.vendor := null;
      select x ->> 'vendor', (x ->> 'amount')::numeric into new.vendor, new.quotation_amount
        from jsonb_array_elements(new.quotes) x where coalesce((x ->> 'chosen')::boolean, false) limit 1;
      if new.vendor is null then raise exception 'เลือกใบเสนอราคาที่จะใช้'; end if;
    end if;
    -- วงเงิน: ตรวจเมื่อระบุระดับของผู้อนุมัติครบทุกคนแล้ว
    select array_agg(u.memo_level) into lv from public.app_users u where u.email = any(new.memo_approvers);
    need := case when coalesce(new.quotation_amount, 0) <= 5000 then 1 when new.quotation_amount <= 300000 then 2 when new.quotation_amount <= 1000000 then 3 else 4 end;
    if array_position(lv, null) is null and (select max(x) from unnest(lv) x) < need then
      raise exception 'วงเงิน % บาท ต้องมีผู้อนุมัติระดับ %', to_char(new.quotation_amount, 'FM999,999,999,990.00'), (array['ผจผ.','ผจส.','ผจฝ.','กจก. / รองกจก.'])[need];
    end if;
    if new.memo_doc is not null then
      new.memo_doc := new.memo_doc || jsonb_build_object('from', me, 'date', to_char(now() at time zone 'Asia/Bangkok', 'YYYY-MM-DD'));
    end if;
  end if;
  if old.status = 'memo_approval' and new.status = 'po_vendor' and old.memo_step + 1 < coalesce(array_length(old.memo_approvers, 1), 0) then
    raise exception 'ยังมีผู้อนุมัติลำดับถัดไป';
  end if;
  return new;
end $$;
drop trigger if exists guard_request on public.requests;
create trigger guard_request before insert or update on public.requests
  for each row execute function public.guard_request();

-- ปิดงาน PM/CAL แล้วอัปเดตวันที่ทำล่าสุดของเครื่อง (ทำในฐานข้อมูล ผู้ปิดงานไม่ต้องมีสิทธิ์แก้เครื่องจักร)
create or replace function public.pmcal_done() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' and old.status <> 'closed' and new.job_type = 'pmcal' then
    if new.pmcal_kind = 'CAL' then update public.machines set cal_last_date = (coalesce(new.end_at, now()) at time zone 'Asia/Bangkok')::date where machine_no = new.machine_no;
    else update public.machines set pm_last_date = (coalesce(new.end_at, now()) at time zone 'Asia/Bangkok')::date where machine_no = new.machine_no; end if;
  end if;
  return new;
end $$;
drop trigger if exists pmcal_done on public.requests;
create trigger pmcal_done after update on public.requests for each row execute function public.pmcal_done();

-- สวิตช์เปิดใบงาน PM/CAL อัตโนมัติ (ค่าเริ่มต้น: เปิด · Admin ปิดได้ในหน้า PM / CAL)
insert into public.app_settings(key, value) values ('pmcal_auto_jobs', 'on') on conflict (key) do nothing;
create or replace function public.pmcal_auto_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value <> 'off' from public.app_settings where key = 'pmcal_auto_jobs'), true)
$$;
create or replace function public.set_pmcal_auto(p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.cur_admin() then raise exception 'เปิด / ปิดได้เฉพาะ Admin'; end if;
  insert into public.app_settings(key, value) values ('pmcal_auto_jobs', case when p_on then 'on' else 'off' end)
  on conflict (key) do update set value = excluded.value;
  return p_on;
end $$;
grant execute on function public.pmcal_auto_on() to authenticated;
grant execute on function public.set_pmcal_auto(boolean) to authenticated;

-- เปิดใบงาน PM/CAL ของแผนเดียว ตอนพร้อมเริ่มงาน (ผู้รับผิดชอบเครื่อง / Foreman Day / Admin)
create or replace function public.open_pmcal_job(p_machine text, p_kind text) returns text
language plpgsql security definer set search_path = public as $$
declare m public.machines; last_d date; iv int; due date; jid text;
begin
  if not public.cur_member() then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  select * into m from public.machines where machine_no = p_machine;
  if not found or m.status = 'Inactive' then raise exception 'ไม่พบเครื่อง % หรือเครื่องยกเลิกใช้งาน', p_machine; end if;
  if not (public.cur_admin() or public.cur_role() = 'foreman_day' or m.responsibility = public.my_email()) then
    raise exception 'เปิดใบงานได้เฉพาะผู้รับผิดชอบเครื่อง Foreman Day หรือ Admin';
  end if;
  last_d := case p_kind when 'PM' then m.pm_last_date when 'CAL' then m.cal_last_date end;
  iv := case p_kind when 'PM' then m.pm_interval_month when 'CAL' then m.cal_interval_month end;
  if last_d is null or coalesce(iv, 0) <= 0 then raise exception 'เครื่อง % ยังไม่มีแผน %', p_machine, p_kind; end if;
  due := (last_d + make_interval(months => iv))::date;
  select id into jid from public.requests where machine_no = p_machine and job_type = 'pmcal' and pmcal_kind = p_kind and due_date = due and status <> 'cancelled';
  if jid is not null then return jid; end if;
  perform set_config('capd.system', '1', true);
  insert into public.requests(machine_no, reporter, symptom, urgency, status, job_type, pmcal_kind, due_date, assignee, technician)
  values (p_machine, 'system', p_kind || ' ตามแผน ครบกำหนด ' || to_char(due, 'DD/MM/YY'),
          case when due - (now() at time zone 'Asia/Bangkok')::date <= 30 then 'Medium' else 'Low' end, 'quotation', 'pmcal', p_kind, due, m.responsibility, m.responsibility)
  returning id into jid;
  perform set_config('capd.system', '', true);
  insert into public.request_logs(request_id, action, actor) values (jid, 'เปิดใบงาน ' || p_kind || ' (กดเปิดเอง)', public.my_email());
  return jid;
end $$;
grant execute on function public.open_pmcal_job(text, text) to authenticated;

-- เปิดใบงาน PM/CAL อัตโนมัติ (ทำงานในโหมดระบบ) · ปิดสวิตช์แล้วไม่เปิดให้
-- ใบที่ยกเลิก: รอ 7 วัน ถ้ายังไม่มีใครเปิดใหม่ ระบบเปิดให้ (รอบนั้นจะได้ไม่หายไป)
create or replace function public.ensure_pmcal_jobs() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; r record; today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  if not public.pmcal_auto_on() then return 0; end if;
  perform set_config('capd.system', '1', true);
  for r in
    select m.machine_no, m.responsibility, k.kind, (k.last_date + make_interval(months => k.iv))::date as due
    from public.machines m
    cross join lateral (values ('PM', m.pm_last_date, m.pm_interval_month), ('CAL', m.cal_last_date, m.cal_interval_month)) as k(kind, last_date, iv)
    where m.status <> 'Inactive' and k.last_date is not null and coalesce(k.iv, 0) > 0
      and (k.last_date + make_interval(months => k.iv))::date <= today + 90
  loop
    if not exists (select 1 from public.requests q where q.machine_no = r.machine_no and q.job_type = 'pmcal' and q.pmcal_kind = r.kind and q.due_date = r.due
                     and (q.status <> 'cancelled' or q.updated_at > now() - interval '7 days')) then
      insert into public.requests(machine_no, reporter, symptom, urgency, status, job_type, pmcal_kind, due_date, assignee, technician)
      values (r.machine_no, 'system', r.kind || ' ตามแผน ครบกำหนด ' || to_char(r.due, 'DD/MM/YY'),
              case when r.due - today <= 30 then 'Medium' else 'Low' end, 'quotation', 'pmcal', r.kind, r.due, r.responsibility, r.responsibility)
      on conflict do nothing;
      n := n + 1;
    end if;
  end loop;
  perform set_config('capd.system', '', true);
  return n;
end $$;
grant execute on function public.ensure_pmcal_jobs() to authenticated;

-- ผู้รับอีเมลเตือน PM/CAL: ขั้น 2 = Foreman Day ของประเภทเครื่อง, ขั้น 3 = + Manager
create or replace view public.pmcal_reminders as
with j as (
  select q.id, q.machine_no, m.machine_name, q.pmcal_kind, q.due_date, q.assignee,
         q.due_date - (now() at time zone 'Asia/Bangkok')::date as days_left
  from public.requests q join public.machines m on m.machine_no = q.machine_no
  where q.job_type = 'pmcal' and q.action_at is null and q.status not in ('closed','cancelled')
)
select j.*,
  case when days_left <= 30 then 3 when days_left <= 60 then 2 else 1 end as tier,
  array_remove(array[j.assignee], null)
  || case when days_left <= 60 then public.fds_for(j.machine_no) else '{}' end
  || case when days_left <= 30 then coalesce((select array_agg(email) from public.app_users where role = 'manager' and active), '{}') else '{}' end
  as recipients
from j;
revoke select on public.pmcal_reminders from anon;

-- ---------- 4. Row Level Security ----------
alter table public.app_users enable row level security;
do $$
declare p record;
begin
  -- ลบ policy เดิมทั้งหมดของตารางหลัก แล้วสร้างชุดใหม่
  for p in select policyname, tablename from pg_policies where schemaname = 'public'
           and tablename in ('app_users','machines','requests','request_logs','documents') loop
    execute format('drop policy if exists %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

create policy users_read  on public.app_users for select to authenticated using (public.cur_member());
create policy users_admin on public.app_users for all    to authenticated using (public.cur_admin()) with check (public.cur_admin());

create policy machines_read  on public.machines for select to authenticated using (public.cur_member());
create policy machines_admin on public.machines for all    to authenticated using (public.cur_admin()) with check (public.cur_admin());

create policy requests_read   on public.requests for select to authenticated using (public.cur_member());
create policy requests_insert on public.requests for insert to authenticated with check (public.cur_member());
create policy requests_update on public.requests for update to authenticated using (public.cur_member());
create policy requests_delete on public.requests for delete to authenticated using (public.cur_admin());

create policy logs_read   on public.request_logs for select to authenticated using (public.cur_member());
create policy logs_insert on public.request_logs for insert to authenticated with check (public.cur_member() and actor = public.my_email());

create policy docs_read  on public.documents for select to authenticated
  using (public.cur_member() and (not restricted or public.cur_admin() or public.cur_role() in ('foreman_day','manager')));
create policy docs_write on public.documents for all to authenticated
  using (public.cur_admin() or public.cur_role() in ('foreman_day','manager'))
  with check (public.cur_admin() or public.cur_role() in ('foreman_day','manager'));


drop policy if exists "photos read" on storage.objects;
drop policy if exists "photos upload" on storage.objects;
drop policy if exists "photos delete" on storage.objects;
drop policy if exists "docs read" on storage.objects;
drop policy if exists "docs write" on storage.objects;
drop policy if exists "docs delete" on storage.objects;
create policy "photos read" on storage.objects for select to authenticated using (bucket_id = 'request-photos' and public.cur_member());
create policy "photos upload" on storage.objects for insert to authenticated with check (bucket_id = 'request-photos' and public.cur_member());
create policy "photos delete" on storage.objects for delete to authenticated using (bucket_id = 'request-photos' and public.cur_admin());
create policy "docs read" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.cur_member() and (name not like 'restricted/%' or public.cur_admin() or public.cur_role() in ('foreman_day','manager')));
create policy "docs write" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (public.cur_admin() or public.cur_role() in ('foreman_day','manager')));
create policy "docs delete" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (public.cur_admin() or public.cur_role() in ('foreman_day','manager')));

grant select, insert, update, delete on public.app_users, public.machines, public.requests, public.request_logs, public.documents to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant select on public.pmcal_reminders to authenticated;
