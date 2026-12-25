-- ---------------------------------------------------------------------------
-- Update uang kas manual oleh admin (mis. pembayaran tunai / transfer di luar aplikasi).
--
--   * Admin Finance / Superadmin memilih anggota + BULAN TERAKHIR BAYAR.
--   * Semua bulan yang belum tertutup dari dues_start_period sampai bulan itu dicatat lunas
--     (source 'manual', tanpa bukti). Bulan yang sudah lunas / menunggu verifikasi dilewati.
--   * Satu baris dues_payments per rentang bulan yang berurutan.
-- ---------------------------------------------------------------------------

alter table public.dues_payments drop constraint dues_payments_source_check;
alter table public.dues_payments add constraint dues_payments_source_check
  check (source in ('member', 're_registration', 'legacy_credit', 'recruitment', 'manual'));

alter table public.dues_payments drop constraint dues_payments_proof_required;
alter table public.dues_payments add constraint dues_payments_proof_required
  check (source in ('legacy_credit', 'manual') or proof_path is not null);

-- Bulan yang belum tertutup dari bulan awal penagihan sampai p_through (dipakai pratinjau & simpan).
create function public.dues_unpaid_through(p_member_id uuid, p_through text) returns text[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_start text;
begin
  if p_through is null or p_through !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'INVALID_PERIOD' using errcode = 'P0001';
  end if;
  if p_through > to_char((now() at time zone 'Asia/Jakarta') + interval '12 months', 'YYYY-MM') then
    raise exception 'TOO_FAR_AHEAD' using errcode = 'P0001';
  end if;
  select m.dues_start_period into v_start from public.members m where m.id = p_member_id;
  if v_start is null then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  return array(
    select to_char(g.m, 'YYYY-MM')
      from generate_series(to_date(v_start || '-01', 'YYYY-MM-DD'),
                           to_date(p_through || '-01', 'YYYY-MM-DD'), interval '1 month') g(m)
     where not exists (
       select 1 from public.dues_payment_months pm
        where pm.member_id = p_member_id and pm.period = to_char(g.m, 'YYYY-MM') and pm.active)
     order by g.m);
end;
$$;

create function public.admin_preview_manual_dues(p_member_id uuid, p_through text) returns text[]
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_finance_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return public.dues_unpaid_through(p_member_id, p_through);
end;
$$;

-- Mengembalikan jumlah bulan yang dicatat.
create function public.admin_record_manual_dues(p_member_id uuid, p_through text) returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_periods text[];
  v_monthly integer := public.dues_monthly_amount();
  v_today   date := (now() at time zone 'Asia/Jakarta')::date;
  v_pay     uuid;
  run       record;
begin
  if not public.is_finance_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- serialkan dengan pengajuan anggota (submit_dues_payment mengunci baris yang sama)
  perform 1 from public.members m where m.id = p_member_id for update;

  v_periods := public.dues_unpaid_through(p_member_id, p_through);
  if cardinality(v_periods) = 0 then
    raise exception 'NOTHING_TO_ADD' using errcode = 'P0001';
  end if;

  for run in
    select array_agg(t.period order by t.period) as periods
      from (
        -- bulan berurutan punya selisih (indeks bulan - nomor urut) yang sama
        select p as period,
               split_part(p, '-', 1)::integer * 12 + split_part(p, '-', 2)::integer
                 - row_number() over (order by p) as grp
          from unnest(v_periods) as p
      ) t
     group by t.grp
     order by 1
  loop
    insert into public.dues_payments (
      member_id, amount, status, proof_path, source, period_from, period_to, months,
      reviewed_by, reviewed_at, paid_at, paid_on
    ) values (
      p_member_id, v_monthly * cardinality(run.periods), 'paid', null, 'manual',
      run.periods[1], run.periods[cardinality(run.periods)], cardinality(run.periods),
      auth.uid(), now(), v_today, v_today
    ) returning id into v_pay;
    insert into public.dues_payment_months (payment_id, member_id, period)
    select v_pay, p_member_id, p from unnest(run.periods) as p;
  end loop;

  perform public.write_audit('dues.manual_added', 'member', p_member_id,
    jsonb_build_object('through', p_through, 'months', cardinality(v_periods),
                       'amount', v_monthly * cardinality(v_periods)));
  return cardinality(v_periods);
end;
$$;

revoke all on function public.dues_unpaid_through(uuid, text)      from public, anon, authenticated;
revoke all on function public.admin_preview_manual_dues(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_record_manual_dues(uuid, text)  from public, anon, authenticated;
grant execute on function public.admin_preview_manual_dues(uuid, text) to authenticated;
grant execute on function public.admin_record_manual_dues(uuid, text)  to authenticated;
