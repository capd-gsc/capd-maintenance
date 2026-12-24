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
