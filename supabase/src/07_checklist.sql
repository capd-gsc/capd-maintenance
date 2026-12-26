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
