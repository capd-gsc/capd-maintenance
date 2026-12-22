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
