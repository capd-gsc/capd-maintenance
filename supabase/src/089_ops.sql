-- ===== 089 สถานะเครื่อง · ประเมินผู้ซ่อม · ประกัน/สัญญา · งบประมาณ · จองเครื่อง · ส่งต่อกะ =====

-- ---------- สถานะเครื่อง (คำตอบเดียวกันทั้งหน้าเว็บและ QR) ----------
create or replace function public.machine_state(p_machine text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m record; q record; ban date; cal date; ng int; n int; td date := (now() at time zone 'Asia/Bangkok')::date; j jsonb;
begin
  select * into m from public.machines where machine_no = p_machine; if not found then return null; end if;
  if m.status = 'Inactive' then return jsonb_build_object('k','off'); end if;
  ban := public.cal_banned(p_machine);
  if ban is not null then return jsonb_build_object('k','ban','date',ban); end if;
  select count(*) into n from public.requests where machine_no = p_machine and status not in ('closed','cancelled') and coalesce(job_type,'') not in ('pmcal','purchase');
  select * into q from public.requests where machine_no = p_machine and status not in ('closed','cancelled') and coalesce(job_type,'') not in ('pmcal','purchase')
   order by machine_down desc, created_at limit 1;
  if found then
    j := jsonb_build_object('n', n, 'status', q.status, 'hold', q.hold_reason, 'since', coalesce(q.down_since, q.created_at), 'vendor_date', case when q.vendor_date >= td then q.vendor_date end,
      'due', case when q.hold_reason is null and coalesce(q.job_type,'') in ('','normal') then q.created_at + make_interval(days => case q.urgency when 'High' then 1 when 'Medium' then 3 else 7 end, mins => q.held_min) end);
    if q.machine_down then return j || '{"k":"down"}'; end if;
  end if;
  if m.status = 'Maintenance' then return coalesce(j, '{}') || '{"k":"down"}'; end if;
  if m.cal_last_date is not null and m.cal_interval_month > 0 then cal := (m.cal_last_date + make_interval(months => m.cal_interval_month))::date; end if;
  if cal < td then return jsonb_build_object('k','cal','date',cal); end if;
  select ng_count into ng from public.checklist_runs where machine_no = p_machine and run_date = td;
  if ng > 0 then return jsonb_build_object('k','ng','ng',ng); end if;
  if j is not null then return j || '{"k":"issue"}'; end if;
  return '{"k":"ok"}';
end $$;
revoke execute on function public.machine_state(text) from public, anon, authenticated;
create or replace function public.machine_states() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.cur_any(), false) then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  return (select coalesce(jsonb_object_agg(machine_no, public.machine_state(machine_no)), '{}') from public.machines);
end $$;
revoke execute on function public.machine_states() from public;
grant execute on function public.machine_states() to anon, authenticated;

create or replace function public.can_plan() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(public.cur_admin() or public.cur_role() in ('foreman_day','manager'), false) $$;
grant execute on function public.can_plan() to anon, authenticated;

-- ---------- ประเมินผลงานผู้ซ่อม: 1 ใบงานต่อ 1 ผล ----------
create table if not exists public.vendor_reviews (
  request_id text primary key references public.requests(id) on delete cascade,
  target     text not null,                                   -- ชื่อ Vendor หรือ RMT / FM
  quality    int not null check (quality between 1 and 5),
  speed      int not null check (speed between 1 and 5),
  service    int not null check (service between 1 and 5),
  note       text,
  created_by text not null default public.my_email(),
  created_at timestamptz not null default now()
);
create or replace function public.vendor_review_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare q record;
begin
  select * into q from public.requests where id = new.request_id;
  if q.id is null or q.status <> 'closed' then raise exception 'ประเมินได้เมื่อปิดงานแล้ว'; end if;
  if tg_op = 'UPDATE' and new.request_id <> old.request_id then raise exception 'เปลี่ยนใบงานไม่ได้'; end if;
  new.target := coalesce(nullif(btrim(q.vendor), ''), case when q.job_type = 'normal' then q.repair_unit end);
  if new.target is null then raise exception 'ใบงานนี้ไม่มี Vendor หรือหน่วยซ่อมให้ประเมิน'; end if;
  new.note := nullif(btrim(coalesce(new.note, '')), ''); new.created_by := public.my_email(); new.created_at := now();
  return new;
end $$;
drop trigger if exists vendor_review_guard on public.vendor_reviews;
create trigger vendor_review_guard before insert or update on public.vendor_reviews for each row execute function public.vendor_review_guard();
create or replace function public.can_review(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.cur_member() and exists (select 1 from public.requests q where q.id = p_id and (public.can_fd(q.machine_no) or public.my_email() in (q.reporter, q.assignee, q.closed_by))), false)
$$;
grant execute on function public.can_review(text) to anon, authenticated;

-- ---------- ประกันและสัญญาบริการ ----------
create table if not exists public.contracts (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('ประกัน','สัญญาบริการ')),
  vendor     text not null check (btrim(vendor) <> ''),
  ref_no     text,
  machines   text[] not null default '{}' check (cardinality(machines) > 0),
  start_date date,
  end_date   date not null,
  amount     numeric(14,2) check (amount >= 0),
  cover      text,                                            -- ครอบคลุมอะไร / วิธีแจ้ง
  created_by text not null default public.my_email(),
  updated_at timestamptz not null default now(),
  constraint contracts_dates check (start_date is null or start_date <= end_date)
);

-- ---------- งบประมาณรายปี ----------
create table if not exists public.budgets (
  id         text primary key,                                -- 2026-PM
  year       int not null check (year between 2000 and 2200),
  kind       text not null check (kind in ('PM','CAL','REPAIR','PURCHASE')),
  amount     numeric(14,2) not null check (amount >= 0),
  updated_by text not null default public.my_email(),
  updated_at timestamptz not null default now(),
  constraint budgets_id check (id = year || '-' || kind)
);

-- ---------- จองเครื่อง ----------
create table if not exists public.bookings (
  id         bigint generated always as identity primary key,
  machine_no text not null references public.machines(machine_no) on update cascade on delete cascade,
  start_at   timestamptz not null,
  end_at     timestamptz not null,
  purpose    text not null check (btrim(purpose) <> ''),
  booked_by  text not null default public.my_email(),
  created_at timestamptz not null default now()
);
create index if not exists bookings_idx on public.bookings(machine_no, start_at);
create or replace function public.booking_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare o record;
begin
  new.booked_by := public.my_email(); new.created_at := now();
  if new.end_at <= new.start_at then raise exception 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม'; end if;
  if new.end_at - new.start_at > interval '7 days' then raise exception 'จองได้ครั้งละไม่เกิน 7 วัน'; end if;
  if new.end_at <= now() then raise exception 'จองเวลาที่ผ่านไปแล้วไม่ได้'; end if;
  if not exists (select 1 from public.machines where machine_no = new.machine_no and status <> 'Inactive') then raise exception 'เครื่องนี้ยกเลิกใช้งานแล้ว'; end if;
  if public.cal_banned(new.machine_no) is not null then raise exception 'เครื่องนี้ห้ามใช้ เพราะสอบเทียบไม่ผ่าน'; end if;
  perform pg_advisory_xact_lock(hashtext('booking:' || new.machine_no));   -- กดจองพร้อมกัน ได้คนเดียว
  select b.start_at, b.end_at, coalesce(u.full_name, 'ผู้ใช้อื่น') as who into o from public.bookings b left join public.app_users u on u.email = b.booked_by
   where b.machine_no = new.machine_no and b.start_at < new.end_at and b.end_at > new.start_at limit 1;
  if found then raise exception 'ช่วงนี้ % จองแล้ว (% – %)', o.who, to_char(o.start_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'), to_char(o.end_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'); end if;
  return new;
end $$;
drop trigger if exists booking_guard on public.bookings;
create trigger booking_guard before insert on public.bookings for each row execute function public.booking_guard();

-- เวลาที่จองวันนี้ (หน้า QR ไม่ต้อง Login · ไม่ส่งชื่อผู้จอง)
create or replace function public.bookings_today(p_machine text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('s', start_at, 'e', end_at) order by start_at), '[]'::jsonb) from public.bookings
   where machine_no = p_machine and end_at > now() and (start_at at time zone 'Asia/Bangkok')::date <= (now() at time zone 'Asia/Bangkok')::date
$$;
revoke execute on function public.bookings_today(text) from public, anon, authenticated;

-- ---------- ส่งต่อกะ ----------
create table if not exists public.shift_notes (
  id         bigint generated always as identity primary key,
  shift_date date not null default (now() at time zone 'Asia/Bangkok')::date,
  shift      text not null check (shift in ('กะเช้า','กะบ่าย','กะดึก','กะปกติ')),
  machine_no text references public.machines(machine_no) on update cascade on delete set null,
  body       text not null check (btrim(body) <> '' and length(body) <= 1000),
  follow     boolean not null default false,                  -- ต้องทำต่อ
  acks       jsonb not null default '[]'::jsonb,              -- [{e, at}] ผู้ที่รับทราบ
  done_by    text,
  done_at    timestamptz,
  created_by text not null default public.my_email(),
  created_at timestamptz not null default now()
);
-- กะของแผนก: A B C D (ชื่อกะแบบเดิมเก็บไว้ให้บันทึกเก่า)
alter table public.shift_notes drop constraint if exists shift_notes_shift_check;
alter table public.shift_notes add constraint shift_notes_shift_check check (shift in ('A','B','C','D','กะเช้า','กะบ่าย','กะดึก','กะปกติ'));
create or replace function public.shift_note_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_by := public.my_email(); new.created_at := now(); new.acks := '[]'; new.done_by := null; new.done_at := null; new.body := btrim(new.body);
  if abs(new.shift_date - (now() at time zone 'Asia/Bangkok')::date) > 1 then raise exception 'เลือกวันของกะไม่ถูกต้อง'; end if;
  return new;
end $$;
drop trigger if exists shift_note_guard on public.shift_notes;
create trigger shift_note_guard before insert on public.shift_notes for each row execute function public.shift_note_guard();
create or replace function public.shift_mark(p_id bigint, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me text := public.my_email();
begin
  if not coalesce(public.cur_any(), false) then raise exception 'ไม่มีสิทธิ์ใช้งานระบบ'; end if;
  update public.shift_notes set acks = case when acks @> jsonb_build_array(jsonb_build_object('e', me)) or created_by = me then acks else acks || jsonb_build_object('e', me, 'at', now()) end,
    done_by = case when p_done and follow then coalesce(done_by, me) else done_by end, done_at = case when p_done and follow then coalesce(done_at, now()) else done_at end where id = p_id;
end $$;
revoke execute on function public.shift_mark(bigint, boolean) from public;
grant execute on function public.shift_mark(bigint, boolean) to anon, authenticated;

-- ---------- สิทธิ์ ----------
do $$ declare t text; p record; begin
  foreach t in array array['vendor_reviews','contracts','budgets','bookings','shift_notes'] loop
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop execute format('drop policy %I on public.%I', p.policyname, t); end loop;
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
create policy vr_read   on public.vendor_reviews for select to authenticated using (public.cur_member());
create policy vr_insert on public.vendor_reviews for insert to authenticated with check (public.can_review(request_id));
create policy vr_update on public.vendor_reviews for update to authenticated using (public.cur_admin() or (public.cur_member() and created_by = public.my_email())) with check (public.cur_member());
create policy ct_read   on public.contracts for select to authenticated using (public.cur_member());
create policy ct_write  on public.contracts for all    to authenticated using (public.can_plan()) with check (public.can_plan());
create policy bg_read   on public.budgets for select to authenticated using (public.cur_member());
create policy bg_write  on public.budgets for all    to authenticated using (public.can_plan()) with check (public.can_plan());
create policy bk_read   on public.bookings for select to authenticated using (public.cur_any());
create policy bk_insert on public.bookings for insert to authenticated with check (public.cur_any());
create policy bk_delete on public.bookings for delete to authenticated using (public.cur_any() and (booked_by = public.my_email() or public.can_fd(machine_no)));
create policy sn_read   on public.shift_notes for select to authenticated using (public.cur_any());
create policy sn_insert on public.shift_notes for insert to authenticated with check (public.cur_any());
create policy sn_delete on public.shift_notes for delete to authenticated using (public.cur_admin() or (public.cur_any() and created_by = public.my_email()));
grant select, insert, update on public.vendor_reviews to authenticated;
grant select, insert, update, delete on public.contracts, public.budgets to authenticated;
grant select, insert, delete on public.bookings, public.shift_notes to authenticated;
