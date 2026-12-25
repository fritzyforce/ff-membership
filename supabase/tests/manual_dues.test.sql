-- pgTAP: update uang kas manual oleh admin.
begin;
select plan(11);

delete from public.dues_payments;
delete from public.re_registrations;
delete from public.recruitments;
delete from public.audit_log;
delete from public.profiles;
delete from public.members;

insert into public.account_provisioning (email, role, display_name) values
  ('fin@test.local', 'admin_finance', 'Finance Test'),
  ('adm@test.local', 'admin', 'Admin Test');
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'fin@test.local'),
  ('00000000-0000-0000-0000-0000000000e2', 'adm@test.local');
insert into public.members (member_number, source, full_name, email, line_id, dues_start_period) values
  ('FF-721', 'recruitment', 'Anggota Kas', 'k1@test.local', 'k1',
   to_char((now() at time zone 'Asia/Jakarta') - interval '4 month', 'YYYY-MM'));
select set_config('test.m', (select id::text from public.members where member_number = 'FF-721'), true);
select set_config('test.p' || n, to_char((now() at time zone 'Asia/Jakarta') - make_interval(months => n), 'YYYY-MM'), true)
  from generate_series(0, 5) n;
select set_config('test.far', to_char((now() at time zone 'Asia/Jakarta') + interval '13 month', 'YYYY-MM'), true);

-- satu bulan di tengah sudah lunas -> harus dilewati dan memecah jadi dua rentang
with p as (
  insert into public.dues_payments (member_id, amount, status, source, period_from, period_to, months, reviewed_at, paid_at)
  values (current_setting('test.m')::uuid, 20000, 'paid', 'manual',
          current_setting('test.p2'), current_setting('test.p2'), 1, now(), current_date)
  returning id
)
insert into public.dues_payment_months (payment_id, member_id, period)
select id, current_setting('test.m')::uuid, current_setting('test.p2') from p;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
select throws_ok($$select public.admin_record_manual_dues(current_setting('test.m')::uuid, current_setting('test.p0'))$$,
  '42501', 'FORBIDDEN', 'admin biasa tidak bisa mencatat kas manual');
select throws_ok($$select public.admin_preview_manual_dues(current_setting('test.m')::uuid, current_setting('test.p0'))$$,
  '42501', 'FORBIDDEN', 'admin biasa tidak bisa pratinjau');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
select is(public.admin_preview_manual_dues(current_setting('test.m')::uuid, current_setting('test.p0')),
  array[current_setting('test.p4'), current_setting('test.p3'), current_setting('test.p1'), current_setting('test.p0')],
  'pratinjau: semua bulan belum lunas sampai bulan yang dipilih');
select throws_ok($$select public.admin_record_manual_dues(current_setting('test.m')::uuid, current_setting('test.far'))$$,
  'P0001', 'TOO_FAR_AHEAD', 'maksimal 12 bulan ke depan');
select throws_ok($$select public.admin_record_manual_dues(current_setting('test.m')::uuid, '2026-13')$$,
  'P0001', 'INVALID_PERIOD', 'format bulan divalidasi');
select throws_ok($$select public.admin_record_manual_dues(current_setting('test.m')::uuid, current_setting('test.p5'))$$,
  'P0001', 'NOTHING_TO_ADD', 'bulan sebelum mulai ditagih: tidak ada yang ditambahkan');
select is(public.admin_record_manual_dues(current_setting('test.m')::uuid, current_setting('test.p0')), 4,
  'mencatat 4 bulan');
select is((select count(*)::int from public.dues_payments
            where member_id = current_setting('test.m')::uuid and status = 'paid' and source = 'manual'), 3,
  'bulan berselang dicatat sebagai rentang terpisah');
select is((select arrears_count from public.get_dues_summary(current_setting('test.m')::uuid)), 0,
  'tidak ada tunggakan setelah dicatat');
select is((select sum(amount)::int from public.dues_payments where member_id = current_setting('test.m')::uuid), 100000,
  'nominal = jumlah bulan x iuran');
select throws_ok($$select public.admin_record_manual_dues(current_setting('test.m')::uuid, current_setting('test.p0'))$$,
  'P0001', 'NOTHING_TO_ADD', 'dipanggil ulang tidak menggandakan');

select * from finish();
rollback;
