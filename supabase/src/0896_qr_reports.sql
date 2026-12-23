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
