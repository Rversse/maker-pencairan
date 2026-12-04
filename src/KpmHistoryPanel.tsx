import { useCallback, useEffect, useMemo, useState } from 'react'
import SkeletonRows from './SkeletonRows'
import { DateRangePicker, type DateRangeValue } from './DateRangePicker'
import { supabase } from './lib/supabase'

type DailyRecord = {
  id: string
  kitchen_id: string
  kpm_date: string
  jumlah_kpm: number
  initial_value: number | null
  initial_source: 'PENCAIRAN' | 'RIWAYAT' | 'LEGACY_DRAFT_UNVERIFIED' | null
  latest_source: 'PENCAIRAN' | 'RIWAYAT' | 'LEGACY_DRAFT_UNVERIFIED' | null
  version: number
  created_at: string
  updated_at: string
}
type DailyRow = { date: string; value: string; savedValue: string; record?: DailyRecord }

const todayIso = () => {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}
const formatDate = (value: string) => {
  const [year, month, day] = value.split('-')
  return day && month && year ? day + '-' + month + '-' + year : value
}
const formatNumber = (value: string | number) => new Intl.NumberFormat('id-ID').format(Number(value) || 0)
const isWeekday = (date: Date) => date.getUTCDay() !== 0 && date.getUTCDay() !== 6
function businessDates(from: string, to: string) {
  if (!from || !to || from > to) return []
  const cursor = new Date(from + 'T00:00:00Z')
  const end = new Date(to + 'T00:00:00Z')
  const dates: string[] = []
  while (cursor <= end && dates.length < 100) {
    if (isWeekday(cursor)) dates.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return dates
}
async function request<T>(token: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('maker-history', {
    body,
    headers: { Authorization: 'Bearer ' + token },
  })
  if (error || data?.error) throw new Error(data?.error ?? error?.message ?? 'Riwayat KPM gagal dimuat.')
  return data as T
}

export default function KpmHistoryPanel({ token, kitchenId, kitchenName, kitchens = [], showKitchenSelector = false, onKitchenChange }: {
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
  const [rows, setRows] = useState<DailyRow[]>([])
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const dates = useMemo(() => businessDates(range.startDate, range.endDate), [range.startDate, range.endDate])
  const load = useCallback(async () => {
    if (!range.startDate || !range.endDate || !kitchenId) return
    setBusy(true)
    setError('')
    try {
      const result = await request<{ records: DailyRecord[] }>(token, {
        action: 'kpm_daily_list',
        kitchen_id: kitchenId,
        date_from: range.startDate,
        date_to: range.endDate,
      })
      const byDate = new Map((result.records ?? []).map(record => [record.kpm_date, record]))
      setRows(dates.map(date => {
        const record = byDate.get(date)
        const value = record ? String(record.jumlah_kpm) : ''
        return { date, value, savedValue: value, record }
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Riwayat KPM gagal dimuat.')
    } finally {
      setBusy(false)
    }
  }, [token, kitchenId, range.startDate, range.endDate, dates])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const changed = useMemo(() => rows.filter(row => row.value !== row.savedValue), [rows])
  const filled = rows.filter(row => row.savedValue !== '').length

  function updateValue(date: string, raw: string) {
    const value = raw.replace(/[^0-9]/g, '').slice(0, 9)
    setRows(current => current.map(row => row.date === date ? { ...row, value } : row))
  }

  async function saveBatch() {
    if (!changed.length || saving) return
    if (changed.some(row => !/^[0-9]{1,9}$/.test(row.value))) {
      setError('Jumlah KPM wajib diisi dengan bilangan bulat 0 sampai 999.999.999.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await request<{ updated_count: number }>(token, {
        action: 'kpm_daily_batch_save',
        kitchen_id: kitchenId,
        date_from: range.startDate,
        date_to: range.endDate,
        items: changed.map(row => ({ kpm_date: row.date, jumlah_kpm: row.value })),
      })
      setNotice(result.updated_count + ' tanggal KPM berhasil disimpan. Waktu dan nilai perubahan tercatat di audit.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch KPM gagal disimpan.')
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

      {(error || notice) && <div className="space-y-2 px-4 pt-3 sm:px-5">
        {error && <p role="alert" className="rounded-lg border border-rose-800/60 bg-rose-950/25 px-3 py-2.5 text-xs text-rose-200">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-teal-800/60 bg-teal-950/20 px-3 py-2.5 text-xs text-teal-100">{notice}</p>}
      </div>}

      <div className="mp-history-body min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-400">{filled} tanggal terisi · {rows.length - filled} belum diisi · Sabtu/Minggu dilewati</p>
          <button type="button" onClick={() => void saveBatch()} disabled={!changed.length || saving || busy} aria-label="Simpan perubahan KPM" title="Simpan perubahan KPM" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-sky-700 bg-sky-950/70 text-sky-200 transition hover:bg-sky-900 disabled:opacity-40">
            <svg viewBox="0 0 24 24" aria-hidden="true" className={`h-4 w-4 ${saving ? 'animate-pulse' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3h12l4 4v14H3V3h2Z" /><path d="M7 3v6h10V3M7 21v-8h10v8" /></svg>
          </button>
        </div>
        {busy ? <SkeletonRows count={5} className="py-2" /> : rows.length ? (
          <div className="space-y-2">
            {rows.map(row => <div key={row.date} className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-slate-800 bg-slate-900/55 p-3 sm:grid-cols-[minmax(150px,1fr)_130px] sm:items-center">
              <div>
                <p className="text-xs font-semibold text-slate-100">{formatDate(row.date)}</p>
                <p className="mt-1 text-[10px] text-slate-500">{!row.record ? 'Belum diisi' : row.record.initial_source === 'PENCAIRAN' ? 'Data Awal Pencairan: ' + formatNumber(row.record.initial_value ?? row.record.jumlah_kpm) + (row.record.jumlah_kpm !== (row.record.initial_value ?? row.record.jumlah_kpm) ? ' · Terbaru: ' + formatNumber(row.record.jumlah_kpm) : '') : row.record.latest_source === 'RIWAYAT' ? (row.record.initial_value === null ? 'Input susulan melalui Riwayat' : 'Data Awal: ' + formatNumber(row.record.initial_value) + ' · Terbaru: ' + formatNumber(row.record.jumlah_kpm)) : 'Asal data lama belum terverifikasi'}</p>
              </div>
              <label className="block min-w-0">
                <span className="sr-only">Jumlah KPM tanggal {formatDate(row.date)}</span>
                <input type="text" inputMode="numeric" placeholder="Belum diisi" value={row.value === '' ? '' : formatNumber(row.value)} onChange={event => updateValue(row.date, event.target.value)} disabled={saving} className="h-9 w-full rounded-md border border-slate-700 bg-slate-950 px-3 text-right text-xs font-semibold tabular-nums text-slate-100 outline-none placeholder:font-normal placeholder:text-slate-600 focus:border-sky-600 disabled:opacity-50" />
              </label>
            </div>)}
          </div>
        ) : <div className="rounded-xl border border-dashed border-slate-700/80 bg-slate-900/25 px-4 py-10 text-center"><p className="text-sm font-semibold text-slate-300">Tidak ada tanggal operasional</p><p className="mt-1 text-xs text-slate-500">Pilih rentang tanggal Senin sampai Jumat.</p></div>}
      </div>
    </section>
  )
}
