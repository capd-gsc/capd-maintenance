-- =====================================================================
-- CAPD Maintenance — ติดตั้ง / อัปเดตฐานข้อมูล (ไฟล์เดียว รันซ้ำได้)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run
--   * ติดตั้งใหม่: รันไฟล์นี้ แล้วเพิ่มผู้ใช้ (users_seed.local.sql ที่ Admin เก็บไว้)
--     ช่วงทดลองใช้ก่อน IT ตั้งค่า Microsoft 365: รัน trial_on.sql ต่อ
--   * อัปเดตจากรุ่นก่อน: รันไฟล์นี้ไฟล์เดียว ข้อมูลเดิมอยู่ครบ โหมดทดลองคงตามเดิม
--   * รันเสร็จจะเห็นผลบรรทัดสุดท้ายเป็นสถานะโหมดทดลอง
-- ไฟล์นี้สร้างจาก tools/build-sql.sh — อย่าแก้ตรงนี้ ให้แก้ supabase/src/ แล้วรันสคริปต์ใหม่
-- =====================================================================

-- ===== 01 base: ตารางหลัก (เครื่องจักร ใบงาน ประวัติ เอกสาร) =====
-- ---------- 0. ตั้งค่าโดเมนอีเมลที่อนุญาต ----------
create or replace function public.allowed_domain() returns text
language sql immutable as $$ select 'scg.com' $$;

-- ---------- 1. ผู้ใช้ปัจจุบัน ----------
-- ค่าตั้งระบบ (เช่น โหมดทดลอง) · เปิด RLS ไม่มี policy = หน้าเว็บอ่าน/แก้ไม่ได้
create table if not exists public.app_settings (key text primary key, value text);
alter table public.app_settings enable row level security;

-- อีเมลผู้ใช้: จาก Login Microsoft 365 ก่อน · ถ้าเปิดโหมดทดลอง ใช้ header x-capd-user ที่หน้าเว็บส่งมา
create or replace function public.my_email() returns text
language sql stable security definer set search_path = public as $$
  select lower(coalesce(
    nullif(auth.jwt() ->> 'email', ''),
    case when exists (select 1 from public.app_settings where key = 'trial_login' and value = 'on')
         then nullif(current_setting('request.headers', true), '')::json ->> 'x-capd-user' end,
    ''))
$$;

-- ห้ามสมัครด้วยอีเมลนอกโดเมนบริษัท
create or replace function public.enforce_company_domain() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if lower(coalesce(new.email,'')) not like '%@' || public.allowed_domain() then
    raise exception 'อนุญาตเฉพาะอีเมล @%', public.allowed_domain();
  end if;
  return new;
end $$;
drop trigger if exists enforce_company_domain on auth.users;
create trigger enforce_company_domain before insert on auth.users
  for each row execute function public.enforce_company_domain();

-- ---------- 2. ทะเบียนเครื่องจักร (Machine Master + PM/CAL Master) ----------
create table if not exists public.machines (
  machine_no        text primary key,
  machine_name      text not null,
  model             text,
  serial_number     text,
  machine_type      text,            -- เครื่องจักร / เครื่องทดสอบ / อื่นๆ
  location          text,
  status            text not null default 'Active',      -- Active / Maintenance / Inactive
  priority          text not null default 'Low',         -- High / Medium / Low
  maintenance_type  text not null default 'No Plan',     -- PM / CAL / PM & CAL / No Plan
  responsibility    text,            -- อีเมลช่างผู้รับผิดชอบ
  eng_foreman       text,            -- อีเมล Eng/Foreman
  supplier          text,
  contact_person    text,
  phone             text,
  email             text,
  other_contact     text,            -- Line / ช่องทางอื่น
  photo_path        text,
  pm_last_date      date,
  pm_interval_month int,
  cal_last_date     date,
  cal_interval_month int,
  updated_at        timestamptz not null default now()
);

-- ---------- 3. ใบแจ้งซ่อม (Maintenance Requests) ----------
create sequence if not exists public.request_seq;

create table if not exists public.requests (
  id             text primary key
                 default 'MR-' || to_char(now() at time zone 'Asia/Bangkok','YYYY') || '-' ||
                         lpad(nextval('public.request_seq')::text, 4, '0'),
  machine_no     text not null references public.machines(machine_no) on update cascade,
  reporter       text not null default public.my_email(),
  symptom        text not null,
  urgency        text not null default 'Medium' check (urgency in ('High','Medium','Low')),   -- กำหนดเสร็จ 1 / 3 / 7 วัน
  status         text not null default 'pending_approval'
                 check (status in ('pending_approval','queued','in_progress','waiting_parts',
                                   'testing','waiting_confirm','closed','rejected')),
  technician     text,
  approved_by    text,
  approved_at    timestamptz,
  start_at       timestamptz,
  end_at         timestamptz,
  root_cause     text,
  fix_detail     text,
  parts_used     text,
  downtime_min   int  check (downtime_min >= 0),
  cost_thb       numeric(12,2) check (cost_thb >= 0),
  inspector      text,
  inspect_result text,
  photos         text[] not null default '{}',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists requests_status_idx on public.requests(status);
create index if not exists requests_machine_idx on public.requests(machine_no);

create table if not exists public.request_logs (
  id          bigint generated always as identity primary key,
  request_id  text not null references public.requests(id) on delete cascade,
  at          timestamptz not null default now(),
  actor       text not null default public.my_email(),
  action      text not null
);
create index if not exists request_logs_req_idx on public.request_logs(request_id);

-- ---------- 4. คลังเอกสาร ----------
create table if not exists public.documents (
  id          bigint generated always as identity primary key,
  title       text not null,
  kind        text not null,          -- คู่มือ PDF / SOP/WI / Drawing / วิดีโอ / วิธีแก้ปัญหาเบื้องต้น / Certificate
  machine_no  text references public.machines(machine_no) on update cascade on delete set null,
  tags        text,
  restricted  boolean not null default false,
  file_path   text,                   -- path ใน Storage bucket "documents"
  url         text,                   -- หรือ ลิงก์ภายนอก (เช่น SharePoint / OneDrive)
  uploaded_by text not null default public.my_email(),
  created_at  timestamptz not null default now()
);

-- ---------- 5. Row Level Security (policy อยู่ใน 03_auth) ----------
alter table public.machines      enable row level security;
alter table public.requests      enable row level security;
alter table public.request_logs  enable row level security;
alter table public.documents     enable row level security;

-- ---------- 6. Storage (รูปแจ้งซ่อม + ไฟล์เอกสาร) · policy อยู่ใน 03_auth ----------
insert into storage.buckets (id, name, public) values
  ('request-photos','request-photos', false),
  ('documents','documents', false)
on conflict (id) do nothing;

-- ---------- 7. Realtime (หน้าจอทุกคนอัปเดตทันที) ----------
do $$ begin
  alter publication supabase_realtime add table public.requests;
exception when others then null; end $$;

-- ===== 02 workflow: Flow งานซ่อม / PM-CAL อัตโนมัติ =====
-- ---------- 2. ใบงาน: คอลัมน์ใหม่ ----------
alter table public.requests
  add column if not exists job_type text,            -- self_fix / normal / special / pmcal
  add column if not exists repair_unit text,         -- RMT / FM (งาน Normal)
  add column if not exists first_fix text,           -- วิธีแก้ไขเบื้องต้น
  add column if not exists assignee text,            -- ผู้รับผิดชอบงาน Special / PM-CAL
  add column if not exists external_ref text,        -- เลขที่ใบแจ้ง SAP / K2
  add column if not exists vendor text,
  add column if not exists quotation_amount numeric(14,2),
  add column if not exists memo_no text,
  add column if not exists memo_approvers text[] not null default '{}',
  add column if not exists memo_step int not null default 0,
  add column if not exists memo_round int not null default 0,
  add column if not exists po_no text,
  add column if not exists vendor_date date,
  add column if not exists pmcal_kind text,          -- PM / CAL
  add column if not exists due_date date,
  add column if not exists action_at timestamptz,    -- Member เริ่มดำเนินการแล้ว (หยุดอีเมลเตือน)
  add column if not exists return_note text,
  add column if not exists closed_by text,
  add column if not exists attachments jsonb not null default '[]';

alter table public.requests drop constraint if exists requests_status_check;
update public.requests set status = case status
  when 'rejected' then 'returned'
  when 'closed' then 'closed'
  else 'pending_fd' end
  where status not in ('pending_fd','returned','wait_admin','ext_repair','quotation','memo_approval',
                       'memo_rejected','po_vendor','closed','cancelled');
alter table public.requests alter column status set default 'pending_fd';
alter table public.requests add constraint requests_status_check check (status in
  ('pending_fd','returned','wait_admin','ext_repair','quotation','memo_approval','memo_rejected','po_vendor','closed','cancelled'));
alter table public.requests drop constraint if exists requests_job_type_check;
alter table public.requests add constraint requests_job_type_check
  check (job_type is null or job_type in ('self_fix','normal','special','pmcal','purchase'));

-- ใบที่ยกเลิกแล้วไม่นับ เปิดใบใหม่ของรอบเดิมได้
drop index if exists public.requests_pmcal_uniq;
create unique index requests_pmcal_uniq on public.requests(machine_no, pmcal_kind, due_date)
  where job_type = 'pmcal' and status <> 'cancelled';

alter table public.requests
  add column if not exists in_house boolean not null default false,   -- PM ที่ทำเองในแผนก (ไม่ผ่าน MEMO / PO)
  add column if not exists parts_issue jsonb;                         -- อะไหล่ที่เบิกตอนปิดงาน [{part_no, qty}] ตัดยอดพร้อมปิดงาน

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

-- ===== 04 notify: คิวแจ้งเตือน Teams / Email =====
alter table public.app_users add column if not exists notify_email boolean not null default true;

create table if not exists public.notify_queue (
  id          bigint generated always as identity primary key,
  request_id  text not null references public.requests(id) on delete cascade,
  event       text not null,                 -- new / step / memo_next / po_ready / closed / cancelled
  status      text not null,                 -- สถานะใบงานตอนเกิดเรื่อง
  recipients  text[] not null default '{}',  -- อีเมลคนที่ต้องทำต่อ (ไม่รวมคนที่กดเอง)
  actor       text,                          -- คนที่ทำให้เกิดเรื่อง ('' = ระบบ)
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  attempts    int not null default 0,
  error       text
);
create index if not exists notify_queue_unsent on public.notify_queue(id) where sent_at is null;
alter table public.notify_queue enable row level security;   -- ไม่มี policy: หน้าเว็บอ่าน/เขียนไม่ได้ (Edge Function ใช้ service role)
revoke all on public.notify_queue from anon, authenticated;

-- ใครต้องทำต่อ ตามสถานะใบงาน (ตรงกับ owner() ในหน้าเว็บ)
create or replace function public.next_actors(q public.requests) returns text[]
language sql stable security definer set search_path = public as $$
  -- งาน SAP / K2 และ PO แจ้งบทบาท Admin · ถ้ายังไม่มีใครเป็นบทบาท Admin แจ้งผู้ดูแลระบบแทน
  with admins as (select coalesce((select array_agg(email order by email) from public.app_users where active and role = 'admin'),
                                  (select array_agg(email order by email) from public.app_users where active and is_admin), '{}') a)
  select array_remove(case q.status
    when 'pending_fd'    then public.fds_for(q.machine_no)
    when 'ext_repair'    then public.fds_for(q.machine_no) || case when coalesce(q.external_ref, '') = '' then (select a from admins) else '{}'::text[] end
    when 'returned'      then array[q.reporter]
    when 'wait_admin'    then (select a from admins)
    when 'quotation'     then array[q.assignee]
    when 'memo_rejected' then array[q.assignee]
    when 'memo_approval' then array[q.memo_approvers[q.memo_step + 1]]
    when 'po_vendor'     then case when coalesce(q.po_no, '') = '' then (select a from admins) else array[q.assignee] end
    when 'closed'        then array[q.reporter]
    when 'cancelled'     then array[q.reporter]
    else '{}'::text[] end, null)
$$;

create or replace function public.queue_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare ev text; who text[]; me text := public.my_email();
begin
  if tg_op = 'INSERT' then
    ev := case when new.status = 'closed' then null else 'new' end;           -- แก้ไขเองแล้วปิดทันที ไม่ต้องแจ้งใคร
  elsif new.status is distinct from old.status then
    ev := case new.status when 'closed' then 'closed' when 'cancelled' then 'cancelled' else 'step' end;
  elsif new.status = 'memo_approval' and new.memo_step is distinct from old.memo_step then
    ev := 'memo_next';
  elsif new.status = 'po_vendor' and coalesce(old.po_no, '') = '' and coalesce(new.po_no, '') <> '' then
    ev := 'po_ready';
  end if;
  if ev is null then return null; end if;
  who := array(select distinct x from unnest(public.next_actors(new)) x
               where x <> coalesce(me, '') and x <> 'system' and exists (select 1 from public.app_users u where u.email = x and u.active));
  insert into public.notify_queue(request_id, event, status, recipients, actor) values (new.id, ev, new.status, who, coalesce(me, ''));
  return null;
end $$;
drop trigger if exists queue_notify on public.requests;
create trigger queue_notify after insert or update on public.requests for each row execute function public.queue_notify();
-- งานที่ค้างนานเกิน 3 วัน (view stale_jobs) อยู่ใน 05_parts

-- ===== 05 parts: คลังอะไหล่ · Vendor · คำขอซื้อ · อุปกรณ์ประกอบ =====
-- ---------- ตาราง ----------
create table if not exists public.spare_parts (
  part_no     text primary key,
  name        text not null,
  spec        text,
  unit        text not null default 'ชิ้น',
  stock       numeric not null default 0 check (stock >= 0),
  min_qty     numeric,
  max_qty     numeric,
  location    text,
  unit_price  numeric,
  lead_days   int,
  machines    text[] not null default '{}',   -- ใช้กับเครื่องไหนบ้าง
  vendor      text,
  active      boolean not null default true,
  updated_at  timestamptz not null default now()
);
create table if not exists public.part_tx (
  id          bigint generated always as identity primary key,
  part_no     text not null references public.spare_parts(part_no) on update cascade,
  qty         numeric not null check (qty <> 0),           -- + รับเข้า · − เบิกออก
  kind        text not null check (kind in ('opening','receive','issue','adjust')),
  request_id  text references public.requests(id) on delete set null,
  unit_price  numeric,
  note        text,
  actor       text not null default public.my_email(),
  at          timestamptz not null default now()
);
create index if not exists part_tx_part on public.part_tx(part_no, at desc);
alter table public.part_tx add column if not exists machine_no text references public.machines(machine_no) on update cascade on delete set null;   -- เบิกใช้กับเครื่องไหน
create table if not exists public.vendors (
  name           text primary key,
  contact_person text, phone text, email text, other_contact text,
  machines       text[] not null default '{}',
  work_type      text, note text,
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);

-- อุปกรณ์ประกอบของเครื่อง (เช่น ตุ้มน้ำหนักมาตรฐาน / Extensometer ของเครื่องทดสอบ) มีแผน CAL ของตัวเอง
alter table public.machines add column if not exists parent_machine text references public.machines(machine_no) on update cascade on delete set null;
alter table public.machines drop constraint if exists machines_parent_not_self;
alter table public.machines add constraint machines_parent_not_self check (parent_machine is distinct from machine_no);

-- คำขอซื้อ: ไม่จำเป็นต้องผูกกับเครื่อง + รายการที่ขอซื้อ
alter table public.requests alter column machine_no drop not null;
alter table public.requests add column if not exists items jsonb;   -- [{part_no?, name, qty, unit, recv?, stocked?}]
alter table public.requests drop constraint if exists requests_job_type_check;
alter table public.requests add constraint requests_job_type_check
  check (job_type is null or job_type in ('self_fix','normal','special','pmcal','purchase'));

-- ---------- ยอดคงเหลือ ----------
-- แก้ stock ตรงๆ ไม่ได้ (ต้องผ่าน part_tx) · อะไหล่ใหม่เริ่มที่ 0
create or replace function public.part_stock_guard() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('capd.stock', true), '') <> '1' then
    if tg_op = 'INSERT' then new.stock := 0;
    elsif new.stock is distinct from old.stock then raise exception 'แก้ยอดคงเหลือได้ผ่านการรับ / เบิก / ปรับยอดเท่านั้น'; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists part_stock_guard on public.spare_parts;
create trigger part_stock_guard before insert or update on public.spare_parts for each row execute function public.part_stock_guard();

create or replace function public.part_tx_apply() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text := public.my_email(); r public.requests; left_qty numeric;
begin
  if not public.cur_member() then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  new.actor := me; new.at := now();
  if new.kind in ('opening', 'adjust') then
    if not (public.cur_admin() or public.cur_role() = 'foreman_day') then raise exception 'ปรับยอดอะไหล่ได้เฉพาะ Admin / Foreman Day'; end if;
  elsif new.kind = 'issue' then
    if new.qty >= 0 then raise exception 'เบิกอะไหล่ต้องเป็นจำนวนติดลบ'; end if;
    -- เบิกจากใบงาน หรือเบิกใช้ทั่วไป (ต้องใส่เหตุผล)
    if new.request_id is null and coalesce(btrim(new.note), '') = '' then raise exception 'เบิกอะไหล่โดยไม่มีใบงาน ต้องใส่เหตุผล'; end if;
    if new.request_id is not null and new.machine_no is null then
      select machine_no into new.machine_no from public.requests where id = new.request_id;
    end if;
  elsif new.kind = 'receive' then
    select * into r from public.requests where id = new.request_id;
    if new.qty <= 0 or r.id is null or r.job_type <> 'purchase' or r.status <> 'po_vendor'
       or not (me = r.assignee or public.cur_admin() or public.cur_role() = 'foreman_day') then
      raise exception 'รับของเข้าคลังได้จากคำขอซื้อที่ออก PO แล้ว โดยผู้รับผิดชอบ / Admin / Foreman Day';
    end if;
  end if;
  new.unit_price := coalesce(new.unit_price, (select unit_price from public.spare_parts where part_no = new.part_no));
  perform set_config('capd.stock', '1', true);
  update public.spare_parts set stock = stock + new.qty where part_no = new.part_no returning stock into left_qty;
  perform set_config('capd.stock', '', true);
  if left_qty is null then raise exception 'ไม่พบอะไหล่ %', new.part_no; end if;
  return new;
exception when check_violation then
  raise exception 'อะไหล่ % คงเหลือไม่พอ', new.part_no;
end $$;
drop trigger if exists part_tx_apply on public.part_tx;
create trigger part_tx_apply before insert on public.part_tx for each row execute function public.part_tx_apply();

-- เบิกอะไหล่ตอนปิดงาน: ตัดยอดในรายการเดียวกับการปิดงาน (ปิดไม่สำเร็จ = ไม่ตัดยอด)
create or replace function public.parts_issue_save() returns trigger
language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if new.status <> 'closed' or new.parts_issue is null then return null; end if;
  if tg_op = 'UPDATE' then if old.status = 'closed' then return null; end if; end if;
  for x in select e from jsonb_array_elements(new.parts_issue) e loop
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then raise exception 'จำนวนอะไหล่ที่เบิกต้องมากกว่า 0'; end if;
    insert into public.part_tx(part_no, qty, kind, request_id, note) values (x ->> 'part_no', -(x ->> 'qty')::numeric, 'issue', new.id, 'เบิกใช้ตอนปิดงาน');
  end loop;
  return null;
end $$;
drop trigger if exists parts_issue_save on public.requests;
create trigger parts_issue_save after insert or update on public.requests for each row execute function public.parts_issue_save();

-- รับของจากคำขอซื้อ: อะไหล่ใหม่ + เข้าคลัง + ใบงาน บันทึกพร้อมกัน (สิทธิ์ตามผู้เรียก · trigger และ RLS เดิมตรวจทุกขั้น)
-- p: {id, seen: รายการที่เห็นตอนเปิดหน้า, parts: [{part_no,name,unit,unit_price}], tx: [{part_no,qty,unit_price}], patch: {...}}
create or replace function public.purchase_receive(p jsonb) returns void
language plpgsql set search_path = public as $$
declare q public.requests; c jsonb := p->'patch';
begin
  select * into q from public.requests where id = p->>'id' for update;
  if not found then raise exception 'ไม่พบใบงาน'; end if;
  if q.status <> 'po_vendor' or coalesce(q.items, '[]') is distinct from coalesce(p->'seen', '[]') then raise exception 'มีคนบันทึกรับของใบนี้ไปแล้ว รีเฟรชแล้วลองอีกครั้ง'; end if;
  insert into public.spare_parts(part_no, name, unit, unit_price, machines, vendor)
    select x->>'part_no', x->>'name', coalesce(x->>'unit', 'ชิ้น'), (x->>'unit_price')::numeric, case when q.machine_no is null then '{}'::text[] else array[q.machine_no] end, q.vendor
      from jsonb_array_elements(coalesce(p->'parts', '[]')) x;
  insert into public.part_tx(part_no, qty, kind, request_id, machine_no, unit_price, note)
    select x->>'part_no', (x->>'qty')::numeric, 'receive', q.id, q.machine_no, (x->>'unit_price')::numeric, 'รับของจาก ' || q.id
      from jsonb_array_elements(coalesce(p->'tx', '[]')) x;
  update public.requests set items = c->'items', attachments = coalesce(c->'attachments', attachments), status = coalesce(c->>'status', status),
      fix_detail = coalesce(c->>'fix_detail', fix_detail), parts_used = coalesce(c->>'parts_used', parts_used), cost_thb = coalesce((c->>'cost_thb')::numeric, cost_thb),
      end_at = coalesce((c->>'end_at')::timestamptz, end_at), hold_reason = coalesce(c->>'hold_reason', hold_reason), hold_note = coalesce(c->>'hold_note', hold_note)
    where id = q.id;
  if not found then raise exception 'ไม่มีสิทธิ์บันทึกรับของใบนี้'; end if;
end $$;
revoke execute on function public.purchase_receive(jsonb) from public;
grant execute on function public.purchase_receive(jsonb) to anon, authenticated;   -- anon ใช้ได้เฉพาะโหมดทดลอง (สิทธิ์ตารางคุมอยู่)

create or replace function public.fds_for(p_machine text) returns text[]
language sql stable security definer set search_path = public as $$
  select case when p_machine is null then
    coalesce((select array_agg(email order by email) from public.app_users where role = 'foreman_day' and active), '{}')
  else coalesce(
    (select array_agg(email order by email) from public.app_users where role = 'foreman_day' and active and fd_type = public.fd_type_of(p_machine)),
    (select array_agg(email order by email) from public.app_users where role = 'foreman_day' and active and fd_type is null),
    '{}') end
$$;
create or replace function public.can_fd(p_machine text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.cur_admin() or exists (
    select 1 from public.app_users u where u.email = public.my_email() and u.active and u.role = 'foreman_day'
      and (u.fd_type is null or p_machine is null or u.fd_type = public.fd_type_of(p_machine)))
$$;

-- งานที่ค้างนานเกิน 3 วัน (ใช้ในสรุปรายวัน) · รวมคำขอซื้อที่ไม่ผูกกับเครื่อง
drop view if exists public.stale_jobs;
create view public.stale_jobs as
select q.id, q.machine_no, m.machine_name, q.status, q.urgency, q.updated_at,
       ((now() at time zone 'Asia/Bangkok')::date - (q.updated_at at time zone 'Asia/Bangkok')::date) as idle_days,
       public.next_actors(q) as waiting_on, q.job_type, q.hold_reason
from public.requests q left join public.machines m on m.machine_no = q.machine_no
where q.status not in ('closed', 'cancelled') and q.updated_at < now() - interval '3 days';
revoke all on public.stale_jobs from anon, authenticated;

-- ---------- สิทธิ์ ----------
alter table public.spare_parts enable row level security;
alter table public.part_tx enable row level security;
alter table public.vendors enable row level security;
drop policy if exists parts_read on public.spare_parts;
drop policy if exists parts_write on public.spare_parts;
drop policy if exists tx_read on public.part_tx;
drop policy if exists tx_insert on public.part_tx;
drop policy if exists vendors_read on public.vendors;
drop policy if exists vendors_insert on public.vendors;
drop policy if exists vendors_write on public.vendors;
create policy parts_read  on public.spare_parts for select to authenticated using (public.cur_member());
create policy parts_write on public.spare_parts for all    to authenticated
  using (public.cur_admin() or public.cur_role() = 'foreman_day') with check (public.cur_admin() or public.cur_role() = 'foreman_day');
create policy tx_read   on public.part_tx for select to authenticated using (public.cur_member());
create policy tx_insert on public.part_tx for insert to authenticated with check (public.cur_member());   -- part_tx_apply ตรวจสิทธิ์ละเอียด
create policy vendors_read   on public.vendors for select to authenticated using (public.cur_member());
create policy vendors_insert on public.vendors for insert to authenticated with check (public.cur_member());   -- ทุกคนเพิ่ม Vendor ได้
create policy vendors_write  on public.vendors for update to authenticated
  using (public.cur_admin() or public.cur_role() = 'foreman_day') with check (public.cur_admin() or public.cur_role() = 'foreman_day');
grant select, insert, update, delete on public.spare_parts, public.vendors to authenticated;
grant select, insert on public.part_tx to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ===== 06 machine photos: รูปเครื่องจักร / อุปกรณ์ (ทุกคนเพิ่มได้ · Admin / Foreman Day ลบหรือเลือกรูปหลัก) =====
create table if not exists public.machine_photos (
  id          bigint generated always as identity primary key,
  machine_no  text not null references public.machines(machine_no) on update cascade on delete cascade,
  path        text not null,                     -- ไฟล์ใน Storage bucket request-photos (machines/<เครื่อง>/...)
  caption     text,
  is_main     boolean not null default false,    -- รูปหลักของเครื่อง (1 รูป)
  uploaded_by text not null default public.my_email(),
  created_at  timestamptz not null default now()
);
create index if not exists machine_photos_machine on public.machine_photos(machine_no, created_at);

-- ผู้เพิ่มรูปบันทึกจากฐานข้อมูล · รูปหลักมีได้ 1 รูปต่อเครื่อง
create or replace function public.machine_photo_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('capd.rename', true), '') = '1' then return new; end if;   -- เปลี่ยน Machine number
  if tg_op = 'INSERT' then
    new.uploaded_by := public.my_email(); new.created_at := now();
    if new.is_main and not (public.cur_admin() or public.cur_role() = 'foreman_day') then new.is_main := false; end if;
    if not exists (select 1 from public.machine_photos where machine_no = new.machine_no) then new.is_main := true; end if;
  else
    if new.machine_no is distinct from old.machine_no or new.path is distinct from old.path or new.uploaded_by is distinct from old.uploaded_by then
      raise exception 'แก้ได้เฉพาะคำอธิบายและรูปหลัก';
    end if;
  end if;
  if new.is_main then
    update public.machine_photos set is_main = false where machine_no = new.machine_no and is_main and id is distinct from new.id;
  end if;
  return new;
end $$;
drop trigger if exists machine_photo_guard on public.machine_photos;
create trigger machine_photo_guard before insert or update on public.machine_photos for each row execute function public.machine_photo_guard();

alter table public.machine_photos enable row level security;
drop policy if exists mphoto_read on public.machine_photos;
drop policy if exists mphoto_insert on public.machine_photos;
drop policy if exists mphoto_update on public.machine_photos;
drop policy if exists mphoto_delete on public.machine_photos;
create policy mphoto_read   on public.machine_photos for select to authenticated using (public.cur_member());
create policy mphoto_insert on public.machine_photos for insert to authenticated with check (public.cur_member() and path like 'machines/%');
create policy mphoto_update on public.machine_photos for update to authenticated
  using (public.cur_admin() or public.cur_role() = 'foreman_day') with check (public.cur_admin() or public.cur_role() = 'foreman_day');
create policy mphoto_delete on public.machine_photos for delete to authenticated using (public.cur_admin() or public.cur_role() = 'foreman_day');
grant select, insert, update, delete on public.machine_photos to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ไฟล์รูปเครื่อง: Foreman Day ลบได้ด้วย (รูปในใบงานยังลบได้เฉพาะ Admin)
drop policy if exists "photos delete" on storage.objects;
create policy "photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'request-photos' and (public.cur_admin() or (public.cur_role() = 'foreman_day' and name like 'machines/%')));

-- ===== 07 checklist: ตรวจเครื่องก่อนใช้งานประจำวัน · บทบาท "ผู้ใช้เครื่อง" (operator) =====
-- แบบฟอร์มตรวจ: รายการหัวข้อ [{"t":"ข้อความ","k":"ok"} | {"t":"…","k":"num","u":"bar","min":5,"max":7}]
create table if not exists public.checklist_templates (
  id          text primary key check (id ~ '^[a-z0-9_-]{1,40}$'),
  name        text not null,
  items       jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  updated_at  timestamptz not null default now(),
  updated_by  text
);
-- เครื่องที่ต้องตรวจทุกวัน = เครื่องที่ผูกแบบฟอร์มไว้
alter table public.machines add column if not exists checklist_template text references public.checklist_templates(id) on delete set null;

-- ผลตรวจ: เครื่องละ 1 ครั้งต่อวัน (วันตามเวลาไทย)
create table if not exists public.checklist_runs (
  id             bigint generated always as identity primary key,
  machine_no     text not null references public.machines(machine_no) on delete cascade on update cascade,
  run_date       date not null default (now() at time zone 'Asia/Bangkok')::date,
  template_id    text,
  template_name  text,
  results        jsonb not null check (jsonb_typeof(results) = 'array'),   -- [{"t","k","ok":true|false,"v":number,"note"}]
  ng_count       int not null default 0,
  note           text,
  photos         text[] not null default '{}',
  actor          text not null default public.my_email(),
  created_at     timestamptz not null default now(),
  unique (machine_no, run_date)
);
alter table public.checklist_runs add column if not exists checker_name text;   -- ชื่อผู้ตรวจที่พิมพ์เอง (ตรวจผ่าน QR ไม่ต้อง Login)
create index if not exists checklist_runs_date on public.checklist_runs(run_date desc);

-- วันที่ไม่ได้ใช้เครื่อง: ไม่นับเป็นขาดตรวจ · ถ้าตรวจภายหลังในวันเดียวกัน ผลตรวจมาแทน (ลบแถวนี้เอง)
create table if not exists public.checklist_idle (
  id           bigint generated always as identity unique,
  machine_no   text not null references public.machines(machine_no) on delete cascade on update cascade,
  run_date     date not null default (now() at time zone 'Asia/Bangkok')::date,
  actor        text not null default public.my_email(),
  checker_name text,
  created_at   timestamptz not null default now(),
  primary key (machine_no, run_date)
);
-- เริ่มตรวจตั้งแต่วันไหน: วันก่อนผูกแบบฟอร์มไม่นับเป็นขาดตรวจ (เครื่องที่ผูกไว้ก่อนรุ่นนี้ = ว่าง)
alter table public.machines add column if not exists checklist_since date;
create or replace function public.checklist_since_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.checklist_template is null then new.checklist_since := null;
  elsif tg_op = 'INSERT' or old.checklist_template is null then new.checklist_since := (now() at time zone 'Asia/Bangkok')::date;
  else new.checklist_since := old.checklist_since; end if;
  return new;
end $$;
drop trigger if exists checklist_since_stamp on public.machines;
create trigger checklist_since_stamp before insert or update on public.machines for each row execute function public.checklist_since_stamp();

-- ผู้ตรวจ วันที่ และจำนวน NG มาจากฐานข้อมูลเสมอ (แก้จากหน้าเว็บไม่ได้)
create or replace function public.checklist_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  -- ตรวจผ่าน QR (ไม่ต้อง Login): ค่านี้ตั้งได้จาก qr_check_submit เท่านั้น
  if coalesce(current_setting('capd.qr_check', true), '') = new.machine_no then
    new.actor := 'qr';
    new.checker_name := nullif(btrim(new.checker_name), '');
    if new.checker_name is null then raise exception 'กรอกชื่อผู้ตรวจ'; end if;
  else
    if not public.cur_any() then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
    new.actor := public.my_email();
    new.checker_name := null;
  end if;
  if not exists (select 1 from public.machines where machine_no = new.machine_no and status <> 'Inactive') then
    raise exception 'ไม่พบเครื่อง % หรือเครื่องยกเลิกใช้งาน', new.machine_no;
  end if;
  if jsonb_array_length(new.results) = 0 then raise exception 'ต้องมีผลตรวจอย่างน้อย 1 ข้อ'; end if;
  if exists (select 1 from public.checklist_runs where machine_no = new.machine_no and run_date = (now() at time zone 'Asia/Bangkok')::date) then
    raise exception 'เครื่อง % ตรวจแล้ววันนี้', new.machine_no;
  end if;
  select count(*) into n from jsonb_array_elements(new.results) e where e->>'ok' = 'false';
  new.ng_count := n;
  new.run_date := (now() at time zone 'Asia/Bangkok')::date;
  new.created_at := now();
  if exists (select 1 from unnest(new.photos) p where p not like 'checklists/%') then raise exception 'ที่เก็บรูปไม่ถูกต้อง'; end if;
  delete from public.checklist_idle where machine_no = new.machine_no and run_date = new.run_date;
  return new;
end $$;
drop trigger if exists checklist_guard on public.checklist_runs;
create trigger checklist_guard before insert on public.checklist_runs for each row execute function public.checklist_guard();

-- แจ้งไม่ใช้เครื่อง: ทุกคนแจ้งได้เฉพาะวันนี้ · ย้อนหลังไม่เกิน 60 วัน (เช่น วันหยุด) เฉพาะ Foreman Day และผู้ดูแลระบบ
create or replace function public.checklist_idle_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare td date := (now() at time zone 'Asia/Bangkok')::date;
begin
  if coalesce(current_setting('capd.qr_check', true), '') = new.machine_no then
    new.actor := 'qr'; new.run_date := td;
  else
    if not coalesce(public.cur_any(), false) then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
    new.actor := public.my_email(); new.checker_name := null; new.run_date := coalesce(new.run_date, td);
    if new.run_date > td or new.run_date < td - 60 then raise exception 'แจ้งไม่ใช้เครื่องได้เฉพาะวันนี้ หรือย้อนหลังไม่เกิน 60 วัน'; end if;
    if new.run_date < td and not coalesce(public.cur_admin() or public.cur_role() = 'foreman_day', false) then raise exception 'แจ้งย้อนหลังได้เฉพาะ Foreman Day และผู้ดูแลระบบ'; end if;
  end if;
  if not exists (select 1 from public.machines where machine_no = new.machine_no and status <> 'Inactive' and checklist_template is not null) then
    raise exception 'เครื่อง % ไม่ต้องตรวจประจำวัน', new.machine_no;
  end if;
  if exists (select 1 from public.checklist_runs where machine_no = new.machine_no and run_date = new.run_date) then raise exception 'เครื่อง % ตรวจแล้วในวันนั้น', new.machine_no; end if;
  if exists (select 1 from public.checklist_idle where machine_no = new.machine_no and run_date = new.run_date) then return null; end if;   -- แจ้งซ้ำ: ใช้ของเดิม
  new.created_at := now();
  return new;
end $$;
drop trigger if exists checklist_idle_guard on public.checklist_idle;
create trigger checklist_idle_guard before insert on public.checklist_idle for each row execute function public.checklist_idle_guard();
alter table public.checklist_idle enable row level security;
drop policy if exists ck_idle_read on public.checklist_idle;
drop policy if exists ck_idle_insert on public.checklist_idle;
drop policy if exists ck_idle_delete on public.checklist_idle;
create policy ck_idle_read   on public.checklist_idle for select to authenticated using (public.cur_any());
create policy ck_idle_insert on public.checklist_idle for insert to authenticated with check (public.cur_any());
create policy ck_idle_delete on public.checklist_idle for delete to authenticated
  using (public.cur_admin() or public.cur_role() = 'foreman_day' or (actor = public.my_email() and run_date = (now() at time zone 'Asia/Bangkok')::date));
revoke all on public.checklist_idle from anon, authenticated;
grant select, insert, delete on public.checklist_idle to authenticated;

create or replace function public.checklist_tpl_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.updated_at := now(); new.updated_by := public.my_email(); return new; end $$;
drop trigger if exists checklist_tpl_stamp on public.checklist_templates;
create trigger checklist_tpl_stamp before insert or update on public.checklist_templates for each row execute function public.checklist_tpl_stamp();

-- ---------- RLS ----------
alter table public.checklist_templates enable row level security;
alter table public.checklist_runs enable row level security;
drop policy if exists ck_tpl_read on public.checklist_templates;
drop policy if exists ck_tpl_write on public.checklist_templates;
drop policy if exists ck_run_read on public.checklist_runs;
drop policy if exists ck_run_insert on public.checklist_runs;
drop policy if exists ck_run_delete on public.checklist_runs;
create policy ck_tpl_read   on public.checklist_templates for select to authenticated using (public.cur_any());
create policy ck_tpl_write  on public.checklist_templates for all    to authenticated using (public.cur_admin()) with check (public.cur_admin());
create policy ck_run_read   on public.checklist_runs for select to authenticated using (public.cur_any());
create policy ck_run_insert on public.checklist_runs for insert to authenticated with check (public.cur_any());
create policy ck_run_delete on public.checklist_runs for delete to authenticated using (public.cur_admin());
grant select, insert, update, delete on public.checklist_templates to authenticated;
grant select, insert, delete on public.checklist_runs to authenticated;

-- ผู้ใช้เครื่องอ่านรายชื่อเครื่อง รูปเครื่อง และชื่อผู้ใช้ได้ (ไม่เห็นใบงาน อะไหล่ เอกสาร)
drop policy if exists users_read_op on public.app_users;
drop policy if exists machines_read_op on public.machines;
drop policy if exists mphoto_read_op on public.machine_photos;
create policy users_read_op    on public.app_users for select to authenticated using (public.cur_any());
create policy machines_read_op on public.machines for select to authenticated using (public.cur_any());
create policy mphoto_read_op   on public.machine_photos for select to authenticated using (public.cur_any());
-- ผู้ใช้เครื่องแจ้งซ่อมได้ และเห็นเฉพาะใบงานที่ตัวเองแจ้ง (ขั้นตอนอื่นตรวจใน guard_request)
drop policy if exists requests_read_own on public.requests;
drop policy if exists requests_insert_op on public.requests;
drop policy if exists logs_read_own on public.request_logs;
drop policy if exists logs_insert_op on public.request_logs;
create policy requests_read_own  on public.requests for select to authenticated using (public.cur_any() and reporter = public.my_email());
create policy requests_insert_op on public.requests for insert to authenticated with check (public.cur_any());
create policy logs_read_own  on public.request_logs for select to authenticated
  using (public.cur_any() and exists (select 1 from public.requests q where q.id = request_id and q.reporter = public.my_email()));
create policy logs_insert_op on public.request_logs for insert to authenticated
  with check (public.cur_any() and actor = public.my_email() and exists (select 1 from public.requests q where q.id = request_id and q.reporter = public.my_email()));
drop policy if exists "report photos upload" on storage.objects;
create policy "report photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'request-photos' and public.cur_any() and name ~ '^[0-9a-f-]{36}/');

-- รูปประกอบผลตรวจ (เก็บที่ checklists/…)
drop policy if exists "checklist photos read" on storage.objects;
drop policy if exists "checklist photos upload" on storage.objects;
create policy "checklist photos read" on storage.objects for select to authenticated
  using (bucket_id = 'request-photos' and public.cur_any() and (name like 'checklists/%' or name like 'machines/%'));
create policy "checklist photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'request-photos' and public.cur_any() and name like 'checklists/%');

-- ---------- แบบฟอร์มตัวอย่าง (เพิ่มเฉพาะที่ยังไม่มี · Admin แก้ได้ในหน้าเว็บ) ----------
insert into public.checklist_templates(id, name, items) values
('general', 'ทั่วไป', '[
  {"t":"สภาพภายนอกปกติ ไม่มีชิ้นส่วนแตกหักหรือหลวม","k":"ok"},
  {"t":"สายไฟ ปลั๊ก และสวิตช์ ไม่ชำรุด","k":"ok"},
  {"t":"ไม่มีเสียง กลิ่น หรือการสั่นผิดปกติ","k":"ok"},
  {"t":"ป้ายเตือนและอุปกรณ์ความปลอดภัยครบ","k":"ok"},
  {"t":"พื้นที่รอบเครื่องสะอาด ไม่มีสิ่งกีดขวาง","k":"ok"}]'::jsonb),
('extruder', 'เครื่องจักรผลิต (Extruder / Injection)', '[
  {"t":"ปุ่ม Emergency Stop ทำงานปกติ","k":"ok"},
  {"t":"ฝาครอบและการ์ดป้องกันครบ ปิดสนิท","k":"ok"},
  {"t":"ระดับน้ำมันเกียร์ / น้ำมันไฮดรอลิกอยู่ในเกณฑ์","k":"ok"},
  {"t":"แรงดันลม","k":"num","u":"bar","min":5,"max":7},
  {"t":"อุณหภูมิน้ำหล่อเย็น","k":"num","u":"°C","min":10,"max":30},
  {"t":"Heater ทุกโซนขึ้นถึงค่าที่ตั้ง","k":"ok"},
  {"t":"ไม่มีรอยรั่ว น้ำมัน น้ำ หรือลม","k":"ok"},
  {"t":"ไม่มีเสียงหรือการสั่นผิดปกติ","k":"ok"},
  {"t":"Cutter / ใบมีดอยู่ในสภาพดี","k":"ok"},
  {"t":"พื้นที่รอบเครื่องสะอาด ไม่มีสิ่งกีดขวาง","k":"ok"}]'::jsonb),
('testing', 'เครื่องทดสอบ', '[
  {"t":"สติกเกอร์ CAL ยังไม่หมดอายุ","k":"ok"},
  {"t":"ค่าแรงเมื่อไม่มีชิ้นงาน (Zero)","k":"num","u":"N","min":-1,"max":1},
  {"t":"Grip / ฟันจับสะอาด ไม่สึก","k":"ok"},
  {"t":"สายไฟและสายสัญญาณไม่ชำรุด","k":"ok"},
  {"t":"ปุ่ม Emergency Stop และฝาครอบนิรภัยทำงาน","k":"ok"},
  {"t":"โปรแกรมเชื่อมต่อเครื่องได้ปกติ","k":"ok"},
  {"t":"พื้นที่ทดสอบสะอาด","k":"ok"}]'::jsonb),
('aircon', 'แอร์ / Precision Air', '[
  {"t":"อุณหภูมิห้อง","k":"num","u":"°C","min":21,"max":25},
  {"t":"ความชื้นสัมพัทธ์","k":"num","u":"%RH","min":40,"max":60},
  {"t":"ไม่มี Alarm บนหน้าจอ","k":"ok"},
  {"t":"ไม่มีน้ำหยดหรือรั่ว","k":"ok"},
  {"t":"เสียงคอมเพรสเซอร์และพัดลมปกติ","k":"ok"},
  {"t":"แผ่นกรองไม่อุดตัน (ดูด้วยตา)","k":"ok"}]'::jsonb),
('hoist', 'เครน / Hoist', '[
  {"t":"ปุ่มกดทำงานครบทุกทิศทาง และ Emergency Stop ตัดได้","k":"ok"},
  {"t":"Limit switch บน–ล่าง ตัดการทำงานได้","k":"ok"},
  {"t":"ลวดสลิง / โซ่ ไม่ขาด ไม่บิดงอ ไม่เป็นสนิม","k":"ok"},
  {"t":"ตะขอและสลักกันหลุด (Safety latch) ปกติ","k":"ok"},
  {"t":"เบรกหยุดได้ทันที ไม่ไหลลง","k":"ok"},
  {"t":"ป้ายพิกัดยก (SWL) และสติกเกอร์ Load test ยังไม่หมดอายุ","k":"ok"}]'::jsonb)
on conflict (id) do nothing;

-- ---------- ตรวจก่อนใช้งานผ่าน QR โดยไม่ต้อง Login (ผู้ช่วยที่ไม่มีบัญชี) ----------
-- QR ที่ติดเครื่องมีรหัสลับประจำเครื่อง · ใช้ได้แค่ "ดูแบบฟอร์ม" และ "บันทึกผลตรวจของเครื่องนั้น วันละครั้ง"
-- อ่านหรือแก้ข้อมูลอื่นไม่ได้ · ถ้า QR หลุดออกไป ผู้ดูแลระบบออกรหัสใหม่ได้ (QR เดิมใช้ไม่ได้ทันที)
create table if not exists public.machine_check_keys (
  machine_no  text primary key references public.machines(machine_no) on delete cascade on update cascade,
  key         text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at  timestamptz not null default now()
);
insert into public.machine_check_keys(machine_no) select machine_no from public.machines on conflict do nothing;
create or replace function public.machine_check_key_new() returns trigger
language plpgsql security definer set search_path = public as $$
begin insert into public.machine_check_keys(machine_no) values (new.machine_no) on conflict do nothing; return new; end $$;
drop trigger if exists machine_check_key_new on public.machines;
create trigger machine_check_key_new after insert on public.machines for each row execute function public.machine_check_key_new();
alter table public.machine_check_keys enable row level security;
drop policy if exists ck_key_read on public.machine_check_keys;
create policy ck_key_read on public.machine_check_keys for select to authenticated using (public.cur_admin());   -- ผู้ดูแลระบบใช้พิมพ์ QR
revoke all on public.machine_check_keys from anon, authenticated;
grant select on public.machine_check_keys to authenticated;

-- หัวข้อที่ตั้งความถี่ไว้ ("f":"w" สัปดาห์ละครั้ง · "f":"m" เดือนละครั้ง) ต้องตรวจในรอบนี้ไหม
-- = ยังไม่มีผลตรวจของหัวข้อนี้ที่เครื่องนี้ ตั้งแต่วันจันทร์ / วันที่ 1 ของรอบนี้ (เวลาไทย)
create or replace function public.ck_due(p_machine text, p_item jsonb) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Bangkok')::date; f text := coalesce(p_item->>'f', '');
begin
  if f not in ('w', 'm') then return true; end if;
  return not exists (select 1 from public.checklist_runs
    where machine_no = p_machine and run_date >= (case f when 'm' then date_trunc('month', d) else date_trunc('week', d) end)::date
      and results @> jsonb_build_array(jsonb_build_object('t', p_item->>'t')));
end $$;
revoke execute on function public.ck_due(text, jsonb) from public, anon;
grant execute on function public.ck_due(text, jsonb) to authenticated;

-- แบบฟอร์มของเครื่องจาก QR (ไม่เปิดเผยอีเมลหรือข้อมูลอื่น)
create or replace function public.qr_check_form(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m record; t record; r record; i record;
begin
  select x.* into m from public.machine_check_keys k join public.machines x on x.machine_no = k.machine_no where k.key = p_key and length(p_key) >= 20;
  if not found then return jsonb_build_object('error', 'QR นี้ใช้ไม่ได้แล้ว ขอ QR ใหม่จากผู้ดูแลระบบ'); end if;
  if m.status = 'Inactive' then return jsonb_build_object('error', 'เครื่อง ' || m.machine_no || ' ยกเลิกใช้งานแล้ว'); end if;
  select * into t from public.checklist_templates where id = m.checklist_template;
  select c.created_at, c.ng_count, coalesce(c.checker_name, u.full_name, 'ผู้ใช้ในระบบ') as who into r
    from public.checklist_runs c left join public.app_users u on u.email = c.actor
   where c.machine_no = m.machine_no and c.run_date = (now() at time zone 'Asia/Bangkok')::date;
  select c.created_at, coalesce(c.checker_name, u.full_name, 'ผู้ใช้ในระบบ') as who into i
    from public.checklist_idle c left join public.app_users u on u.email = c.actor
   where c.machine_no = m.machine_no and c.run_date = (now() at time zone 'Asia/Bangkok')::date;
  return jsonb_build_object('idle', case when i.created_at is null then null else jsonb_build_object('by', i.who, 'at', i.created_at) end, 'can_idle', true, 'machine_no', m.machine_no, 'machine_name', m.machine_name, 'location', m.location, 'cal_ban', public.cal_banned(m.machine_no), 'guides', public.guides_for(m.machine_no), 'state', public.machine_state(m.machine_no), 'docs', public.docs_names(m.machine_no), 'bookings', public.bookings_today(m.machine_no), 'reports', public.qr_reports_for(m.machine_no),
    'template', case when t.id is null then null else jsonb_build_object('name', t.name, 'items',
      (select coalesce(jsonb_agg(e || jsonb_build_object('due', public.ck_due(m.machine_no, e)) order by o), '[]'::jsonb) from jsonb_array_elements(t.items) with ordinality x(e, o))) end,
    'done', case when r.created_at is null then null else jsonb_build_object('by', r.who, 'at', r.created_at, 'ng', r.ng_count) end);
end $$;

-- บันทึกผลตรวจจาก QR · ฐานข้อมูลคิดผล OK/NG ของข้อที่เป็นตัวเลขเอง ตามเกณฑ์ในแบบฟอร์ม
create or replace function public.qr_check_submit(p_key text, p_name text, p_answers jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m record; t record; it jsonb; a jsonb; res jsonb := '[]'::jsonb; e jsonb; v numeric; ok boolean; n int; i int; nm text := btrim(coalesce(p_name, ''));
begin
  select x.* into m from public.machine_check_keys k join public.machines x on x.machine_no = k.machine_no where k.key = p_key and length(p_key) >= 20;
  if not found then raise exception 'QR นี้ใช้ไม่ได้แล้ว ขอ QR ใหม่จากผู้ดูแลระบบ'; end if;
  select * into t from public.checklist_templates where id = m.checklist_template;
  if t.id is null then raise exception 'เครื่อง % ยังไม่มีแบบฟอร์มตรวจ', m.machine_no; end if;
  if length(nm) < 2 or length(nm) > 60 then raise exception 'กรอกชื่อผู้ตรวจ (2–60 ตัวอักษร)'; end if;
  n := jsonb_array_length(t.items);
  if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers) <> n then raise exception 'ผลตรวจไม่ครบทุกข้อ'; end if;
  for i in 0 .. n - 1 loop
    it := t.items -> i; a := p_answers -> i;
    if not public.ck_due(m.machine_no, it) then continue; end if;   -- หัวข้อสัปดาห์ละ / เดือนละครั้งที่ตรวจไปแล้วในรอบนี้
    if it->>'k' = 'num' then
      begin v := (a->>'v')::numeric; exception when others then v := null; end;
      if v is null then raise exception 'ข้อ % ต้องกรอกค่าที่วัดได้', i + 1; end if;
      ok := (it->'min' is null or jsonb_typeof(it->'min') = 'null' or v >= (it->>'min')::numeric) and (it->'max' is null or jsonb_typeof(it->'max') = 'null' or v <= (it->>'max')::numeric);
      e := jsonb_build_object('t', it->>'t', 'k', 'num', 'ok', ok, 'v', v, 'u', coalesce(it->>'u', ''), 'min', it->'min', 'max', it->'max');
    else
      if jsonb_typeof(a->'ok') is distinct from 'boolean' then raise exception 'ข้อ % ยังไม่ได้เลือก OK / NG', i + 1; end if;
      ok := (a->>'ok')::boolean;
      e := jsonb_build_object('t', it->>'t', 'k', 'ok', 'ok', ok);
    end if;
    if it->>'f' in ('w', 'm') then e := e || jsonb_build_object('f', it->>'f'); end if;
    if not ok then e := e || jsonb_build_object('note', nullif(left(btrim(coalesce(a->>'note', '')), 200), '')); end if;
    res := res || jsonb_build_array(e);
  end loop;
  if jsonb_array_length(res) = 0 then raise exception 'รอบนี้ตรวจครบทุกหัวข้อแล้ว'; end if;
  perform set_config('capd.qr_check', m.machine_no, true);
  insert into public.checklist_runs(machine_no, template_id, template_name, results, note, checker_name)
  values (m.machine_no, t.id, t.name, res, nullif(left(btrim(coalesce(p_note, '')), 500), ''), nm) returning ng_count into n;
  perform set_config('capd.qr_check', '', true);
  return jsonb_build_object('ng', n);
end $$;

-- แจ้ง "วันนี้ไม่ใช้เครื่อง" จาก QR
create or replace function public.qr_check_idle(p_key text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare no text; nm text := btrim(coalesce(p_name, ''));
begin
  select machine_no into no from public.machine_check_keys where key = p_key and length(p_key) >= 20;
  if no is null then raise exception 'QR นี้ใช้ไม่ได้แล้ว ขอ QR ใหม่จากผู้ดูแลระบบ'; end if;
  if length(nm) < 2 or length(nm) > 60 then raise exception 'กรอกชื่อผู้แจ้ง (2–60 ตัวอักษร)'; end if;
  perform set_config('capd.qr_check', no, true);
  insert into public.checklist_idle(machine_no, checker_name) values (no, nm);
  perform set_config('capd.qr_check', '', true);
end $$;
revoke execute on function public.qr_check_idle(text, text) from public;
grant execute on function public.qr_check_idle(text, text) to anon, authenticated;

-- ผู้ดูแลระบบออกรหัส QR ใหม่ (QR เดิมของเครื่องนั้นใช้ไม่ได้ทันที)
create or replace function public.qr_check_reset(p_machine text) returns text
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not public.cur_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  insert into public.machine_check_keys(machine_no) values (p_machine)
  on conflict (machine_no) do update set key = replace(gen_random_uuid()::text, '-', ''), created_at = now()
  returning key into k;
  return k;
end $$;
revoke execute on function public.qr_check_form(text), public.qr_check_submit(text, text, jsonb, text), public.qr_check_reset(text) from public;
grant execute on function public.qr_check_form(text), public.qr_check_submit(text, text, jsonb, text) to anon, authenticated;
grant execute on function public.qr_check_reset(text) to authenticated;

-- ===== 085 เครื่องจักร: Priority High / Medium / Low · เปลี่ยน Machine number · วันหมดอายุเอกสาร =====

-- Priority ในทะเบียนเครื่องใช้ระดับเดียวกับความเร่งด่วน · แปลงค่าเดิมครั้งเดียว (Critical → High, High → Medium, Normal → Low)
do $$ begin
  if not exists (select 1 from public.app_settings where key = 'machine_priority_hml') then
    update public.machines set priority = case priority when 'Critical' then 'High' when 'High' then 'Medium' when 'Normal' then 'Low' else priority end;
    insert into public.app_settings(key, value) values ('machine_priority_hml', 'done');
  end if;
end $$;
alter table public.machines alter column priority set default 'Low';

-- เลขเครื่องเดิม (สติกเกอร์ QR เก่ายังสแกนเจอ)
alter table public.machines add column if not exists former_nos text[] not null default '{}';

-- เอกสารที่มีวันหมดอายุ เช่น ใบ Certificate
alter table public.documents add column if not exists valid_until date;

-- เปลี่ยน Machine number: ใบงาน เอกสาร รูป ผลตรวจ อะไหล่ Vendor ย้ายตามในครั้งเดียว · เฉพาะผู้ดูแลระบบ
create or replace function public.rename_machine(p_old text, p_new text) returns text
language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(p_new, ''));
begin
  if not public.cur_admin() then raise exception 'เฉพาะผู้ดูแลระบบ'; end if;
  if n = '' or length(n) > 40 then raise exception 'Machine number ต้องมี 1–40 ตัวอักษร'; end if;
  if n = p_old then return n; end if;
  if not exists (select 1 from public.machines where machine_no = p_old) then raise exception 'ไม่พบเครื่อง %', p_old; end if;
  if exists (select 1 from public.machines where machine_no = n) then raise exception 'มีเครื่อง % อยู่แล้ว', n; end if;
  perform set_config('capd.rename', '1', true);
  update public.machines set former_nos = array_remove(former_nos, n) where n = any(former_nos);
  update public.machines set machine_no = n, former_nos = array_remove(former_nos, p_old) || p_old, updated_at = now() where machine_no = p_old;
  update public.spare_parts set machines = array_replace(machines, p_old, n) where p_old = any(machines);
  update public.vendors set machines = array_replace(machines, p_old, n) where p_old = any(machines);
  update public.contracts set machines = array_replace(machines, p_old, n) where p_old = any(machines);
  update public.fix_guides set machines = array_replace(machines, p_old, n) where p_old = any(machines);
  perform set_config('capd.rename', '', true);
  return n;
end $$;
revoke execute on function public.rename_machine(text, text) from public, anon;
grant execute on function public.rename_machine(text, text) to authenticated;

-- ===== 086 เอกสาร: เลขที่ + Revision · ฉบับเก่า · ผู้ใช้เครื่องเปิด WI / คู่มือได้ =====
alter table public.documents
  add column if not exists doc_no      text,                  -- เลขที่เอกสาร เช่น WI-XX-001
  add column if not exists rev         text,
  add column if not exists replaces    bigint references public.documents(id) on delete set null,   -- ฉบับที่ถูกแทน
  add column if not exists replaced_by bigint references public.documents(id) on delete set null;   -- ว่าง = ฉบับล่าสุด (ลบฉบับใหม่ ฉบับก่อนหน้ากลับมาเป็นล่าสุด)

create or replace function public.document_rev() returns trigger
language plpgsql security definer set search_path = public as $$
declare o record;
begin
  if tg_op = 'INSERT' then
    new.replaced_by := null;
    if new.replaces is not null then
      select * into o from public.documents where id = new.replaces for update;
      if o.id is null then raise exception 'ไม่พบเอกสารฉบับเดิม'; end if;
      if o.replaced_by is not null then raise exception 'เอกสารนี้มีฉบับใหม่กว่าแล้ว · รีเฟรชแล้วลองอีกครั้ง'; end if;
      if btrim(coalesce(new.rev, '')) = '' or new.rev is not distinct from o.rev then raise exception 'ใส่ Revision ใหม่ (ฉบับเดิม Rev. %)', coalesce(o.rev, '-'); end if;
    end if;
  elsif pg_trigger_depth() = 1 then new.replaces := old.replaces; new.replaced_by := old.replaced_by; end if;
  return new;
end $$;
drop trigger if exists document_rev on public.documents;
create trigger document_rev before insert or update on public.documents for each row execute function public.document_rev();
create or replace function public.document_rev_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin update public.documents set replaced_by = new.id where id = new.replaces; return null; end $$;
drop trigger if exists document_rev_link on public.documents;
create trigger document_rev_link after insert on public.documents for each row when (new.replaces is not null) execute function public.document_rev_link();

-- ผู้ใช้เครื่องเปิดได้เฉพาะเอกสารใช้งานของเครื่อง ฉบับล่าสุด ที่ไม่จำกัดสิทธิ์
create or replace function public.doc_for_op(d public.documents) returns boolean
language sql immutable as $$ select d.machine_no is not null and not d.restricted and d.replaced_by is null and d.kind in ('SOP/WI','คู่มือ PDF','วิดีโอ','วิธีแก้ปัญหาเบื้องต้น') $$;
drop policy if exists docs_read_op on public.documents;
create policy docs_read_op on public.documents for select to authenticated using (public.cur_any() and public.doc_for_op(documents));
create or replace function public.doc_file_op(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.cur_any(), false) and exists (select 1 from public.documents d where d.file_path = p_name and public.doc_for_op(d))
$$;
revoke execute on function public.doc_file_op(text) from public;
grant execute on function public.doc_file_op(text) to anon, authenticated;
drop policy if exists "docs read op" on storage.objects;
create policy "docs read op" on storage.objects for select to authenticated using (bucket_id = 'documents' and public.doc_file_op(name));

-- หน้า QR ที่ไม่ต้อง Login: เห็นแค่ชื่อเอกสาร เปิดไฟล์ไม่ได้
create or replace function public.docs_names(p_machine text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('title', d.title, 'doc_no', d.doc_no, 'rev', d.rev) order by d.kind, d.title), '[]'::jsonb) from public.documents d where d.machine_no = p_machine and public.doc_for_op(d)
$$;
revoke execute on function public.docs_names(text) from public, anon, authenticated;

-- ===== 087 cal results: ผลสอบเทียบ (ค่าที่วัดได้ เทียบเกณฑ์ → ผ่าน / จำกัดการใช้ / ไม่ผ่าน = ห้ามใช้) =====
create table if not exists public.cal_results (
  id          bigint generated always as identity primary key,
  machine_no  text not null references public.machines(machine_no) on update cascade on delete cascade,
  request_id  text unique references public.requests(id) on delete set null,   -- ใบงาน CAL (ว่าง = บันทึกจากหน้าเครื่อง)
  cal_date    date not null,
  cert_no     text,
  lab         text,
  points      jsonb not null default '[]'::jsonb,   -- [{"t","u","ref","read","tol","tk":"abs"|"pct","unc","err","ok"}]
  ng_count    int not null default 0,
  verdict     text not null check (verdict in ('pass','limited','fail')),
  note        text,
  files       jsonb not null default '[]'::jsonb,   -- ใบ Certificate [{kind,name,path,by,at}]
  actor       text not null default public.my_email(),
  created_at  timestamptz not null default now()
);
create index if not exists cal_results_machine on public.cal_results(machine_no, cal_date desc, id desc);

-- ผลของแต่ละจุด ผู้บันทึก และจำนวนจุดที่ไม่ผ่าน คิดในฐานข้อมูลเสมอ
create or replace function public.cal_result_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare e jsonb; o jsonb := '[]'::jsonb; r numeric; v numeric; tl numeric; u numeric; er numeric; good boolean; i int := 0; n int := 0;
  sys boolean := coalesce(current_setting('capd.cal_job', true), '') = '1';
begin
  if not sys then new.request_id := null; end if;
  new.actor := public.my_email(); new.created_at := now();
  new.cert_no := nullif(btrim(coalesce(new.cert_no, '')), ''); new.lab := nullif(btrim(coalesce(new.lab, '')), ''); new.note := nullif(btrim(coalesce(new.note, '')), '');
  new.files := coalesce(new.files, '[]'::jsonb);
  if new.cal_date is null then raise exception 'กรอกวันที่สอบเทียบ'; end if;
  if new.cal_date > (now() at time zone 'Asia/Bangkok')::date then raise exception 'วันที่สอบเทียบเป็นวันในอนาคตไม่ได้'; end if;
  if jsonb_typeof(coalesce(new.points, '[]'::jsonb)) <> 'array' then raise exception 'รูปแบบจุดสอบเทียบไม่ถูกต้อง'; end if;
  for e in select x from jsonb_array_elements(coalesce(new.points, '[]'::jsonb)) x loop
    i := i + 1;
    begin
      r := (e->>'ref')::numeric; v := (e->>'read')::numeric; tl := (e->>'tol')::numeric; u := (e->>'unc')::numeric;
    exception when others then raise exception 'จุดที่ % ต้องกรอกเป็นตัวเลข', i; end;
    if coalesce(btrim(e->>'t'), '') = '' or r is null or v is null or tl is null then raise exception 'จุดที่ % กรอกไม่ครบ (รายการ ค่ามาตรฐาน ค่าที่อ่านได้ เกณฑ์)', i; end if;
    if tl < 0 or u < 0 then raise exception 'จุดที่ % เกณฑ์และค่าความไม่แน่นอนต้องไม่ติดลบ', i; end if;
    er := v - r;
    good := abs(er) <= case when e->>'tk' = 'pct' then abs(r) * tl / 100 else tl end;
    if not good then n := n + 1; end if;
    o := o || jsonb_build_array(jsonb_build_object('t', left(btrim(e->>'t'), 120), 'u', left(coalesce(e->>'u', ''), 20), 'ref', r, 'read', v, 'tol', tl,
      'tk', case when e->>'tk' = 'pct' then 'pct' else 'abs' end, 'unc', u, 'err', er, 'ok', good));
  end loop;
  new.points := o; new.ng_count := n;
  if new.verdict = 'pass' and n > 0 then raise exception 'มีจุดที่ไม่ผ่านเกณฑ์ % จุด สรุปว่า "ผ่าน" ไม่ได้', n; end if;
  if new.verdict = 'limited' and new.note is null then raise exception 'ระบุช่วงหรือเงื่อนไขที่ใช้งานได้'; end if;
  if new.verdict = 'fail' and n = 0 and new.note is null then raise exception 'ระบุเหตุผลที่ไม่ผ่าน'; end if;
  return new;
end $$;
drop trigger if exists cal_result_guard on public.cal_results;
create trigger cal_result_guard before insert on public.cal_results for each row execute function public.cal_result_guard();

-- รอบ CAL ถัดไปนับจากวันที่สอบเทียบจริงตามใบ Certificate · ผลย้อนหลังที่เก่ากว่าไม่เปลี่ยนแผน
create or replace function public.cal_result_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.machines set cal_last_date = new.cal_date
   where machine_no = new.machine_no and coalesce(cal_interval_month, 0) > 0
     and (new.request_id is not null or cal_last_date is null or cal_last_date < new.cal_date);
  return new;
end $$;
drop trigger if exists cal_result_plan on public.cal_results;
create trigger cal_result_plan after insert on public.cal_results for each row execute function public.cal_result_plan();

-- ปิดใบงาน CAL พร้อมผลสอบเทียบ: บันทึกในรายการเดียวกัน (ปิดไม่สำเร็จ = ไม่มีผลค้าง)
alter table public.requests add column if not exists cal_result jsonb;
create or replace function public.cal_job_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare d date; last_d date;
begin
  if new.status = 'closed' and old.status <> 'closed' and new.job_type = 'pmcal' and new.pmcal_kind = 'CAL' and new.cal_result is not null then
    begin d := (new.cal_result->>'cal_date')::date; exception when others then d := null; end;
    if d is null then raise exception 'กรอกวันที่สอบเทียบ'; end if;
    select cal_last_date into last_d from public.machines where machine_no = new.machine_no;
    if d <= last_d then raise exception 'วันที่สอบเทียบต้องหลังครั้งก่อน (%)', to_char(last_d, 'DD/MM/YY'); end if;
  end if;
  return new;
end $$;
drop trigger if exists zz_cal_job_check on public.requests;      -- ทำงานหลัง guard_request
create trigger zz_cal_job_check before update on public.requests for each row execute function public.cal_job_check();

create or replace function public.cal_job_save() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' and old.status <> 'closed' and new.job_type = 'pmcal' and new.pmcal_kind = 'CAL' and new.cal_result is not null then
    perform set_config('capd.cal_job', '1', true);
    insert into public.cal_results(machine_no, request_id, cal_date, cert_no, lab, points, verdict, note, files)
    values (new.machine_no, new.id, (new.cal_result->>'cal_date')::date, new.cal_result->>'cert_no', coalesce(nullif(btrim(new.cal_result->>'lab'), ''), new.vendor),
      coalesce(new.cal_result->'points', '[]'::jsonb), new.cal_result->>'verdict', new.cal_result->>'note',
      (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(coalesce(new.attachments, '[]'::jsonb)) x where x->>'kind' = 'cert'));
    perform set_config('capd.cal_job', '', true);
  end if;
  return new;
end $$;
drop trigger if exists pmcal_result_save on public.requests;     -- ทำงานหลัง pmcal_done (เรียงตามชื่อ)
create trigger pmcal_result_save after update on public.requests for each row execute function public.cal_job_save();

-- ผลล่าสุดไม่ผ่าน = ห้ามใช้เครื่อง (คืนวันที่สอบเทียบ · ว่าง = ไม่ห้าม)
create or replace function public.cal_banned(p_machine text) returns date
language sql stable security definer set search_path = public as $$
  select case when verdict = 'fail' then cal_date end from public.cal_results where machine_no = p_machine order by cal_date desc, id desc limit 1
$$;
revoke execute on function public.cal_banned(text) from public, anon, authenticated;

-- สิทธิ์: ทุกคนในระบบดูได้ · บันทึกได้เฉพาะผู้รับผิดชอบเครื่อง Foreman Day และผู้ดูแลระบบ · แก้ไม่ได้ ลบได้เฉพาะผู้ดูแลระบบ
alter table public.cal_results enable row level security;
drop policy if exists cal_res_read on public.cal_results;
drop policy if exists cal_res_insert on public.cal_results;
drop policy if exists cal_res_delete on public.cal_results;
create policy cal_res_read on public.cal_results for select to authenticated using (public.cur_any());
create policy cal_res_insert on public.cal_results for insert to authenticated
  with check (public.cur_member() and (public.can_fd(machine_no) or exists (select 1 from public.machines m where m.machine_no = cal_results.machine_no and m.responsibility = public.my_email())));
create policy cal_res_delete on public.cal_results for delete to authenticated using (public.cur_admin());
revoke all on public.cal_results from anon, authenticated;
grant select, insert, delete on public.cal_results to authenticated;

-- ===== 088 fix guides: คู่มือแก้เองเบื้องต้น (อาการ → วิธีแก้พร้อมรูป / ห้ามแก้เอง) =====
create table if not exists public.fix_guides (
  id             bigint generated always as identity primary key,
  title          text not null,                       -- อาการ
  kind           text not null default 'fix' check (kind in ('fix','stop')),   -- แก้เองได้ / ห้ามแก้เอง
  mtype          text,                                -- ใช้กับประเภทเครื่อง (ว่าง = ทุกประเภท)
  machines       text[] not null default '{}',        -- ใช้กับเครื่องที่เลือก (มีรายการ = ไม่ดู mtype)
  steps          jsonb not null default '[]'::jsonb,  -- [{"t":"ข้อความ","img":"guides/..."}]
  warn           text,                                -- ข้อควรระวัง
  status         text not null default 'draft' check (status in ('draft','published')),
  ok_count       int not null default 0,              -- ทำตามแล้วหาย
  no_count       int not null default 0,              -- ทำตามแล้วไม่หาย
  source_request text references public.requests(id) on delete set null,
  created_by     text not null default public.my_email(),
  created_at     timestamptz not null default now(),
  updated_by     text,
  updated_at     timestamptz not null default now()
);

create or replace function public.can_guide() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.cur_admin() or public.cur_role() = 'foreman_day', false)
$$;

-- เผยแพร่ได้เฉพาะ Foreman Day และผู้ดูแลระบบ · คนอื่นบันทึกได้แค่ร่าง · ตัวนับแก้จากหน้าเว็บไม่ได้
create or replace function public.fix_guide_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if tg_op = 'UPDATE' and (coalesce(current_setting('capd.rename', true), '') = '1' or coalesce(current_setting('capd.guide_vote', true), '') = '1') then return new; end if;
  new.title := btrim(coalesce(new.title, '')); new.warn := nullif(btrim(coalesce(new.warn, '')), '');
  new.mtype := nullif(btrim(coalesce(new.mtype, '')), ''); new.machines := coalesce(new.machines, '{}');
  if new.title = '' or length(new.title) > 150 then raise exception 'กรอกอาการ (ไม่เกิน 150 ตัวอักษร)'; end if;
  if jsonb_typeof(new.steps) is distinct from 'array' or jsonb_array_length(new.steps) = 0 then raise exception 'ใส่ขั้นตอนอย่างน้อย 1 ข้อ'; end if;
  for x in select e from jsonb_array_elements(new.steps) e loop
    if coalesce(btrim(x->>'t'), '') = '' then raise exception 'ขั้นตอนต้องมีข้อความทุกข้อ'; end if;
    if x->>'img' is not null and x->>'img' not like 'guides/%' then raise exception 'รูปในคู่มือไม่ถูกต้อง'; end if;
  end loop;
  if not public.can_guide() then new.status := 'draft'; end if;
  if tg_op = 'INSERT' then new.created_by := public.my_email(); new.created_at := now(); new.ok_count := 0; new.no_count := 0;
  else new.created_by := old.created_by; new.created_at := old.created_at; new.ok_count := old.ok_count; new.no_count := old.no_count; end if;
  new.updated_by := public.my_email(); new.updated_at := now();
  return new;
end $$;
drop trigger if exists fix_guide_guard on public.fix_guides;
create trigger fix_guide_guard before insert or update on public.fix_guides for each row execute function public.fix_guide_guard();

alter table public.fix_guides enable row level security;
drop policy if exists guide_read on public.fix_guides;
drop policy if exists guide_insert on public.fix_guides;
drop policy if exists guide_update on public.fix_guides;
drop policy if exists guide_delete on public.fix_guides;
create policy guide_read   on public.fix_guides for select to authenticated using (public.cur_member() or (public.cur_any() and status = 'published'));
create policy guide_insert on public.fix_guides for insert to authenticated with check (public.cur_member());
create policy guide_update on public.fix_guides for update to authenticated
  using (public.can_guide() or (public.cur_member() and created_by = public.my_email() and status = 'draft'))
  with check (public.can_guide() or (public.cur_member() and created_by = public.my_email() and status = 'draft'));
create policy guide_delete on public.fix_guides for delete to authenticated
  using (public.can_guide() or (public.cur_member() and created_by = public.my_email() and status = 'draft'));
revoke all on public.fix_guides from anon, authenticated;
grant select, insert, update, delete on public.fix_guides to authenticated;
grant execute on function public.can_guide() to anon, authenticated;

-- คู่มือที่เผยแพร่แล้วของเครื่อง (ใช้ในหน้า QR ที่ไม่ต้อง Login · ไม่ส่งชื่อผู้เขียน)
create or replace function public.guides_for(p_machine text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title, 'kind', g.kind, 'steps', g.steps, 'warn', g.warn, 'status', g.status) order by g.kind, g.title), '[]'::jsonb)
    from public.fix_guides g join public.machines m on m.machine_no = p_machine
   where g.status = 'published' and case when cardinality(g.machines) > 0 then m.machine_no = any(g.machines) else g.mtype is null or g.mtype = m.machine_type end
$$;
revoke execute on function public.guides_for(text) from public, anon, authenticated;

-- ผลหลังทำตามคู่มือ: หาย / ไม่หาย (ผู้ใช้ในระบบ หรือผู้ที่สแกน QR ของเครื่องที่คู่มือนี้ใช้ได้)
create or replace function public.guide_vote(p_id bigint, p_ok boolean, p_key text default null) returns void
language plpgsql security definer set search_path = public as $$
declare mno text;
begin
  if not coalesce(public.cur_any(), false) then
    select machine_no into mno from public.machine_check_keys where key = p_key and length(p_key) >= 20;
    if mno is null or not public.guides_for(mno) @> jsonb_build_array(jsonb_build_object('id', p_id)) then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  end if;
  perform set_config('capd.guide_vote', '1', true);
  update public.fix_guides set ok_count = ok_count + case when p_ok then 1 else 0 end, no_count = no_count + case when p_ok then 0 else 1 end where id = p_id and status = 'published';
  perform set_config('capd.guide_vote', '', true);
end $$;
revoke execute on function public.guide_vote(bigint, boolean, text) from public;
grant execute on function public.guide_vote(bigint, boolean, text) to anon, authenticated;

-- รูปในคู่มือ: ผู้ที่ไม่มีบัญชีดูได้เมื่อเปิดจาก QR ของเครื่อง (หน้าเว็บส่งรหัส QR มาใน header) และเฉพาะรูปในคู่มือของเครื่องนั้น
create or replace function public.qr_guide_photo(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare k text; mno text;
begin
  begin k := current_setting('request.headers', true)::json->>'x-capd-qr'; exception when others then return false; end;
  if k is null or length(k) < 20 then return false; end if;
  select machine_no into mno from public.machine_check_keys where key = k;
  return mno is not null and exists (select 1 from jsonb_array_elements(public.guides_for(mno)) g, jsonb_array_elements(g->'steps') s where s->>'img' = p_name);
end $$;
revoke execute on function public.qr_guide_photo(text) from public;
grant execute on function public.qr_guide_photo(text) to anon, authenticated;
drop policy if exists "guide photos qr" on storage.objects;
create policy "guide photos qr" on storage.objects for select to anon using (bucket_id = 'request-photos' and name like 'guides/%' and public.qr_guide_photo(name));
drop policy if exists "guide photos read" on storage.objects;
create policy "guide photos read" on storage.objects for select to authenticated using (bucket_id = 'request-photos' and name like 'guides/%' and public.cur_any());

-- ===== 0895 ใครใช้เครื่องไหนได้: รายชื่อผู้ใช้เครื่อง (มีหรือไม่มีบัญชีก็ได้) + เครื่องที่ใช้ได้ =====
create table if not exists public.crew (
  id         bigint generated always as identity primary key,
  name       text not null check (btrim(name) <> '' and length(name) <= 80),
  shift      text check (shift in ('A','B','C','D')),
  email      text,                                            -- ผูกกับบัญชีในระบบ (ถ้ามี)
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists crew_email_uq on public.crew(lower(email)) where email is not null;
create table if not exists public.crew_skills (
  crew_id    bigint not null references public.crew(id) on delete cascade,
  machine_no text not null references public.machines(machine_no) on update cascade on delete cascade,
  level      text not null check (level in ('ok','train')),   -- ใช้ได้ / กำลังฝึก
  set_by     text not null default public.my_email(),
  set_at     timestamptz not null default now(),
  primary key (crew_id, machine_no)
);
create index if not exists crew_skills_m on public.crew_skills(machine_no);

-- พนักงาน (มาจากผู้ใช้และสิทธิ์ · กะ A–D) / ผู้ช่วย (พิมพ์ชื่อเอง · กะ A–B)
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'crew' and column_name = 'kind') then
    alter table public.crew add column kind text not null default 'helper' check (kind in ('staff','helper'));
    update public.crew set kind = 'staff' where email is not null;
  end if;
  -- Skill matrix 4 ระดับ: 1 ทำได้เมื่อมีผู้แนะนำ · 2 ทำงานทั่วไปได้เอง · 3 รับมือสถานการณ์ซับซ้อน · 4 ถ่ายทอดและปรับปรุงงาน
  -- level (ของเดิม) คงไว้ให้ตรงกัน: ระดับ 1 = train · ระดับ 2 ขึ้นไป = ok
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'crew_skills' and column_name = 'lv') then
    alter table public.crew_skills add column lv smallint check (lv between 1 and 4);
    update public.crew_skills set lv = case level when 'train' then 1 else 2 end;
    alter table public.crew_skills alter column lv set not null;
  end if;
end $$;
create or replace function public.crew_lv(p text) returns smallint
language plpgsql immutable set search_path = public as $$
begin
  if p in ('1','2','3','4') then return p::smallint; elsif p = 'ok' then return 2; elsif p = 'train' then return 1; end if;
  raise exception 'ระดับต้องเป็น 1–4';
end $$;

-- เครื่องที่ไม่ต้องประเมินทักษะ (ยังแจ้งซ่อม PM และ QR ได้ตามปกติ · ผลประเมินเดิมไม่ถูกลบ)
create table if not exists public.crew_skip (
  machine_no text primary key references public.machines(machine_no) on update cascade on delete cascade
);
-- งานอื่นที่ไม่ใช่เครื่องจักร เช่น ขับโฟล์คลิฟท์ · ในหน้าเว็บและฟังก์ชันอ้างด้วย 'task:<id>'
create table if not exists public.crew_tasks (
  id         bigint generated always as identity primary key,
  name       text not null check (btrim(name) <> '' and length(name) <= 80),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
-- ใช้ประเมินกลุ่มไหน: พนักงาน (staff) / ผู้ช่วย (helper) · เครื่องที่ไม่มีแถวใน crew_skip = ใช้ทั้งสองกลุ่ม · ไม่ใช้ทั้งคู่ = ซ่อน
alter table public.crew_skip add column if not exists staff boolean not null default false;
alter table public.crew_skip add column if not exists helper boolean not null default false;
alter table public.crew_tasks add column if not exists staff boolean not null default true;
alter table public.crew_tasks add column if not exists helper boolean not null default true;
create unique index if not exists crew_tasks_name on public.crew_tasks(lower(btrim(name)));
create table if not exists public.crew_task_skills (
  crew_id bigint not null references public.crew(id) on delete cascade,
  task_id bigint not null references public.crew_tasks(id) on delete cascade,
  lv      smallint not null check (lv between 1 and 4),
  set_by  text not null default public.my_email(),
  set_at  timestamptz not null default now(),
  primary key (crew_id, task_id)
);

-- พนักงานตามรายชื่อในผู้ใช้และสิทธิ์ (ไม่รวมบทบาท Manager และ Admin ที่ทำ SAP/PO)
create or replace function public.crew_add_staff(p_email text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- เคยพิมพ์ชื่อไว้เองแบบไม่มีบัญชี: ผูกกับบัญชี ผลประเมินเดิมอยู่ครบ
  update public.crew set email = p_email, kind = 'staff' where id = (select id from public.crew where email is null and active and lower(btrim(name)) = lower(p_name) order by id limit 1);
  if not found then insert into public.crew(name, email, kind) values (p_name, p_email, 'staff'); end if;
end $$;
revoke execute on function public.crew_add_staff(text, text) from public, anon, authenticated;
create or replace function public.crew_sync_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if tg_op = 'DELETE' then update public.crew set active = false where lower(email) = old.email; return old; end if;
  nm := left(coalesce(nullif(btrim(new.full_name), ''), split_part(new.email, '@', 1)), 80);
  if tg_op = 'UPDATE' then
    update public.crew set name = nm, email = new.email, active = case when new.active is distinct from old.active then new.active else active end where lower(email) = old.email;
    if found then return new; end if;
  end if;
  if new.role in ('manager','admin') or not new.active then return new; end if;
  if exists (select 1 from public.crew where lower(email) = new.email) then update public.crew set name = nm, active = true where lower(email) = new.email; return new; end if;
  perform public.crew_add_staff(new.email, nm);
  return new;
end $$;
revoke execute on function public.crew_sync_user() from public, anon, authenticated;
drop trigger if exists crew_sync_user on public.app_users;
create trigger crew_sync_user after insert or delete or update of email, full_name, active, role on public.app_users for each row execute function public.crew_sync_user();
do $$ declare u record; begin
  for u in select email, left(coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1)), 80) nm from public.app_users where active and role not in ('manager','admin') and not exists (select 1 from public.crew c where lower(c.email) = app_users.email) loop
    perform public.crew_add_staff(u.email, u.nm);
  end loop;
end $$;

create or replace function public.can_crew() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(public.cur_admin() or public.cur_role() in ('foreman_day','foreman_shift'), false) $$;
grant execute on function public.can_crew() to anon, authenticated;

create or replace function public.crew_shift_ok(p_kind text, p_shift text) returns boolean
language sql immutable as $$ select p_shift is null or p_shift in ('A','B') or (p_kind = 'staff' and p_shift in ('C','D')) $$;

-- บันทึกระดับ 1 ช่อง (เครื่องจักร หรือ task:<id>) · ระดับเท่าเดิมไม่เปลี่ยนผู้ประเมินและวันที่ ยกเว้น p_touch
create or replace function public.crew_put(p_crew bigint, p_key text, p_lv smallint, p_touch boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare t bigint := substring(p_key from '^task:([0-9]+)$')::bigint;
begin
  if t is not null then
    insert into public.crew_task_skills(crew_id, task_id, lv) values (p_crew, t, p_lv)
      on conflict (crew_id, task_id) do update set lv = excluded.lv, set_by = excluded.set_by, set_at = now() where p_touch or crew_task_skills.lv <> excluded.lv;
  else
    insert into public.crew_skills(crew_id, machine_no, lv, level) values (p_crew, p_key, p_lv, case p_lv when 1 then 'train' else 'ok' end)
      on conflict (crew_id, machine_no) do update set lv = excluded.lv, level = excluded.level, set_by = excluded.set_by, set_at = now() where p_touch or crew_skills.lv <> excluded.lv;
  end if;
end $$;
revoke execute on function public.crew_put(bigint, text, smallint, boolean) from public, anon, authenticated;

-- เพิ่มผู้ช่วยหลายคนพร้อมกัน (names) หรือแก้ 1 คน (id) พร้อมระดับของแต่ละเครื่อง [{m, l}]
create or replace function public.crew_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cid bigint := (p->>'id')::bigint; nm text; ids bigint[] := '{}'; sh text := nullif(p->>'shift', ''); c public.crew;
begin
  if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  if cid is not null then
    select * into c from public.crew where id = cid for update;
    if not found then raise exception 'ไม่พบรายชื่อนี้'; end if;
    if sh is distinct from c.shift and not public.crew_shift_ok(c.kind, sh) then raise exception 'ผู้ช่วยมีเฉพาะกะ A และ B'; end if;
    -- ชื่อพนักงานแก้ที่ผู้ใช้และสิทธิ์
    update public.crew set name = case when kind = 'staff' then name else btrim(p->>'name') end, shift = sh, active = coalesce((p->>'active')::boolean, true) where id = cid;
    ids := array[cid];
  else
    if not public.crew_shift_ok('helper', sh) then raise exception 'ผู้ช่วยมีเฉพาะกะ A และ B'; end if;
    for nm in select btrim(v) from jsonb_array_elements_text(p->'names') v where btrim(v) <> '' loop
      if exists (select 1 from public.crew where active and lower(name) = lower(nm)) then raise exception 'มีชื่อ % อยู่แล้ว', nm; end if;
      insert into public.crew(name, shift, kind) values (nm, sh, 'helper') returning id into cid; ids := ids || cid;
    end loop;
    if cardinality(ids) = 0 then raise exception 'ใส่ชื่ออย่างน้อย 1 คน'; end if;
  end if;
  -- keys = ช่องที่แสดงในฟอร์ม: ลบเฉพาะช่องที่เห็นแล้วเว้นว่าง (เครื่องที่ซ่อนไว้ผลเดิมอยู่ครบ)
  delete from public.crew_skills s where s.crew_id = any(ids) and (p->'keys' is null or p->'keys' ? s.machine_no) and not exists (select 1 from jsonb_array_elements(p->'skills') x where x->>'m' = s.machine_no);
  delete from public.crew_task_skills s where s.crew_id = any(ids) and p->'keys' ? ('task:' || s.task_id) and not exists (select 1 from jsonb_array_elements(p->'skills') x where x->>'m' = 'task:' || s.task_id);
  perform public.crew_put(i, x->>'m', public.crew_lv(x->>'l')) from unnest(ids) i, jsonb_array_elements(p->'skills') x;
end $$;
-- แก้จากหน้าเครื่อง: ใครใช้เครื่องนี้ได้ [{c, l}]
create or replace function public.crew_machine_save(p_machine text, p_skills jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  if p_machine like 'task:%' then
    delete from public.crew_task_skills s using public.crew c where c.id = s.crew_id and c.active and 'task:' || s.task_id = p_machine and not exists (select 1 from jsonb_array_elements(p_skills) x where (x->>'c')::bigint = s.crew_id);
  else
    delete from public.crew_skills s using public.crew c where c.id = s.crew_id and c.active and s.machine_no = p_machine and not exists (select 1 from jsonb_array_elements(p_skills) x where (x->>'c')::bigint = s.crew_id);
  end if;
  perform public.crew_put((x->>'c')::bigint, p_machine, public.crew_lv(x->>'l')) from jsonb_array_elements(p_skills) x;
end $$;
-- ประเมินทีละช่องในตาราง (0 = ล้างผลประเมิน) · กดระดับเดิมซ้ำ = ยืนยันผลประเมินวันนี้
create or replace function public.crew_rate(p_crew bigint, p_machine text, p_lv int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  if p_lv = 0 then
    delete from public.crew_skills where crew_id = p_crew and machine_no = p_machine;
    delete from public.crew_task_skills where crew_id = p_crew and 'task:' || task_id = p_machine;
    return;
  end if;
  perform public.crew_put(p_crew, p_machine, public.crew_lv(p_lv::text), true);
end $$;
-- จัดกะหลายคนพร้อมกัน [{c, s}]
create or replace function public.crew_shifts_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  if exists (select 1 from jsonb_array_elements(p) x join public.crew c on c.id = (x->>'c')::bigint where not public.crew_shift_ok(c.kind, nullif(x->>'s', ''))) then raise exception 'ผู้ช่วยมีเฉพาะกะ A และ B'; end if;
  update public.crew c set shift = nullif(x->>'s', '') from jsonb_array_elements(p) x where c.id = (x->>'c')::bigint;
end $$;
-- เลือกว่าเครื่องและงานอื่นใช้ประเมินกลุ่มไหน {who: [{m, staff, helper}], tasks: [{id, name, staff, helper}]}
-- (หน้าเว็บรุ่นก่อนส่ง skip: [เลขเครื่อง] และ tasks.active)
create or replace function public.crew_setup_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb; nm text; st boolean; he boolean;
begin
  if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  if p->'who' is not null then
    delete from public.crew_skip k using jsonb_array_elements(p->'who') e where k.machine_no = e->>'m' and (e->>'staff')::boolean and (e->>'helper')::boolean;
    insert into public.crew_skip(machine_no, staff, helper) select m.machine_no, (e->>'staff')::boolean, (e->>'helper')::boolean from jsonb_array_elements(p->'who') e join public.machines m on m.machine_no = e->>'m' where not ((e->>'staff')::boolean and (e->>'helper')::boolean)
      on conflict (machine_no) do update set staff = excluded.staff, helper = excluded.helper;
  elsif p->'skip' is not null then
    delete from public.crew_skip where not p->'skip' ? machine_no;
    insert into public.crew_skip(machine_no) select m.machine_no from public.machines m where p->'skip' ? m.machine_no on conflict (machine_no) do update set staff = false, helper = false;
  end if;
  for x in select e from jsonb_array_elements(coalesce(p->'tasks', '[]')) e loop
    nm := btrim(coalesce(x->>'name', ''));
    if nm = '' or length(nm) > 80 then raise exception 'ชื่องานต้องมี 1–80 ตัวอักษร'; end if;
    if exists (select 1 from public.crew_tasks where lower(btrim(name)) = lower(nm) and id is distinct from (x->>'id')::bigint) then raise exception 'มีงานชื่อ % อยู่แล้ว', nm; end if;
    st := coalesce((x->>'staff')::boolean, true); he := coalesce((x->>'helper')::boolean, true);
    if x->>'id' is null then insert into public.crew_tasks(name, staff, helper, active) values (nm, st, he, st or he);
    elsif x->'staff' is null then update public.crew_tasks set name = nm, active = coalesce((x->>'active')::boolean, true) where id = (x->>'id')::bigint;
    else update public.crew_tasks set name = nm, staff = st, helper = he, active = st or he where id = (x->>'id')::bigint; end if;
  end loop;
end $$;
create or replace function public.crew_task_delete(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if; delete from public.crew_tasks where id = p_id; end $$;
create or replace function public.crew_delete(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  if exists (select 1 from public.crew where id = p_id and kind = 'staff') then raise exception 'พนักงานมาจากผู้ใช้และสิทธิ์ ลบที่นี่ไม่ได้'; end if;
  delete from public.crew where id = p_id; end $$;
revoke execute on function public.crew_save(jsonb), public.crew_machine_save(text, jsonb), public.crew_delete(bigint), public.crew_rate(bigint, text, int), public.crew_shifts_save(jsonb), public.crew_setup_save(jsonb), public.crew_task_delete(bigint) from public;
grant execute on function public.crew_save(jsonb), public.crew_machine_save(text, jsonb), public.crew_delete(bigint), public.crew_rate(bigint, text, int), public.crew_shifts_save(jsonb), public.crew_setup_save(jsonb), public.crew_task_delete(bigint) to anon, authenticated;

alter table public.crew enable row level security;
alter table public.crew_skills enable row level security;
drop policy if exists crew_read on public.crew;
drop policy if exists crew_skills_read on public.crew_skills;
create policy crew_read on public.crew for select to authenticated using (public.cur_any());
create policy crew_skills_read on public.crew_skills for select to authenticated using (public.cur_any());
revoke all on public.crew, public.crew_skills from anon, authenticated;
grant select on public.crew, public.crew_skills to authenticated;
do $$ declare t text; begin
  foreach t in array array['crew_skip','crew_tasks','crew_task_skills'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.cur_any())', t || '_read', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ===== 0896 qr reports: แจ้งซ่อมจาก QR โดยไม่ต้อง Login =====
-- คนที่ไม่มีบัญชีสแกน QR แล้วแจ้งอาการได้ · ยังไม่เป็นใบงาน จนกว่า Foreman จะตรวจแล้วเปิดใบแจ้งซ่อม
create table if not exists public.qr_reports (
  id            bigint generated always as identity primary key,
  machine_no    text not null references public.machines(machine_no) on delete cascade on update cascade,
  reporter_name text not null check (length(reporter_name) between 2 and 60),
  symptom       text not null check (length(symptom) between 3 and 500),
  machine_down  boolean not null default false,
  photos        jsonb not null default '[]',              -- path ใน request-photos (qr-reports/…)
  status        text not null default 'new' check (status in ('new','opened','dismissed')),
  request_id    text references public.requests(id) on delete set null,
  handle_note   text,
  handled_by    text,
  handled_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists qr_reports_machine on public.qr_reports(machine_no, created_at desc);
alter table public.qr_reports enable row level security;
drop policy if exists qr_reports_read on public.qr_reports;
create policy qr_reports_read on public.qr_reports for select to authenticated using (public.cur_member());
-- เขียนได้ผ่านฟังก์ชันด้านล่างเท่านั้น
revoke all on public.qr_reports from anon, authenticated;
grant select on public.qr_reports to authenticated;

-- เรื่องที่แจ้งไว้ของเครื่อง: ที่รอตรวจทั้งหมด + ที่ Foreman ตอบแล้วใน 3 วัน (ไม่เปิดเผยชื่อหรืออีเมล)
create or replace function public.qr_reports_for(p_machine text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', r.created_at, 'symptom', r.symptom, 'down', r.machine_down, 'status', r.status, 'request', r.request_id, 'note', r.handle_note) order by r.created_at desc), '[]'::jsonb)
  from (select * from public.qr_reports where machine_no = p_machine and (status = 'new' or handled_at > now() - interval '3 days') order by created_at desc limit 8) r
$$;
revoke execute on function public.qr_reports_for(text) from public, anon, authenticated;

create or replace function public.qr_report_submit(p_key text, p_name text, p_symptom text, p_down boolean default false, p_photos jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = public as $$
declare m record; nm text := btrim(coalesce(p_name, '')); sy text := btrim(coalesce(p_symptom, '')); ph jsonb := coalesce(p_photos, '[]');
begin
  select x.* into m from public.machine_check_keys k join public.machines x on x.machine_no = k.machine_no where k.key = p_key and length(p_key) >= 20;
  if not found then raise exception 'QR นี้ใช้ไม่ได้แล้ว ขอ QR ใหม่จากผู้ดูแลระบบ'; end if;
  if m.status = 'Inactive' then raise exception 'เครื่อง % ยกเลิกใช้งานแล้ว', m.machine_no; end if;
  if length(nm) < 2 or length(nm) > 60 then raise exception 'กรอกชื่อผู้แจ้ง (2–60 ตัวอักษร)'; end if;
  if length(sy) < 3 or length(sy) > 500 then raise exception 'กรอกอาการที่พบ (3–500 ตัวอักษร)'; end if;
  if jsonb_typeof(ph) <> 'array' or jsonb_array_length(ph) > 3
     or exists (select 1 from jsonb_array_elements(ph) e where jsonb_typeof(e) <> 'string' or e #>> '{}' !~ '^qr-reports/[0-9a-f-]{36}/[A-Za-z0-9_.-]{1,120}$') then
    raise exception 'รูปที่แนบไม่ถูกต้อง (ไม่เกิน 3 รูป)';
  end if;
  perform pg_advisory_xact_lock(hashtext('qr_report:' || m.machine_no));
  -- กดส่งซ้ำ: ไม่สร้างเรื่องใหม่
  if exists (select 1 from public.qr_reports where machine_no = m.machine_no and status = 'new' and reporter_name = nm and symptom = sy) then
    return public.qr_reports_for(m.machine_no);
  end if;
  if (select count(*) from public.qr_reports where machine_no = m.machine_no and status = 'new') >= 5 then
    raise exception 'เครื่องนี้มีเรื่องแจ้งรอ Foreman ตรวจอยู่ 5 เรื่องแล้ว แจ้งหัวหน้างานโดยตรง';
  end if;
  insert into public.qr_reports(machine_no, reporter_name, symptom, machine_down, photos) values (m.machine_no, nm, sy, coalesce(p_down, false), ph);
  return public.qr_reports_for(m.machine_no);
end $$;
revoke execute on function public.qr_report_submit(text, text, text, boolean, jsonb) from public;
grant execute on function public.qr_report_submit(text, text, text, boolean, jsonb) to anon, authenticated;

-- Foreman ตอบเรื่องที่แจ้ง: ผูกกับใบงานที่เปิดแล้ว หรือไม่เปิดใบงานพร้อมเหตุผล
create or replace function public.qr_report_handle(p_id bigint, p_request text default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.qr_reports; nt text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
begin
  if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  select * into r from public.qr_reports where id = p_id for update;
  if not found then raise exception 'ไม่พบเรื่องที่แจ้ง'; end if;
  if r.status <> 'new' then raise exception 'มีคนจัดการเรื่องนี้แล้ว'; end if;
  if p_request is not null then
    if not exists (select 1 from public.requests where id = p_request and machine_no = r.machine_no) then raise exception 'ใบงานไม่ตรงกับเครื่องที่แจ้ง'; end if;
  elsif nt is null then raise exception 'ใส่เหตุผลที่ไม่เปิดใบงาน'; end if;
  update public.qr_reports set status = case when p_request is null then 'dismissed' else 'opened' end, request_id = p_request, handle_note = nt, handled_by = public.my_email(), handled_at = now() where id = p_id;
end $$;
revoke execute on function public.qr_report_handle(bigint, text, text) from public;
grant execute on function public.qr_report_handle(bigint, text, text) to anon, authenticated;   -- ตรวจสิทธิ์ในฟังก์ชัน

-- รูปที่แนบตอนแจ้งจาก QR: อัปโหลดได้เมื่อเปิดจาก QR ที่ใช้ได้ (รหัสอยู่ใน header) และไม่เกิน 60 รูปต่อชั่วโมงทั้งระบบ
create or replace function public.qr_report_photo_ok(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare k text;
begin
  begin k := current_setting('request.headers', true)::json->>'x-capd-qr'; exception when others then return false; end;
  if k is null or length(k) < 20 or p_name !~ '^qr-reports/[0-9a-f-]{36}/[A-Za-z0-9_.-]{1,120}$' then return false; end if;
  if not exists (select 1 from public.machine_check_keys where key = k) then return false; end if;
  return (select count(*) from storage.objects where bucket_id = 'request-photos' and name like 'qr-reports/%' and created_at > now() - interval '1 hour') < 60;
end $$;
revoke execute on function public.qr_report_photo_ok(text) from public;
grant execute on function public.qr_report_photo_ok(text) to anon, authenticated;
drop policy if exists "qr report photos upload" on storage.objects;
create policy "qr report photos upload" on storage.objects for insert to anon with check (bucket_id = 'request-photos' and name like 'qr-reports/%' and public.qr_report_photo_ok(name));

-- ===== 08.97 confirm fix: ผู้แจ้งยืนยันหลังปิดงานว่าเครื่องใช้ได้แล้ว / ยังไม่หาย =====
alter table public.requests add column if not exists confirm text;            -- ok = ใช้ได้แล้ว · bad = ยังไม่หาย
alter table public.requests add column if not exists confirm_at timestamptz;
alter table public.requests add column if not exists confirm_note text;
alter table public.requests add column if not exists redo_of text references public.requests(id) on delete set null;   -- ใบใหม่ที่เปิดต่อจากใบเดิมที่ยังไม่หาย
alter table public.requests drop constraint if exists requests_confirm_check;
alter table public.requests add constraint requests_confirm_check check (confirm in ('ok','bad'));

-- 4 ช่องนี้เปลี่ยนได้ผ่าน confirm_fix เท่านั้น
create or replace function public.confirm_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('capd.confirm', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.confirm := null; new.confirm_at := null; new.confirm_note := null; new.redo_of := null;
  elsif (new.confirm, new.confirm_at, new.confirm_note) is distinct from (old.confirm, old.confirm_at, old.confirm_note)
     or (new.redo_of is distinct from old.redo_of and new.redo_of is not null) then
    raise exception 'ผลยืนยันบันทึกได้โดยผู้แจ้งเท่านั้น';
  end if;
  return new;
end $$;
drop trigger if exists confirm_guard on public.requests;
create trigger confirm_guard before insert or update on public.requests for each row execute function public.confirm_guard();

-- ผู้แจ้งยืนยันได้ครั้งเดียว ภายใน 14 วันหลังปิดงาน · ยังไม่หาย = เปิดใบใหม่ให้ Foreman Day พิจารณาทันที (ใบเดิมคงประวัติไว้)
create or replace function public.confirm_fix(p_id text, p_ok boolean, p_note text default null, p_down boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare q public.requests; me text := public.my_email(); nt text := nullif(left(btrim(coalesce(p_note, '')), 500), ''); nid text;
begin
  if not public.cur_any() then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  if p_ok is null then raise exception 'เลือกผลก่อน'; end if;
  select * into q from public.requests where id = p_id for update;
  if not found or q.reporter is distinct from me then raise exception 'ยืนยันได้เฉพาะผู้แจ้งใบงานนี้'; end if;
  if q.status <> 'closed' or q.job_type in ('pmcal','purchase','self_fix') then raise exception 'ใบงานนี้ไม่ต้องยืนยัน'; end if;
  if q.confirm is not null then raise exception 'ใบงานนี้ยืนยันแล้ว'; end if;
  if q.updated_at < now() - interval '14 days' then raise exception 'เกิน 14 วันหลังปิดงานแล้ว ถ้าเครื่องยังมีปัญหาให้แจ้งซ่อมใหม่'; end if;
  if not p_ok and nt is null then raise exception 'ใส่อาการที่ยังเหลือ'; end if;
  perform set_config('capd.confirm', '1', true);
  perform set_config('capd.system', '1', true);
  update public.requests set confirm = case when p_ok then 'ok' else 'bad' end, confirm_at = now(), confirm_note = nt where id = p_id;
  perform set_config('capd.system', '', true);                       -- ใบใหม่ผ่านกติกาเปิดใบงานตามปกติ
  if not p_ok then
    insert into public.requests(machine_no, reporter, symptom, urgency, machine_down, down_since, status, redo_of)
    values (q.machine_no, me, 'ยังไม่หาย (ต่อจาก ' || q.id || '): ' || nt, q.urgency, coalesce(p_down, false), case when p_down then now() end, 'pending_fd', q.id)
    returning id into nid;
    insert into public.request_logs(request_id, action, actor) values (nid, 'ผู้แจ้งยืนยันว่ายังไม่หาย เปิดใบใหม่ต่อจาก ' || q.id, me);
  end if;
  insert into public.request_logs(request_id, action, actor)
  values (q.id, case when p_ok then 'ผู้แจ้งยืนยันว่าใช้ได้แล้ว' || coalesce(' · ' || nt, '') else 'ผู้แจ้งยืนยันว่ายังไม่หาย · ' || nt || ' · เปิดใบใหม่ ' || nid end, me);
  perform set_config('capd.confirm', '', true);
  return nid;
end $$;
revoke execute on function public.confirm_fix(text, boolean, text, boolean) from public;
grant execute on function public.confirm_fix(text, boolean, text, boolean) to anon, authenticated;

-- ===== 0898 ตารางกะรายเดือน: วันไหนใครมาทำอะไร (หัวข้อแก้ได้ · แต่ละคนลงชื่อตัวเอง · Foreman ลงให้คนอื่นได้) =====
do $$ begin
  if to_regclass('public.duty_tasks') is null then
    create table public.duty_tasks (
      id     bigint generated always as identity primary key,
      name   text not null check (btrim(name) <> '' and length(name) <= 60),
      is_off boolean not null default false,                 -- หัวข้อ "หยุด": วันนั้นลงงานอื่นไม่ได้
      sort   int not null default 0,
      active boolean not null default true
    );
    insert into public.duty_tasks(name, is_off, sort) values ('STB Charac', false, 1), ('Off', true, 2), ('แทน JET', false, 3), ('Safety network & Other', false, 4), ('QCC', false, 5);
  end if;
end $$;
create table if not exists public.duty_entries (
  id         bigint generated always as identity primary key,
  day        date not null,
  task_id    bigint not null references public.duty_tasks(id),
  crew_id    bigint not null references public.crew(id) on delete cascade,
  created_by text not null default public.my_email(),
  created_at timestamptz not null default now(),
  constraint duty_once unique (day, task_id, crew_id)
);
create index if not exists duty_entries_crew on public.duty_entries(crew_id, day);

-- ลงของตัวเองได้ตั้งแต่เมื่อวาน (กะดึกข้ามวัน) · Foreman / ผู้ดูแลระบบ ลงให้ใครก็ได้ วันไหนก็ได้
create or replace function public.duty_can(p_crew bigint, p_day date) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.cur_any(), false) then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  if public.can_crew() then return; end if;
  if not exists (select 1 from public.crew where id = p_crew and lower(email) = lower(public.my_email())) then raise exception 'ลงได้เฉพาะชื่อของคุณ · ลงให้คนอื่นต้องเป็น Foreman'; end if;
  if p_day < (now() at time zone 'Asia/Bangkok')::date - 1 then raise exception 'แก้วันที่ผ่านไปแล้วไม่ได้ ให้ Foreman แก้ให้'; end if;
end $$;
create or replace function public.duty_add(p_task bigint, p_crew bigint, p_from date, p_to date) returns int
language plpgsql security definer set search_path = public as $$
declare t public.duty_tasks; d date; n int := 0; k int; x text;
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม'; end if;
  if p_to - p_from > 30 then raise exception 'ลงได้ครั้งละไม่เกิน 31 วัน'; end if;
  if p_to > (now() at time zone 'Asia/Bangkok')::date + 400 then raise exception 'ลงล่วงหน้าได้ไม่เกิน 1 ปี'; end if;
  perform public.duty_can(p_crew, p_from);
  select * into t from public.duty_tasks where id = p_task and active;
  if not found then raise exception 'ไม่มีหัวข้องานนี้แล้ว'; end if;
  if not exists (select 1 from public.crew where id = p_crew and active) then raise exception 'ไม่มีชื่อนี้ในรายชื่อทีม'; end if;
  perform pg_advisory_xact_lock(hashtext('duty:' || p_crew));
  for d in select g::date from generate_series(p_from, p_to, interval '1 day') g loop
    select tk.name into x from public.duty_entries e join public.duty_tasks tk on tk.id = e.task_id where e.crew_id = p_crew and e.day = d and tk.is_off <> t.is_off limit 1;
    if found then raise exception 'วันที่ % ลง “%” ไว้แล้ว เอาออกก่อนถึงจะลง “%” ได้', to_char(d, 'DD/MM'), x, t.name; end if;
    insert into public.duty_entries(day, task_id, crew_id, created_by) values (d, p_task, p_crew, public.my_email()) on conflict on constraint duty_once do nothing;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return n;
end $$;
create or replace function public.duty_del(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare e public.duty_entries;
begin
  if not coalesce(public.cur_any(), false) then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  select * into e from public.duty_entries where id = p_id; if not found then return; end if;
  perform public.duty_can(e.crew_id, e.day);
  delete from public.duty_entries where id = p_id;
end $$;
-- หัวข้องาน: ส่งทั้งรายการตามลำดับที่แสดง · ซ่อนได้ ไม่ลบ (ของเดือนก่อนยังดูได้)
create or replace function public.duty_tasks_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb; i int := 0; nm text;
begin
  if not coalesce(public.can_crew(), false) then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  for x in select e from jsonb_array_elements(p) e loop
    i := i + 1; nm := btrim(coalesce(x->>'name', ''));
    if nm = '' or length(nm) > 60 then raise exception 'ชื่อหัวข้อต้องมี 1–60 ตัวอักษร'; end if;
    if x->>'id' is null then insert into public.duty_tasks(name, is_off, sort) values (nm, coalesce((x->>'is_off')::boolean, false), i);
    else update public.duty_tasks set name = nm, is_off = coalesce((x->>'is_off')::boolean, false), active = coalesce((x->>'active')::boolean, true), sort = i where id = (x->>'id')::bigint; end if;
  end loop;
  if exists (select 1 from public.duty_tasks where active group by lower(btrim(name)) having count(*) > 1) then raise exception 'มีหัวข้อชื่อซ้ำกัน'; end if;
end $$;
revoke execute on function public.duty_can(bigint, date) from public, anon, authenticated;
revoke execute on function public.duty_add(bigint, bigint, date, date), public.duty_del(bigint), public.duty_tasks_save(jsonb) from public;
grant execute on function public.duty_add(bigint, bigint, date, date), public.duty_del(bigint), public.duty_tasks_save(jsonb) to anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['duty_tasks','duty_entries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.cur_any())', t || '_read', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ===== 089 สถานะเครื่อง · ประเมินผู้ซ่อม · ประกัน/สัญญา · งบประมาณ · จองเครื่อง · ส่งต่อกะ =====

-- ---------- สถานะเครื่อง (คำตอบเดียวกันทั้งหน้าเว็บและ QR) ----------
create or replace function public.machine_state(p_machine text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m record; q record; ban date; cal date; ng int; n int; td date := (now() at time zone 'Asia/Bangkok')::date; j jsonb;
begin
  select * into m from public.machines where machine_no = p_machine; if not found then return null; end if;
  if m.status = 'Inactive' then return jsonb_build_object('k','off'); end if;
  ban := public.cal_banned(p_machine);
  if ban is not null then return jsonb_build_object('k','ban','date',ban); end if;
  select count(*) into n from public.requests where machine_no = p_machine and status not in ('closed','cancelled') and coalesce(job_type,'') not in ('pmcal','purchase');
  select * into q from public.requests where machine_no = p_machine and status not in ('closed','cancelled') and coalesce(job_type,'') not in ('pmcal','purchase')
   order by machine_down desc, created_at limit 1;
  if found then
    j := jsonb_build_object('n', n, 'status', q.status, 'hold', q.hold_reason, 'since', coalesce(q.down_since, q.created_at), 'vendor_date', case when q.vendor_date >= td then q.vendor_date end,
      'due', case when q.hold_reason is null and coalesce(q.job_type,'') in ('','normal') then q.created_at + make_interval(days => case q.urgency when 'High' then 1 when 'Medium' then 3 else 7 end, mins => q.held_min) end);
    if q.machine_down then return j || '{"k":"down"}'; end if;
  end if;
  if m.status = 'Maintenance' then return coalesce(j, '{}') || '{"k":"down"}'; end if;
  if m.cal_last_date is not null and m.cal_interval_month > 0 then cal := (m.cal_last_date + make_interval(months => m.cal_interval_month))::date; end if;
  if cal < td then return jsonb_build_object('k','cal','date',cal); end if;
  select ng_count into ng from public.checklist_runs where machine_no = p_machine and run_date = td;
  if ng > 0 then return jsonb_build_object('k','ng','ng',ng); end if;
  if j is not null then return j || '{"k":"issue"}'; end if;
  return '{"k":"ok"}';
end $$;
revoke execute on function public.machine_state(text) from public, anon, authenticated;
create or replace function public.machine_states() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.cur_any(), false) then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  return (select coalesce(jsonb_object_agg(machine_no, public.machine_state(machine_no)), '{}') from public.machines);
end $$;
revoke execute on function public.machine_states() from public;
grant execute on function public.machine_states() to anon, authenticated;

create or replace function public.can_plan() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(public.cur_admin() or public.cur_role() in ('foreman_day','manager'), false) $$;
grant execute on function public.can_plan() to anon, authenticated;

-- ---------- ประเมินผลงานผู้ซ่อม: 1 ใบงานต่อ 1 ผล ----------
create table if not exists public.vendor_reviews (
  request_id text primary key references public.requests(id) on delete cascade,
  target     text not null,                                   -- ชื่อ Vendor หรือ RMT / FM
  quality    int not null check (quality between 1 and 5),
  speed      int not null check (speed between 1 and 5),
  service    int not null check (service between 1 and 5),
  note       text,
  created_by text not null default public.my_email(),
  created_at timestamptz not null default now()
);
create or replace function public.vendor_review_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare q record;
begin
  select * into q from public.requests where id = new.request_id;
  if q.id is null or q.status <> 'closed' then raise exception 'ประเมินได้เมื่อปิดงานแล้ว'; end if;
  if tg_op = 'UPDATE' and new.request_id <> old.request_id then raise exception 'เปลี่ยนใบงานไม่ได้'; end if;
  new.target := coalesce(nullif(btrim(q.vendor), ''), case when q.job_type = 'normal' then q.repair_unit end);
  if new.target is null then raise exception 'ใบงานนี้ไม่มี Vendor หรือหน่วยซ่อมให้ประเมิน'; end if;
  new.note := nullif(btrim(coalesce(new.note, '')), ''); new.created_by := public.my_email(); new.created_at := now();
  return new;
end $$;
drop trigger if exists vendor_review_guard on public.vendor_reviews;
create trigger vendor_review_guard before insert or update on public.vendor_reviews for each row execute function public.vendor_review_guard();
create or replace function public.can_review(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.cur_member() and exists (select 1 from public.requests q where q.id = p_id and (public.can_fd(q.machine_no) or public.my_email() in (q.reporter, q.assignee, q.closed_by))), false)
$$;
grant execute on function public.can_review(text) to anon, authenticated;

-- ---------- ประกันและสัญญาบริการ ----------
create table if not exists public.contracts (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('ประกัน','สัญญาบริการ')),
  vendor     text not null check (btrim(vendor) <> ''),
  ref_no     text,
  machines   text[] not null default '{}' check (cardinality(machines) > 0),
  start_date date,
  end_date   date not null,
  amount     numeric(14,2) check (amount >= 0),
  cover      text,                                            -- ครอบคลุมอะไร / วิธีแจ้ง
  created_by text not null default public.my_email(),
  updated_at timestamptz not null default now(),
  constraint contracts_dates check (start_date is null or start_date <= end_date)
);

-- ---------- งบประมาณรายปี ----------
create table if not exists public.budgets (
  id         text primary key,                                -- 2026-PM
  year       int not null check (year between 2000 and 2200),
  kind       text not null check (kind in ('PM','CAL','REPAIR','PURCHASE')),
  amount     numeric(14,2) not null check (amount >= 0),
  updated_by text not null default public.my_email(),
  updated_at timestamptz not null default now(),
  constraint budgets_id check (id = year || '-' || kind)
);

-- ---------- จองเครื่อง ----------
create table if not exists public.bookings (
  id         bigint generated always as identity primary key,
  machine_no text not null references public.machines(machine_no) on update cascade on delete cascade,
  start_at   timestamptz not null,
  end_at     timestamptz not null,
  purpose    text not null check (btrim(purpose) <> ''),
  booked_by  text not null default public.my_email(),
  created_at timestamptz not null default now()
);
create index if not exists bookings_idx on public.bookings(machine_no, start_at);
create or replace function public.booking_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare o record;
begin
  new.booked_by := public.my_email(); new.created_at := now();
  if new.end_at <= new.start_at then raise exception 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม'; end if;
  if new.end_at - new.start_at > interval '7 days' then raise exception 'จองได้ครั้งละไม่เกิน 7 วัน'; end if;
  if new.end_at <= now() then raise exception 'จองเวลาที่ผ่านไปแล้วไม่ได้'; end if;
  if not exists (select 1 from public.machines where machine_no = new.machine_no and status <> 'Inactive') then raise exception 'เครื่องนี้ยกเลิกใช้งานแล้ว'; end if;
  if public.cal_banned(new.machine_no) is not null then raise exception 'เครื่องนี้ห้ามใช้ เพราะสอบเทียบไม่ผ่าน'; end if;
  perform pg_advisory_xact_lock(hashtext('booking:' || new.machine_no));   -- กดจองพร้อมกัน ได้คนเดียว
  select b.start_at, b.end_at, coalesce(u.full_name, 'ผู้ใช้อื่น') as who into o from public.bookings b left join public.app_users u on u.email = b.booked_by
   where b.machine_no = new.machine_no and b.start_at < new.end_at and b.end_at > new.start_at limit 1;
  if found then raise exception 'ช่วงนี้ % จองแล้ว (% – %)', o.who, to_char(o.start_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'), to_char(o.end_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'); end if;
  return new;
end $$;
drop trigger if exists booking_guard on public.bookings;
create trigger booking_guard before insert on public.bookings for each row execute function public.booking_guard();

-- เวลาที่จองวันนี้ (หน้า QR ไม่ต้อง Login · ไม่ส่งชื่อผู้จอง)
create or replace function public.bookings_today(p_machine text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('s', start_at, 'e', end_at) order by start_at), '[]'::jsonb) from public.bookings
   where machine_no = p_machine and end_at > now() and (start_at at time zone 'Asia/Bangkok')::date <= (now() at time zone 'Asia/Bangkok')::date
$$;
revoke execute on function public.bookings_today(text) from public, anon, authenticated;

-- ---------- ส่งต่อกะ ----------
create table if not exists public.shift_notes (
  id         bigint generated always as identity primary key,
  shift_date date not null default (now() at time zone 'Asia/Bangkok')::date,
  shift      text not null check (shift in ('กะเช้า','กะบ่าย','กะดึก','กะปกติ')),
  machine_no text references public.machines(machine_no) on update cascade on delete set null,
  body       text not null check (btrim(body) <> '' and length(body) <= 1000),
  follow     boolean not null default false,                  -- ต้องทำต่อ
  acks       jsonb not null default '[]'::jsonb,              -- [{e, at}] ผู้ที่รับทราบ
  done_by    text,
  done_at    timestamptz,
  created_by text not null default public.my_email(),
  created_at timestamptz not null default now()
);
-- กะของแผนก: A B C D (ชื่อกะแบบเดิมเก็บไว้ให้บันทึกเก่า)
alter table public.shift_notes drop constraint if exists shift_notes_shift_check;
alter table public.shift_notes add constraint shift_notes_shift_check check (shift in ('A','B','C','D','กะเช้า','กะบ่าย','กะดึก','กะปกติ'));
create or replace function public.shift_note_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_by := public.my_email(); new.created_at := now(); new.acks := '[]'; new.done_by := null; new.done_at := null; new.body := btrim(new.body);
  if abs(new.shift_date - (now() at time zone 'Asia/Bangkok')::date) > 1 then raise exception 'เลือกวันของกะไม่ถูกต้อง'; end if;
  return new;
end $$;
drop trigger if exists shift_note_guard on public.shift_notes;
create trigger shift_note_guard before insert on public.shift_notes for each row execute function public.shift_note_guard();
create or replace function public.shift_mark(p_id bigint, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me text := public.my_email();
begin
  if not coalesce(public.cur_any(), false) then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  update public.shift_notes set acks = case when acks @> jsonb_build_array(jsonb_build_object('e', me)) or created_by = me then acks else acks || jsonb_build_object('e', me, 'at', now()) end,
    done_by = case when p_done and follow then coalesce(done_by, me) else done_by end, done_at = case when p_done and follow then coalesce(done_at, now()) else done_at end where id = p_id;
end $$;
revoke execute on function public.shift_mark(bigint, boolean) from public;
grant execute on function public.shift_mark(bigint, boolean) to anon, authenticated;

-- ---------- สิทธิ์ ----------
do $$ declare t text; p record; begin
  foreach t in array array['vendor_reviews','contracts','budgets','bookings','shift_notes'] loop
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop execute format('drop policy %I on public.%I', p.policyname, t); end loop;
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
create policy vr_read   on public.vendor_reviews for select to authenticated using (public.cur_member());
create policy vr_insert on public.vendor_reviews for insert to authenticated with check (public.can_review(request_id));
create policy vr_update on public.vendor_reviews for update to authenticated using (public.cur_admin() or (public.cur_member() and created_by = public.my_email())) with check (public.cur_member());
create policy ct_read   on public.contracts for select to authenticated using (public.cur_member());
create policy ct_write  on public.contracts for all    to authenticated using (public.can_plan()) with check (public.can_plan());
create policy bg_read   on public.budgets for select to authenticated using (public.cur_member());
create policy bg_write  on public.budgets for all    to authenticated using (public.can_plan()) with check (public.can_plan());
create policy bk_read   on public.bookings for select to authenticated using (public.cur_any());
create policy bk_insert on public.bookings for insert to authenticated with check (public.cur_any());
create policy bk_delete on public.bookings for delete to authenticated using (public.cur_any() and (booked_by = public.my_email() or public.can_fd(machine_no)));
create policy sn_read   on public.shift_notes for select to authenticated using (public.cur_any());
create policy sn_insert on public.shift_notes for insert to authenticated with check (public.cur_any());
create policy sn_delete on public.shift_notes for delete to authenticated using (public.cur_admin() or (public.cur_any() and created_by = public.my_email()));
grant select, insert, update on public.vendor_reviews to authenticated;
grant select, insert, update, delete on public.contracts, public.budgets to authenticated;
grant select, insert, delete on public.bookings, public.shift_notes to authenticated;

-- ===== 08 floormap: ผังโรงงาน + ตำแหน่งเครื่องบนผัง (แสดงเครื่องที่ยังไม่ตรวจก่อนใช้งาน) =====
create table if not exists public.floor_plans (
  id          text primary key check (id ~ '^[a-z0-9_-]{1,40}$'),
  name        text not null,
  image_path  text check (image_path is null or image_path like 'plans/%'),
  sort        int not null default 0,
  updated_at  timestamptz not null default now()
);
-- ตำแหน่งบนผัง: สัดส่วน 0–1 ของความกว้าง / สูงของรูป (รูปเปลี่ยนขนาดได้ หมุดยังอยู่ที่เดิม)
alter table public.machines add column if not exists map_plan text references public.floor_plans(id) on delete set null;
alter table public.machines add column if not exists map_x real check (map_x is null or map_x between 0 and 1);
alter table public.machines add column if not exists map_y real check (map_y is null or map_y between 0 and 1);

alter table public.floor_plans enable row level security;
drop policy if exists plan_read on public.floor_plans;
drop policy if exists plan_write on public.floor_plans;
create policy plan_read  on public.floor_plans for select to authenticated using (public.cur_any());
create policy plan_write on public.floor_plans for all    to authenticated using (public.cur_admin()) with check (public.cur_admin());
grant select, insert, update, delete on public.floor_plans to authenticated;

-- รูปผัง: ทุกคนที่เข้าระบบได้ดูได้ (รวมผู้ใช้เครื่อง) · อัปโหลดได้เฉพาะ Admin
drop policy if exists "checklist photos read" on storage.objects;
create policy "checklist photos read" on storage.objects for select to authenticated
  using (bucket_id = 'request-photos' and public.cur_any() and (name like 'checklists/%' or name like 'machines/%' or name like 'plans/%'));
drop policy if exists "plan images upload" on storage.objects;
create policy "plan images upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'request-photos' and public.cur_admin() and name like 'plans/%');

-- ===== 09 finish: ลบของเก่าที่ไม่ใช้ · คงโหมดทดลองไว้ตามที่ตั้ง =====

-- ---------- ของเก่าจากระบบรุ่นแรก (ผู้ใช้ย้ายไป app_users แล้ว) ----------
do $$
declare t text;
begin
  -- policy เปิดทุกอย่างของโหมดทดลองรุ่นแรก (trial_open_access.sql)
  foreach t in array array['machines','requests','request_logs','documents'] loop
    execute format('drop policy if exists trial_anon_all on public.%I', t);
  end loop;
end $$;
drop policy if exists "trial anon files" on storage.objects;
drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();
drop table if exists public.profiles;           -- พร้อม trigger guard_profile_update
drop table if exists public.role_presets;
drop function if exists public.guard_profile_update();
drop function if exists public.is_member();
drop function if exists public.my_role();
drop type if exists public.app_role;

-- ---------- โหมดทดลอง (เข้าด้วยอีเมลอย่างเดียว ก่อน IT ตั้งค่า Microsoft 365) ----------
create or replace function public.trial_is_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'on' from public.app_settings where key = 'trial_login'), false)
$$;

-- เปิด/ปิดสิทธิ์ของผู้ที่ไม่ได้ Login จริง (anon) ให้ตรงกับโหมด · policy ชุดเดียวกับผู้ Login จริง
-- ฐานข้อมูลยังตรวจสิทธิ์ตามบทบาทและ Flow ทุกขั้นเหมือนเดิม (my_email อ่านอีเมลจาก header แทน)
create or replace function public.capd_apply_trial(p_on boolean) returns text
language plpgsql security definer set search_path = public as $$
declare
  p record;
  tabs text[] := array['app_users','machines','requests','request_logs','documents','spare_parts','part_tx','vendors','machine_photos','checklist_templates','checklist_runs','checklist_idle','floor_plans','machine_check_keys','cal_results','fix_guides','vendor_reviews','contracts','budgets','bookings','shift_notes','crew','crew_skills','crew_skip','crew_tasks','crew_task_skills','duty_tasks','duty_entries','qr_reports'];
begin
  for p in select schemaname, tablename, policyname from pg_policies
           where (schemaname = 'public' and tablename = any(tabs))
              or (schemaname = 'storage' and tablename = 'objects' and policyname in ('photos read','photos upload','photos delete','docs read','docs read op','docs write','docs delete','checklist photos read','checklist photos upload','plan images upload','report photos upload','guide photos read')) loop
    execute format('alter policy %I on %I.%I to %s', p.policyname, p.schemaname, p.tablename, case when p_on then 'anon, authenticated' else 'authenticated' end);
  end loop;
  if p_on then
    grant select, insert, update, delete on public.app_users, public.machines, public.requests, public.request_logs, public.documents, public.spare_parts, public.vendors, public.machine_photos to anon;
    grant select, insert on public.part_tx to anon;
    grant select, insert, update, delete on public.checklist_templates to anon;
    grant select, insert, delete on public.checklist_runs, public.checklist_idle to anon;
    grant select, insert, update, delete on public.floor_plans to anon;
    grant select on public.machine_check_keys to anon;
    grant select, insert, delete on public.cal_results to anon;
    grant select, insert, update, delete on public.fix_guides, public.contracts, public.budgets to anon;
    grant select, insert, update on public.vendor_reviews to anon;
    grant select, insert, delete on public.bookings, public.shift_notes to anon;
    grant select on public.crew, public.crew_skills, public.crew_skip, public.crew_tasks, public.crew_task_skills, public.duty_tasks, public.duty_entries, public.qr_reports to anon;
    grant usage, select on all sequences in schema public to anon;
    grant execute on function public.ensure_pmcal_jobs() to anon;
    grant execute on function public.pmcal_auto_on(), public.set_pmcal_auto(boolean), public.open_pmcal_job(text, text) to anon;
    grant execute on function public.qr_check_reset(text) to anon;
    grant execute on function public.rename_machine(text, text) to anon;
  else
    revoke all on public.app_users, public.machines, public.requests, public.request_logs, public.documents, public.spare_parts, public.vendors, public.part_tx, public.machine_photos, public.checklist_templates, public.checklist_runs, public.checklist_idle, public.floor_plans, public.machine_check_keys from anon;
    revoke all on public.cal_results, public.fix_guides, public.vendor_reviews, public.contracts, public.budgets, public.bookings, public.shift_notes, public.crew, public.crew_skills, public.crew_skip, public.crew_tasks, public.crew_task_skills, public.duty_tasks, public.duty_entries, public.qr_reports from anon;
    revoke usage, select on all sequences in schema public from anon;
    revoke execute on function public.ensure_pmcal_jobs() from anon;
    revoke execute on function public.pmcal_auto_on(), public.set_pmcal_auto(boolean), public.open_pmcal_job(text, text) from anon;
    revoke execute on function public.qr_check_reset(text) from anon;
    revoke execute on function public.rename_machine(text, text) from anon;
  end if;
  revoke select on public.pmcal_reminders from anon;
  return case when p_on then 'โหมดทดลอง: เปิด' else 'โหมดทดลอง: ปิด (ต้อง Login Microsoft 365)' end;
end $$;
-- เรียกได้เฉพาะใน SQL Editor (หน้าเว็บเรียกไม่ได้)
revoke execute on function public.capd_apply_trial(boolean) from public, anon, authenticated;
revoke execute on function public.trial_is_on() from public, anon, authenticated;

-- ผลลัพธ์: สถานะโหมดทดลอง + จำนวนผู้ใช้ที่เข้าระบบได้
select public.capd_apply_trial(public.trial_is_on()) as "สถานะ",
       (select count(*) from public.app_users where active) as "ผู้ใช้ที่เข้าระบบได้";

