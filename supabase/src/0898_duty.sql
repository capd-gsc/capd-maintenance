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
