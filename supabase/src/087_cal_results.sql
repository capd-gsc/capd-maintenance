-- ===== 087 cal results: ผลสอบเทียบ (ค่าที่วัดได้ เทียบเกณฑ์ → ผ่าน / จำกัดการใช้ / ไม่ผ่าน = ห้ามใช้) =====
create table if not exists public.cal_results (
  id          bigint generated always as identity primary key,
  machine_no  text not null references public.machines(machine_no) on update cascade on delete cascade,
  request_id  text unique references public.requests(id) on delete set null,   -- ใบงาน CAL (ว่าง = บันทึกจากหน้าเครื่อง)
  cal_date    date not null,
  cert_no     text,
  lab         text,
  points      jsonb not null default '[]'::jsonb,   -- [{"t","u","ref","read","tol","tk":"abs"|"pct","unc","err","ok"}]
  ng_count    int not null default 0,
  verdict     text not null check (verdict in ('pass','limited','fail')),
  note        text,
  files       jsonb not null default '[]'::jsonb,   -- ใบ Certificate [{kind,name,path,by,at}]
  actor       text not null default public.my_email(),
  created_at  timestamptz not null default now()
);
create index if not exists cal_results_machine on public.cal_results(machine_no, cal_date desc, id desc);

-- ผลของแต่ละจุด ผู้บันทึก และจำนวนจุดที่ไม่ผ่าน คิดในฐานข้อมูลเสมอ
create or replace function public.cal_result_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare e jsonb; o jsonb := '[]'::jsonb; r numeric; v numeric; tl numeric; u numeric; er numeric; good boolean; i int := 0; n int := 0;
  sys boolean := coalesce(current_setting('capd.cal_job', true), '') = '1';
begin
  if not sys then new.request_id := null; end if;
  new.actor := public.my_email(); new.created_at := now();
  new.cert_no := nullif(btrim(coalesce(new.cert_no, '')), ''); new.lab := nullif(btrim(coalesce(new.lab, '')), ''); new.note := nullif(btrim(coalesce(new.note, '')), '');
  new.files := coalesce(new.files, '[]'::jsonb);
  if new.cal_date is null then raise exception 'กรอกวันที่สอบเทียบ'; end if;
  if new.cal_date > (now() at time zone 'Asia/Bangkok')::date then raise exception 'วันที่สอบเทียบเป็นวันในอนาคตไม่ได้'; end if;
  if jsonb_typeof(coalesce(new.points, '[]'::jsonb)) <> 'array' then raise exception 'รูปแบบจุดสอบเทียบไม่ถูกต้อง'; end if;
  for e in select x from jsonb_array_elements(coalesce(new.points, '[]'::jsonb)) x loop
    i := i + 1;
    begin
      r := (e->>'ref')::numeric; v := (e->>'read')::numeric; tl := (e->>'tol')::numeric; u := (e->>'unc')::numeric;
    exception when others then raise exception 'จุดที่ % ต้องกรอกเป็นตัวเลข', i; end;
    if coalesce(btrim(e->>'t'), '') = '' or r is null or v is null or tl is null then raise exception 'จุดที่ % กรอกไม่ครบ (รายการ ค่ามาตรฐาน ค่าที่อ่านได้ เกณฑ์)', i; end if;
    if tl < 0 or u < 0 then raise exception 'จุดที่ % เกณฑ์และค่าความไม่แน่นอนต้องไม่ติดลบ', i; end if;
    er := v - r;
    good := abs(er) <= case when e->>'tk' = 'pct' then abs(r) * tl / 100 else tl end;
    if not good then n := n + 1; end if;
    o := o || jsonb_build_array(jsonb_build_object('t', left(btrim(e->>'t'), 120), 'u', left(coalesce(e->>'u', ''), 20), 'ref', r, 'read', v, 'tol', tl,
      'tk', case when e->>'tk' = 'pct' then 'pct' else 'abs' end, 'unc', u, 'err', er, 'ok', good));
  end loop;
  new.points := o; new.ng_count := n;
  if new.verdict = 'pass' and n > 0 then raise exception 'มีจุดที่ไม่ผ่านเกณฑ์ % จุด สรุปว่า "ผ่าน" ไม่ได้', n; end if;
  if new.verdict = 'limited' and new.note is null then raise exception 'ระบุช่วงหรือเงื่อนไขที่ใช้งานได้'; end if;
  if new.verdict = 'fail' and n = 0 and new.note is null then raise exception 'ระบุเหตุผลที่ไม่ผ่าน'; end if;
  return new;
end $$;
drop trigger if exists cal_result_guard on public.cal_results;
create trigger cal_result_guard before insert on public.cal_results for each row execute function public.cal_result_guard();

-- รอบ CAL ถัดไปนับจากวันที่สอบเทียบจริงตามใบ Certificate · ผลย้อนหลังที่เก่ากว่าไม่เปลี่ยนแผน
create or replace function public.cal_result_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.machines set cal_last_date = new.cal_date
   where machine_no = new.machine_no and coalesce(cal_interval_month, 0) > 0
     and (new.request_id is not null or cal_last_date is null or cal_last_date < new.cal_date);
  return new;
end $$;
drop trigger if exists cal_result_plan on public.cal_results;
create trigger cal_result_plan after insert on public.cal_results for each row execute function public.cal_result_plan();

-- ปิดใบงาน CAL พร้อมผลสอบเทียบ: บันทึกในรายการเดียวกัน (ปิดไม่สำเร็จ = ไม่มีผลค้าง)
alter table public.requests add column if not exists cal_result jsonb;
create or replace function public.cal_job_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare d date; last_d date;
begin
  if new.status = 'closed' and old.status <> 'closed' and new.job_type = 'pmcal' and new.pmcal_kind = 'CAL' and new.cal_result is not null then
    begin d := (new.cal_result->>'cal_date')::date; exception when others then d := null; end;
    if d is null then raise exception 'กรอกวันที่สอบเทียบ'; end if;
    select cal_last_date into last_d from public.machines where machine_no = new.machine_no;
    if d <= last_d then raise exception 'วันที่สอบเทียบต้องหลังครั้งก่อน (%)', to_char(last_d, 'DD/MM/YY'); end if;
  end if;
  return new;
end $$;
drop trigger if exists zz_cal_job_check on public.requests;      -- ทำงานหลัง guard_request
create trigger zz_cal_job_check before update on public.requests for each row execute function public.cal_job_check();

create or replace function public.cal_job_save() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' and old.status <> 'closed' and new.job_type = 'pmcal' and new.pmcal_kind = 'CAL' and new.cal_result is not null then
    perform set_config('capd.cal_job', '1', true);
    insert into public.cal_results(machine_no, request_id, cal_date, cert_no, lab, points, verdict, note, files)
    values (new.machine_no, new.id, (new.cal_result->>'cal_date')::date, new.cal_result->>'cert_no', coalesce(nullif(btrim(new.cal_result->>'lab'), ''), new.vendor),
      coalesce(new.cal_result->'points', '[]'::jsonb), new.cal_result->>'verdict', new.cal_result->>'note',
      (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(coalesce(new.attachments, '[]'::jsonb)) x where x->>'kind' = 'cert'));
    perform set_config('capd.cal_job', '', true);
  end if;
  return new;
end $$;
drop trigger if exists pmcal_result_save on public.requests;     -- ทำงานหลัง pmcal_done (เรียงตามชื่อ)
create trigger pmcal_result_save after update on public.requests for each row execute function public.cal_job_save();

-- ผลล่าสุดไม่ผ่าน = ห้ามใช้เครื่อง (คืนวันที่สอบเทียบ · ว่าง = ไม่ห้าม)
create or replace function public.cal_banned(p_machine text) returns date
language sql stable security definer set search_path = public as $$
  select case when verdict = 'fail' then cal_date end from public.cal_results where machine_no = p_machine order by cal_date desc, id desc limit 1
$$;
revoke execute on function public.cal_banned(text) from public, anon, authenticated;

-- สิทธิ์: ทุกคนในระบบดูได้ · บันทึกได้เฉพาะผู้รับผิดชอบเครื่อง Foreman Day และผู้ดูแลระบบ · แก้ไม่ได้ ลบได้เฉพาะผู้ดูแลระบบ
alter table public.cal_results enable row level security;
drop policy if exists cal_res_read on public.cal_results;
drop policy if exists cal_res_insert on public.cal_results;
drop policy if exists cal_res_delete on public.cal_results;
create policy cal_res_read on public.cal_results for select to authenticated using (public.cur_any());
create policy cal_res_insert on public.cal_results for insert to authenticated
  with check (public.cur_member() and (public.can_fd(machine_no) or exists (select 1 from public.machines m where m.machine_no = cal_results.machine_no and m.responsibility = public.my_email())));
create policy cal_res_delete on public.cal_results for delete to authenticated using (public.cur_admin());
revoke all on public.cal_results from anon, authenticated;
grant select, insert, delete on public.cal_results to authenticated;
