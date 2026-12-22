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
