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
