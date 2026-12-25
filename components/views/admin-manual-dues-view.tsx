"use client";

import { useEffect, useState } from "react";

import AdminShell, { AdminTopbar } from "@/components/layout/admin-shell";
import { Field, Loading, Notice } from "@/components/ui/primitives";
import { DuesSummaryCard, DuesTable } from "@/components/views/member-shared";
import { canReviewFinance } from "@/lib/auth";
import { getDuesSummary, listDuesByMember, previewManualDues, recordManualDues } from "@/lib/data/dues";
import { listMembers, type AdminMemberRow } from "@/lib/data/members";
import { formatPeriod, formatRupiah } from "@/lib/format";
import { useData } from "@/lib/hooks";
import type { DuesSummary } from "@/lib/types";

/** Admin: catat uang kas yang dibayar di luar aplikasi: pilih anggota + bulan terakhir bayar. */
export function AdminManualDuesView() {
  return <AdminShell>{(session) => <ManualDues allowed={canReviewFinance(session.role)} />}</AdminShell>;
}

/** Semua bulan "YYYY-MM" dari `start` sampai 12 bulan setelah bulan berjalan. */
function monthOptions(start: string) {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 12, 1);
  const [y, m] = start.split("-").map(Number);
  const list: string[] = [];
  for (let d = new Date(y, m - 1, 1); d <= last; d.setMonth(d.getMonth() + 1)) {
    list.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return list;
}

function ManualDues({ allowed }: { allowed: boolean }) {
  const [member, setMember] = useState<AdminMemberRow | null>(null);

  return (
    <>
      <AdminTopbar
        title="Update Kas Manual"
        subtitle={
          <p className="text-body-sm">
            Untuk pembayaran di luar aplikasi: pilih anggota, lalu pilih bulan terakhir yang sudah dibayar.
          </p>
        }
      />
      {!allowed ? (
        <Notice>Update kas manual hanya dapat dilakukan oleh Admin Finance atau Superadmin.</Notice>
      ) : member ? (
        <MemberDues key={member.id} member={member} onChangeMember={() => setMember(null)} />
      ) : (
        <MemberPicker onPick={setMember} />
      )}
    </>
  );
}

function MemberPicker({ onPick }: { onPick: (m: AdminMemberRow) => void }) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(query), 300);
    return () => clearTimeout(t);
  }, [query]);
  const { data, error } = useData(() => listMembers({ page: 1, pageSize: 10, status: "all", query: search }), [search]);

  return (
    <section className="stack max-w-[640px] gap-3">
      <Field id="m-search" label="Pilih anggota">
        <input
          id="m-search"
          className="input"
          type="search"
          placeholder="Cari nama / email / no. anggota"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </Field>
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Loading />}
      {data && data.rows.length === 0 && <p className="text-body-sm">Tidak ada anggota yang cocok.</p>}
      {data && data.rows.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {data.rows.map((m) => (
            <li key={m.id} className="card-flat row items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-body-sm font-semibold text-gold-100">{m.fullName}</div>
                <div className="text-caption break-words">
                  {m.memberNumber} · {m.email}
                  {m.status !== "active" && " · tidak aktif"}
                </div>
              </div>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => onPick(m)}>
                Pilih
              </button>
            </li>
          ))}
        </ul>
      )}
      {data && data.total > data.rows.length && (
        <p className="text-caption">
          Menampilkan {data.rows.length} dari {data.total} anggota. Ketik untuk mempersempit.
        </p>
      )}
    </section>
  );
}

function MemberDues({ member, onChangeMember }: { member: AdminMemberRow; onChangeMember: () => void }) {
  const [version, setVersion] = useState(0);
  const [success, setSuccess] = useState<string | null>(null);
  const { data, error } = useData(
    () => Promise.all([getDuesSummary(member.id), listDuesByMember(member.id)]),
    [member.id, version],
  );

  return (
    <div className="stack gap-6">
      <div className="card-flat row max-w-[640px] items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-body font-semibold text-gold-100">{member.fullName}</div>
          <div className="text-caption break-words">
            {member.memberNumber} · {member.email}
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-secondary" onClick={onChangeMember}>
          Ganti anggota
        </button>
      </div>
      {success && <Notice tone="success">{success}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="flex flex-col items-start gap-6 xl:flex-row">
            <div className="w-full max-w-[640px] xl:w-[360px]">
              <DuesSummaryCard summary={data[0]} />
            </div>
            <RecordForm
              member={member}
              summary={data[0]}
              version={version}
              onSaved={(message) => {
                setSuccess(message);
                setVersion((v) => v + 1);
              }}
            />
          </div>
          <section className="stack gap-3">
            <h2 className="text-h2 text-[18px]">Riwayat Uang Kas</h2>
            <DuesTable dues={data[1]} />
          </section>
        </>
      )}
    </div>
  );
}

function RecordForm({
  member,
  summary,
  version,
  onSaved,
}: {
  member: AdminMemberRow;
  summary: DuesSummary;
  version: number;
  onSaved: (message: string) => void;
}) {
  const [through, setThrough] = useState("");
  const [preview, setPreview] = useState<{ through: string; periods: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    setPreview(null);
    if (!through) return;
    let alive = true;
    previewManualDues(member.id, through)
      .then((periods) => alive && setPreview({ through, periods }))
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : "Gagal memuat pratinjau."));
    return () => {
      alive = false;
    };
  }, [member.id, through, version]);

  const periods = preview && preview.through === through ? preview.periods : null;
  const total = (periods?.length ?? 0) * summary.monthlyAmount;

  const save = async () => {
    if (!periods?.length) return;
    const question = `Catat ${periods.length} bulan (${formatRupiah(total)}) sebagai lunas untuk ${member.fullName}? Tindakan ini tidak bisa dibatalkan dari aplikasi.`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(null);
    try {
      const months = await recordManualDues(member.id, through);
      setThrough("");
      onSaved(`${months} bulan uang kas tercatat lunas sampai ${formatPeriod(through)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack w-full max-w-[640px] gap-4">
      <Field id="m-through" label="Bulan terakhir bayar">
        <select id="m-through" className="input" value={through} onChange={(e) => setThrough(e.target.value)}>
          <option value="">Pilih bulan</option>
          {monthOptions(summary.startPeriod).map((p) => (
            <option key={p} value={p}>
              {formatPeriod(p)}
            </option>
          ))}
        </select>
      </Field>
      {through && !periods && !error && <Loading />}
      {periods && periods.length === 0 && (
        <Notice>Semua bulan sampai {formatPeriod(through)} sudah dibayar atau sedang menunggu verifikasi.</Notice>
      )}
      {periods && periods.length > 0 && (
        <div className="stack gap-1">
          <div className="text-caption">Akan dicatat lunas</div>
          <div className="text-body-sm text-gold-100">{periods.map(formatPeriod).join(", ")}</div>
          <div className="text-body-sm">
            {periods.length} bulan · {formatRupiah(total)}
          </div>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <button type="button" className="btn btn-primary" disabled={busy || !periods?.length} onClick={save}>
        {busy ? "Menyimpan…" : "Simpan"}
      </button>
    </section>
  );
}
