import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from './lib/supabase'
import { getMakerMasterData, type MakerKitchen } from './services/master-data'

type HistoryRow = {
  id: string
  kitchen_id: string
  title: string | null
  status: string
  transaction_date: string
  payload?: Record<string, unknown>
  created_at: string
  updated_at: string
}

type DashboardRange = { from: string; to: string }
type KitchenSummary = {
  id: string
  name: string
  rab: number
  ops: number
  total: number
  snapshots: number
}
type DailySummary = { date: string; rab: number; ops: number; total: number }

const todayIso = () => {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}
const shiftDate = (value: string, days: number) => {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0')].join('-')
}
const monthStart = (value: string) => value.slice(0, 7) + '-01'
const money = (value: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(value || 0)
const rupiah = (value: number) => 'Rp ' + money(value)
const dateLabel = (value: string, options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }) => {
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('id-ID', options).format(new Date(year, month - 1, day))
}
const amount = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}
const getTotals = (row: HistoryRow) => {
  const payload = row.payload ?? {}
  const rab = amount(payload.totalRab)
  const ops = amount(payload.totalOpsHarian)
  const total = amount(payload.totalOverall) || rab + ops
  return { rab, ops, total }
}

export default function Dashboard({ token }: { token: string }) {
  const today = useMemo(() => todayIso(), [])
  const [range, setRange] = useState<DashboardRange>({ from: today, to: today })
  const [customRange, setCustomRange] = useState(false)
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [kitchens, setKitchens] = useState<MakerKitchen[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setNotice('')
    try {
      const [historyResult, masterData] = await Promise.all([
        supabase.functions.invoke('maker-history', {
          body: { action: 'list', date_from: range.from, date_to: range.to },
          headers: { Authorization: 'Bearer ' + token }
        }),
        getMakerMasterData()
      ])
      if (historyResult.error || historyResult.data?.error) {
        throw new Error(historyResult.data?.error ?? historyResult.error?.message ?? 'Data pencairan gagal dimuat.')
      }
      const histories = (historyResult.data?.histories ?? []) as HistoryRow[]
      setRows(histories)
      setKitchens(masterData.kitchens.filter(kitchen => kitchen.is_active))
      if (histories.length >= 250) {
        setNotice('Hasil mencapai batas 250 snapshot dari server. Persempit rentang tanggal agar rekap lebih akurat.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dashboard gagal dimuat.')
    } finally {
      setLoading(false)
    }
  }, [token, range.from, range.to, refreshKey])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const totals = useMemo(() => rows.reduce((sum, row) => {
    const value = getTotals(row)
    sum.rab += value.rab
    sum.ops += value.ops
    sum.total += value.total
    return sum
  }, { rab: 0, ops: 0, total: 0 }), [rows])

  const kitchenSummary = useMemo(() => {
    const grouped = new Map<string, KitchenSummary>()
    kitchens.forEach(kitchen => grouped.set(kitchen.id, {
      id: kitchen.id, name: kitchen.name, rab: 0, ops: 0, total: 0, snapshots: 0
    }))
    rows.forEach(row => {
      const current = grouped.get(row.kitchen_id) ?? {
        id: row.kitchen_id,
        name: String(row.payload?.kitchenName ?? row.title ?? 'Dapur tidak dikenal'),
        rab: 0, ops: 0, total: 0, snapshots: 0
      }
      const value = getTotals(row)
      current.rab += value.rab
      current.ops += value.ops
      current.total += value.total
      current.snapshots += 1
      grouped.set(row.kitchen_id, current)
    })
    return [...grouped.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id'))
  }, [kitchens, rows])

  const dailySummary = useMemo(() => {
    const grouped = new Map<string, DailySummary>()
    rows.forEach(row => {
      const current = grouped.get(row.transaction_date) ?? { date: row.transaction_date, rab: 0, ops: 0, total: 0 }
      const value = getTotals(row)
      current.rab += value.rab
      current.ops += value.ops
      current.total += value.total
      grouped.set(row.transaction_date, current)
    })
    const result: DailySummary[] = []
    for (let date = range.from; date <= range.to; date = shiftDate(date, 1)) {
      result.push(grouped.get(date) ?? { date, rab: 0, ops: 0, total: 0 })
    }
    return result
  }, [rows, range.from, range.to])

  const maxDaily = Math.max(1, ...dailySummary.map(item => item.total))
  const latestRows = useMemo(() => [...rows].sort((a, b) =>
    b.transaction_date.localeCompare(a.transaction_date) || b.created_at.localeCompare(a.created_at)
  ).slice(0, 8), [rows])

  function choosePreset(preset: 'today' | 'yesterday' | '7days' | 'month') {
    setCustomRange(false)
    if (preset === 'today') setRange({ from: today, to: today })
    if (preset === 'yesterday') {
      const yesterday = shiftDate(today, -1)
      setRange({ from: yesterday, to: yesterday })
    }
    if (preset === '7days') setRange({ from: shiftDate(today, -6), to: today })
    if (preset === 'month') setRange({ from: monthStart(today), to: today })
  }

  function updateRange(key: 'from' | 'to', value: string) {
    setCustomRange(true)
    setRange(current => {
      const next = { ...current, [key]: value }
      if (next.from && next.to && next.from > next.to) {
        return key === 'from' ? { from: value, to: value } : { from: value, to: value }
      }
      return next
    })
  }

  return (
    <main className="mp-command-dashboard w-full min-w-0 space-y-5 p-4 sm:p-6 xl:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[.18em] text-sky-400">MONITORING PENCAIRAN</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-100 sm:text-3xl">Dashboard</h1>
          <p className="mt-1 text-sm text-slate-400">Ringkasan data Maker-Pencairan seluruh dapur.</p>
        </div>
        <button type="button" onClick={() => setRefreshKey(value => value + 1)} disabled={loading}
          className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-slate-500 disabled:opacity-50">
          {loading ? 'Memuat...' : 'Muat ulang'}
        </button>
      </div>

      <section className="rounded-xl border border-slate-700/80 bg-slate-900/45 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Periode pencairan</h2>
            <p className="mt-1 text-xs text-slate-500">Pilih satu hari atau rentang tanggal.</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ['today', 'Hari ini'],
              ['yesterday', 'Kemarin'],
              ['7days', '7 hari'],
              ['month', 'Bulan ini']
            ] as const).map(([key, label]) => (
              <button key={key} type="button" onClick={() => choosePreset(key)}
                className={'rounded-md border px-3 py-2 text-xs font-semibold transition ' + (!customRange && (
                  (key === 'today' && range.from === today && range.to === today) ||
                  (key === 'yesterday' && range.from === shiftDate(today, -1) && range.to === shiftDate(today, -1)) ||
                  (key === '7days' && range.from === shiftDate(today, -6) && range.to === today) ||
                  (key === 'month' && range.from === monthStart(today) && range.to === today)
                ) ? 'border-sky-500/70 bg-sky-500/10 text-sky-300' : 'border-slate-700 text-slate-400 hover:text-slate-200')}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
          <label className="block text-xs font-medium text-slate-400">Dari tanggal
            <input type="date" value={range.from} max={range.to} onChange={event => updateRange('from', event.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-200 outline-none focus:border-sky-500" />
          </label>
          <span className="hidden pb-3 text-xs text-slate-600 sm:block">sampai</span>
          <label className="block text-xs font-medium text-slate-400">Sampai tanggal
            <input type="date" value={range.to} min={range.from} max={today} onChange={event => updateRange('to', event.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-200 outline-none focus:border-sky-500" />
          </label>
        </div>
      </section>

      {error && <div className="rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="rounded-lg border border-amber-800/60 bg-amber-950/20 px-4 py-3 text-xs text-amber-200">{notice}</div>}

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Total RAB', value: totals.rab, detail: 'Nilai RAB tersimpan' },
          { label: 'Total OPS Maker', value: totals.ops, detail: 'Operasional dari Maker-Pencairan' },
          { label: 'Total Maker', value: totals.total, detail: 'RAB + OPS Maker' }
        ].map(card => (
          <article key={card.label} className="rounded-xl border border-slate-700/80 bg-slate-900/55 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{card.label}</p>
            <p className="mt-2 break-words text-xl font-bold tabular-nums text-slate-100 sm:text-2xl">{rupiah(card.value)}</p>
            <p className="mt-1 text-[11px] text-slate-500">{card.detail}</p>
          </article>
        ))}
        <article className="rounded-xl border border-slate-700/80 bg-slate-900/55 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Snapshot tersimpan</p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-slate-100">{money(rows.length)}</p>
          <p className="mt-1 text-[11px] text-slate-500">Jumlah data pencairan Maker</p>
        </article>
      </section>

      <section className="rounded-xl border border-slate-700/80 bg-slate-900/45 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Tren pencairan harian</h2>
            <p className="mt-1 text-xs text-slate-500">{dateLabel(range.from)} – {dateLabel(range.to)}</p>
          </div>
          <div className="flex items-center gap-3 text-[10px] text-slate-400">
            <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-sky-400" /> RAB</span>
            <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-cyan-800" /> OPS</span>
          </div>
        </div>
        <div className="mt-5 overflow-x-auto pb-2">
          <div className="flex min-w-max items-end gap-2" style={{ minHeight: 190 }}>
            {dailySummary.map(item => {
              const height = Math.max(item.total > 0 ? 5 : 1, Math.round((item.total / maxDaily) * 132))
              const rabHeight = item.total > 0 ? Math.round((item.rab / item.total) * height) : 0
              const opsHeight = Math.max(0, height - rabHeight)
              return (
                <div key={item.date} className="flex w-14 shrink-0 flex-col items-center justify-end gap-2">
                  <span className="text-[9px] tabular-nums text-slate-400">{item.total ? money(item.total / 1000000) + ' jt' : '—'}</span>
                  <div className="flex h-[136px] w-7 items-end overflow-hidden rounded-t-sm bg-slate-800">
                    <div className="flex w-full flex-col justify-end" style={{ height }}>
                      {opsHeight > 0 && <div className="w-full bg-cyan-800" style={{ height: opsHeight }} />}
                      {rabHeight > 0 && <div className="w-full bg-sky-400" style={{ height: rabHeight }} />}
                    </div>
                  </div>
                  <span className="text-[9px] text-slate-500">{dateLabel(item.date, { day: '2-digit', month: 'short' })}</span>
                </div>
              )
            })}
          </div>
        </div>
        {!loading && rows.length === 0 && <p className="mt-2 text-center text-xs text-slate-500">Belum ada data Maker pada periode ini.</p>}
      </section>

      <section className="rounded-xl border border-slate-700/80 bg-slate-900/45 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-100">Rekap per dapur</h2>
          <span className="text-[11px] text-slate-500">{kitchenSummary.length} dapur aktif</span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[650px] border-collapse text-left text-xs">
            <thead><tr className="border-b border-slate-700 text-[10px] uppercase tracking-wide text-slate-500">
              <th className="px-3 py-3 font-semibold">Dapur</th><th className="px-3 py-3 text-right font-semibold">RAB</th><th className="px-3 py-3 text-right font-semibold">OPS Maker</th><th className="px-3 py-3 text-right font-semibold">Total</th><th className="px-3 py-3 text-right font-semibold">Snapshot</th>
            </tr></thead>
            <tbody>
              {kitchenSummary.map(item => (
                <tr key={item.id} className="border-b border-slate-800/80 last:border-0">
                  <td className="px-3 py-3 font-medium text-slate-200">{item.name}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{rupiah(item.rab)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-300">{rupiah(item.ops)}</td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-100">{rupiah(item.total)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-400">{money(item.snapshots)}</td>
                </tr>
              ))}
              {!loading && kitchenSummary.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-500">Data dapur tidak tersedia.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-700/80 bg-slate-900/45 p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-slate-100">Pencairan terbaru</h2>
        <div className="mt-3 divide-y divide-slate-800">
          {latestRows.map(row => {
            const value = getTotals(row)
            const kitchenName = kitchens.find(kitchen => kitchen.id === row.kitchen_id)?.name ?? String(row.payload?.kitchenName ?? row.title ?? 'Dapur tidak dikenal')
            return (
              <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-1 last:pb-1">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-200">{kitchenName}</p>
                  <p className="mt-1 text-[11px] text-slate-500">{dateLabel(row.transaction_date)} · {row.status}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold tabular-nums text-slate-100">{rupiah(value.total)}</p>
                  <p className="mt-1 text-[10px] text-slate-500">RAB {rupiah(value.rab)} · OPS {rupiah(value.ops)}</p>
                </div>
              </div>
            )
          })}
          {!loading && latestRows.length === 0 && <p className="py-8 text-center text-xs text-slate-500">Belum ada pencairan tersimpan pada periode ini.</p>}
        </div>
      </section>

      <p className="text-[10px] leading-5 text-slate-500">
        Dashboard ini menghitung snapshot Maker-Pencairan yang tersimpan (RAB dan OPS Maker). Transaksi OPS - Pencairan Real berada pada modul terpisah dan tidak dijumlahkan di sini agar tidak mencampur sumber data.
      </p>
    </main>
  )
}
