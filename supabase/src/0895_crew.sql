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

create or replace function public.can_crew() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(public.cur_admin() or public.cur_role() in ('foreman_day','foreman_shift'), false) $$;
grant execute on function public.can_crew() to anon, authenticated;

-- เพิ่มหลายคนพร้อมกัน (names) หรือแก้ 1 คน (id) พร้อมเครื่องที่ใช้ได้ [{m, l}]
create or replace function public.crew_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cid bigint := (p->>'id')::bigint; nm text; ids bigint[] := '{}'; em text := nullif(lower(btrim(coalesce(p->>'email', ''))), '');
begin
  if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  if em is not null and not exists (select 1 from public.app_users where email = em) then raise exception 'ไม่พบบัญชี % ในระบบ', em; end if;
  if cid is not null then
    update public.crew set name = btrim(p->>'name'), shift = nullif(p->>'shift', ''), email = em, active = coalesce((p->>'active')::boolean, true) where id = cid;
    if not found then raise exception 'ไม่พบรายชื่อนี้'; end if;
    ids := array[cid];
  else
    for nm in select btrim(v) from jsonb_array_elements_text(p->'names') v where btrim(v) <> '' loop
      if exists (select 1 from public.crew where active and lower(name) = lower(nm)) then raise exception 'มีชื่อ % อยู่แล้ว', nm; end if;
      insert into public.crew(name, shift) values (nm, nullif(p->>'shift', '')) returning id into cid; ids := ids || cid;
    end loop;
    if cardinality(ids) = 0 then raise exception 'ใส่ชื่ออย่างน้อย 1 คน'; end if;
  end if;
  delete from public.crew_skills s where s.crew_id = any(ids) and not exists (select 1 from jsonb_array_elements(p->'skills') x where x->>'m' = s.machine_no);
  insert into public.crew_skills(crew_id, machine_no, level) select c, x->>'m', x->>'l' from unnest(ids) c, jsonb_array_elements(p->'skills') x
    on conflict (crew_id, machine_no) do update set level = excluded.level, set_by = excluded.set_by, set_at = now() where crew_skills.level <> excluded.level;
end $$;
-- แก้จากหน้าเครื่อง: ใครใช้เครื่องนี้ได้ [{c, l}]
create or replace function public.crew_machine_save(p_machine text, p_skills jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if;
  delete from public.crew_skills s using public.crew c where c.id = s.crew_id and c.active and s.machine_no = p_machine and not exists (select 1 from jsonb_array_elements(p_skills) x where (x->>'c')::bigint = s.crew_id);
  insert into public.crew_skills(crew_id, machine_no, level) select (x->>'c')::bigint, p_machine, x->>'l' from jsonb_array_elements(p_skills) x
    on conflict (crew_id, machine_no) do update set level = excluded.level, set_by = excluded.set_by, set_at = now() where crew_skills.level <> excluded.level;
end $$;
create or replace function public.crew_delete(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin if not public.can_crew() then raise exception 'เฉพาะ Foreman และผู้ดูแลระบบ'; end if; delete from public.crew where id = p_id; end $$;
revoke execute on function public.crew_save(jsonb), public.crew_machine_save(text, jsonb), public.crew_delete(bigint) from public;
grant execute on function public.crew_save(jsonb), public.crew_machine_save(text, jsonb), public.crew_delete(bigint) to anon, authenticated;

alter table public.crew enable row level security;
alter table public.crew_skills enable row level security;
drop policy if exists crew_read on public.crew;
drop policy if exists crew_skills_read on public.crew_skills;
create policy crew_read on public.crew for select to authenticated using (public.cur_any());
create policy crew_skills_read on public.crew_skills for select to authenticated using (public.cur_any());
revoke all on public.crew, public.crew_skills from anon, authenticated;
grant select on public.crew, public.crew_skills to authenticated;
