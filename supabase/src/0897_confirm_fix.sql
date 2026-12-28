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
