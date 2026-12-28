-- CAPD Maintenance: ตารางกะ · วางทั้งไฟล์ใน Supabase → SQL Editor → Run (รันซ้ำได้ ข้อมูลเดิมอยู่ครบ)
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
