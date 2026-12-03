import { useCallback, useEffect, useMemo, useState } from 'react'
import { DateRangePicker, type DateRangeValue } from './DateRangePicker'
import { supabase } from './lib/supabase'

type HistoryRow = {
  id: string
  kitchen_id: string
  transaction_date: string
  version: number
  created_at: string
  locked?: boolean
  payload?: {
    transaction?: { kpm?: string | number }
    totalRab?: number
    totalOpsHarian?: number
    totalOverall?: number
  }
}

type Draft = { kpm: string }
const todayIso = () => {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}
const formatDate = (value: string) => {
  const [year, month, day] = value.split('-')
  return day && month && year ? day + '-' + month + '-' + year : value
}
const formatNumber = (value: string | number) => new Intl.NumberFormat('id-ID').format(Number(value) || 0)

async function request<T>(token: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('maker-history', {
    body,
    headers: { Authorization: 'Bearer ' + token },
  })
  if (error || data?.error) throw new Error(data?.error ?? error?.message ?? 'Riwayat KPM gagal dimuat.')
  return data as T
}

export default function KpmHistoryPanel({ token, role, kitchenId, kitchenName, kitchens = [], showKitchenSelector = false, onKitchenChange }: {
  token: string
  role: 'admin' | 'accountant'
  kitchenId: string
  kitchenName: string
  kitchens?: Array<{ id: string; name: string }>
  showKitchenSelector?: boolean
  onKitchenChange?: (id: string) => void
}) {
  const today = useMemo(() => todayIso(), [])
  const [range, setRange] = useState<DateRangeValue>({ startDate: today, endDate: today })
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    if (!range.startDate || !range.endDate) return
    setBusy(true)
    setError('')
    try {
      const result = await request<{ histories: HistoryRow[] }>(token, {
        action: 'list',
        kitchen_id: kitchenId,
        date_from: range.startDate,
        date_to: range.endDate,
      })
      const kpmRows = (result.histories ?? []).map(row => ({
        ...row,
        locked: role !== 'admin' && Date.now() >= new Date(row.created_at).getTime() + 24 * 60 * 60 * 1000,
      }))
      setRows(kpmRows)
      setDrafts(Object.fromEntries(kpmRows.map(row => [row.id, {
        kpm: String(row.payload?.transaction?.kpm ?? ''),
      }])))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Riwayat KPM gagal dimuat.')
    } finally {
      setBusy(false)
    }
  }, [token, kitchenId, role, range.startDate, range.endDate])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const changed = useMemo(() => rows.flatMap(row => {
    const next = drafts[row.id]?.kpm ?? ''
    const previous = String(row.payload?.transaction?.kpm ?? '')
    if (next === previous) return []
    return [{ draft_id: row.id, expected_version: row.version, kpm: next }]
  }), [rows, drafts])

  async function saveBatch() {
    if (!changed.length || saving) return
    if (changed.some(item => !/^[0-9]{1,9}$/.test(item.kpm))) {
      setError('Jumlah KPM harus berupa bilangan bulat 0 sampai 999.999.999.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await request<{ updated_count: number }>(token, {
        action: 'kpm_batch_change',
        kitchen_id: kitchenId,
        items: changed,
      })
      setNotice(result.updated_count + ' riwayat KPM berhasil diperbarui. Perubahan tercatat di Timeline Riwayat Pencairan.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch edit KPM gagal disimpan.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-label="Riwayat KPM" className="mp-enterprise-history mp-history-dialog mx-auto flex min-w-0 w-full !max-w-none !max-h-none flex-col overflow-hidden rounded-xl border border-slate-700/80 bg-[#0b1422]">
      <header className="mp-history-header flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          {showKitchenSelector && kitchens.length > 0 && onKitchenChange ? (
            <label className="block w-[200px] min-w-0">
              <span className="sr-only">Pilih dapur</span>
              <select value={kitchenId} onChange={event => onKitchenChange(event.target.value)} aria-label="Pilih dapur riwayat KPM" className="mp-global-filter-control w-full">
                {kitchens.map(kitchen => <option key={kitchen.id} value={kitchen.id}>{kitchen.name}</option>)}
              </select>
            </label>
          ) : <strong className="truncate text-sm font-semibold text-slate-100">{kitchenName}</strong>}
        </div>
        <DateRangePicker className="mp-date-width-200" value={range} onChange={setRange} placeholder="Pilih rentang tanggal" active={Boolean(range.startDate && range.endDate)} />
      </header>

      {(error || notice) && (
        <div className="space-y-2 px-4 pt-3 sm:px-5">
          {error && <p role="alert" className="rounded-lg border border-rose-800/60 bg-rose-950/25 px-3 py-2.5 text-xs text-rose-200">{error}</p>}
          {notice && <p role="status" className="rounded-lg border border-teal-800/60 bg-teal-950/20 px-3 py-2.5 text-xs text-teal-100">{notice}</p>}
        </div>
      )}

      <div className="mp-history-body min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-400">{rows.length} catatan · {rows.filter(row => !String(row.payload?.transaction?.kpm ?? '')).length} belum diisi</p>
          <button type="button" onClick={() => void saveBatch()} disabled={!changed.length || saving} aria-label={saving ? 'Menyimpan perubahan' : 'Simpan perubahan'} title={saving ? 'Menyimpan perubahan' : 'Simpan perubahan'} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-sky-700 bg-sky-950/70 text-sky-200 transition hover:bg-sky-900 disabled:opacity-40">
            <svg viewBox="0 0 24 24" aria-hidden="true" className={`h-4 w-4 ${saving ? 'animate-pulse' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 3h12l4 4v14H3V3h2Z" />
              <path d="M7 3v6h10V3M7 21v-8h10v8" />
            </svg>
          </button>
        </div>
        {busy ? (
          <p className="py-8 text-center text-xs text-slate-400">Memuat riwayat KPM...</p>
        ) : rows.length ? (
          <div className="space-y-2">
            {rows.map(row => {
              const draft = drafts[row.id] ?? { kpm: String(row.payload?.transaction?.kpm ?? '') }
              const locked = Boolean(row.locked)
              return (
                <div key={row.id} className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-slate-800 bg-slate-900/55 p-3 sm:grid-cols-[minmax(150px,1fr)_180px_minmax(100px,auto)] sm:items-center">
                  <div>
                    <p className="text-xs font-semibold text-slate-100">{formatDate(row.transaction_date)}</p>
                    <p className="mt-1 text-[10px] text-slate-500">{!String(row.payload?.transaction?.kpm ?? '') ? 'Belum diisi' : 'Terisi'} · {locked ? 'Terkunci' : 'Update ' + row.version}</p>
                  </div>
                  <label className="block min-w-0">
                    <span className="sr-only">Jumlah KPM tanggal {formatDate(row.transaction_date)}</span>
                    <input type="text" inputMode="numeric" placeholder="Belum diisi" value={draft.kpm === '' ? '' : formatNumber(draft.kpm)} onChange={event => setDrafts(current => ({ ...current, [row.id]: { kpm: event.target.value.replace(/[^0-9]/g, '').slice(0, 9) } }))} disabled={saving || locked} className="h-9 w-full max-w-[180px] justify-self-end rounded-md border border-slate-700 bg-slate-950 px-3 text-right text-xs font-semibold tabular-nums text-slate-100 outline-none placeholder:font-normal placeholder:text-slate-600 focus:border-sky-600 disabled:opacity-50" />
                  </label>
                  <p className="text-[10px] text-slate-500 sm:text-right">{locked ? 'Hanya Admin dapat revisi' : 'Perubahan masuk Timeline'}</p>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-700/80 bg-slate-900/25 px-4 py-10 text-center">
            <p className="text-sm font-semibold text-slate-300">Belum ada riwayat KPM</p>
            <p className="mt-1 text-xs text-slate-500">Pilih rentang tanggal lain atau simpan pencairan yang sudah memiliki jumlah KPM.</p>
          </div>
        )}
      </div>
    </section>
  )
}
