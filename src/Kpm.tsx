import { useCallback, useEffect, useMemo, useState } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import { DateField, DateRangePicker, type DateRangeValue } from './DateRangePicker'

type KpmRecord = {
  id: string
  transaction_date: string
  jumlah_kpm: number
  version: number
  created_role: string
  edited_role: string | null
}

type KpmDraft = {
  transaction_date: string
  jumlah_kpm: string
}

const todayIso = () => {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}
const formatDate = (value: string) => {
  const [year, month, day] = value.split('-')
  return day && month && year ? day + '-' + month + '-' + year : value
}
const formatCount = (value: number | string) => new Intl.NumberFormat('id-ID').format(Number(value) || 0)

async function kpmRequest(token: string, body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('maker-history', {
    body,
    headers: { Authorization: 'Bearer ' + token },
  })
  if (error instanceof FunctionsHttpError) {
    const payload = await error.context.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error ?? error.message ?? 'Permintaan KPM gagal.')
  }
  if (error || data?.error) throw new Error(data?.error ?? error?.message ?? 'Permintaan KPM gagal.')
  return data
}

export default function KpmPage({ token, kitchenId, kitchenName }: {
  token: string
  kitchenId: string
  kitchenName: string
}) {
  const today = useMemo(() => todayIso(), [])
  const [entryDate, setEntryDate] = useState(today)
  const [jumlahKpm, setJumlahKpm] = useState('')
  const [frequentAmounts, setFrequentAmounts] = useState<Array<{ jumlah_kpm: number; frequency: number }>>([])
  const [range, setRange] = useState<DateRangeValue>({ startDate: today, endDate: today })
  const [records, setRecords] = useState<KpmRecord[]>([])
  const [drafts, setDrafts] = useState<Record<string, KpmDraft>>({})
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const loadFrequentAmounts = useCallback(async () => {
    try {
      const data = await kpmRequest(token, {
        action: 'kpm_frequent_amounts',
        kitchen_id: kitchenId,
        min_frequency: 5,
      })
      setFrequentAmounts(Array.isArray(data.amounts) ? data.amounts : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Opsi jumlah KPM gagal dimuat.')
    }
  }, [token, kitchenId])

  const loadRecords = useCallback(async () => {
    if (!range.startDate || !range.endDate) return
    setLoading(true)
    try {
      const data = await kpmRequest(token, {
        action: 'kpm_list',
        kitchen_id: kitchenId,
        date_from: range.startDate,
        date_to: range.endDate,
      })
      const nextRecords = Array.isArray(data.records) ? data.records as KpmRecord[] : []
      setRecords(nextRecords)
      setDrafts(Object.fromEntries(nextRecords.map(record => [record.id, {
        transaction_date: record.transaction_date,
        jumlah_kpm: String(record.jumlah_kpm),
      }])))
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Riwayat KPM gagal dimuat.')
    } finally {
      setLoading(false)
    }
  }, [token, kitchenId, range.startDate, range.endDate])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadFrequentAmounts() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadFrequentAmounts])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadRecords() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadRecords])

  const changedRecords = useMemo(() => records.flatMap(record => {
    const draft = drafts[record.id]
    if (!draft) return []
    const jumlah = draft.jumlah_kpm.trim() === '' ? Number.NaN : Number(draft.jumlah_kpm)
    if (draft.transaction_date === record.transaction_date && jumlah === record.jumlah_kpm) return []
    return [{
      id: record.id,
      transaction_date: draft.transaction_date,
      jumlah_kpm: jumlah,
      expected_version: record.version,
    }]
  }), [records, drafts])

  async function createRecord() {
    if (!entryDate) {
      setError('Tanggal KPM wajib dipilih.')
      return
    }
    if (!/^\d{1,9}$/.test(jumlahKpm)) {
      setError('Jumlah KPM harus berupa bilangan bulat 0 sampai 999.999.999.')
      return
    }
    setSaving(true)
    setError('')
    setMessage('')
    try {
      await kpmRequest(token, {
        action: 'kpm_create',
        kitchen_id: kitchenId,
        transaction_date: entryDate,
        jumlah_kpm: Number(jumlahKpm),
      })
      setJumlahKpm('')
      setMessage('Data KPM tanggal ' + formatDate(entryDate) + ' berhasil disimpan.')
      await Promise.all([loadRecords(), loadFrequentAmounts()])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Data KPM gagal disimpan.')
    } finally {
      setSaving(false)
    }
  }

  async function saveBatch() {
    if (!changedRecords.length || saving) return
    if (changedRecords.some(item => !item.transaction_date || !Number.isInteger(item.jumlah_kpm) || item.jumlah_kpm < 0 || item.jumlah_kpm > 999999999)) {
      setError('Periksa kembali tanggal dan jumlah KPM pada baris yang diubah.')
      return
    }
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const data = await kpmRequest(token, {
        action: 'kpm_batch_update',
        kitchen_id: kitchenId,
        items: changedRecords,
      })
      setMessage(String(data.updated_count ?? changedRecords.length) + ' data KPM berhasil diperbarui sekaligus.')
      await Promise.all([loadRecords(), loadFrequentAmounts()])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Perubahan KPM gagal disimpan.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="mp-maker-workspace min-h-screen bg-slate-950 p-3 text-white sm:p-5">
      <div className="mx-auto w-full max-w-none space-y-4">
        <section aria-label="Input Jumlah KPM" className="rounded-xl border border-slate-700/80 bg-[#0b1422] p-4">
          <header className="mb-4">
            <h1 className="text-sm font-semibold text-slate-100">Input Jumlah KPM</h1>
            <p className="mt-1 text-xs text-slate-400">{kitchenName}</p>
          </header>
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[190px_minmax(160px,240px)_auto] sm:items-end">
            <label className="block min-w-0">
              <span className="mb-1.5 block text-[11px] font-medium text-slate-400">Tanggal</span>
              <DateField value={entryDate} onChange={setEntryDate} ariaLabel="Tanggal input KPM" className="w-full" disabled={saving} />
            </label>
            <label className="block min-w-0">
              <span className="mb-1.5 block text-[11px] font-medium text-slate-400">Jumlah KPM</span>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                max="999999999"
                step="1"
                value={jumlahKpm}
                onChange={event => setJumlahKpm(event.target.value.replace(/[^0-9]/g, '').slice(0, 9))}
                onKeyDown={event => { if (event.key === 'Enter') void createRecord() }}
                aria-label="Jumlah KPM"
                placeholder="Masukkan jumlah"
                className="h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-right text-sm font-semibold tabular-nums text-white outline-none placeholder:text-slate-500 focus:border-sky-600"
                disabled={saving}
              />
            </label>
            <button type="button" onClick={() => void createRecord()} disabled={saving} className="h-10 rounded-lg bg-sky-600 px-4 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50">{saving ? 'Menyimpan...' : 'Simpan'}</button>
          </div>
          {frequentAmounts.length > 0 && (
            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2" aria-label="Jumlah KPM yang sering digunakan">
              <span className="text-[11px] font-medium text-slate-400">Sering digunakan:</span>
              {frequentAmounts.map(item => (
                <button key={item.jumlah_kpm} type="button" onClick={() => setJumlahKpm(String(item.jumlah_kpm))} title={item.frequency + ' kali tersimpan'} className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-slate-200 transition hover:border-sky-600 hover:text-white">
                  {formatCount(item.jumlah_kpm)}
                </button>
              ))}
            </div>
          )}
        </section>

        <section aria-label="Riwayat Jumlah KPM" className="overflow-hidden rounded-xl border border-slate-700/80 bg-[#0b1422]">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 px-4 py-3.5 sm:px-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Riwayat Jumlah KPM</h2>
              <p className="mt-1 text-[11px] text-slate-400">{kitchenName}</p>
            </div>
            <DateRangePicker className="mp-date-width-200" value={range} onChange={setRange} placeholder="Pilih rentang tanggal" active={Boolean(range.startDate && range.endDate)} />
          </header>
          <div className="space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-400">{records.length} catatan pada rentang tanggal terpilih</p>
              <button type="button" onClick={() => void saveBatch()} disabled={!changedRecords.length || saving} className="h-9 rounded-lg border border-sky-700 bg-sky-950/70 px-3 text-xs font-semibold text-sky-200 transition hover:bg-sky-900 disabled:opacity-40">
                {saving ? 'Menyimpan...' : 'Simpan perubahan' + (changedRecords.length ? ' (' + changedRecords.length + ')' : '')}
              </button>
            </div>
            {loading ? <p className="py-6 text-center text-xs text-slate-400">Memuat riwayat KPM...</p> : records.length ? (
              <div className="space-y-2">
                {records.map(record => {
                  const draft = drafts[record.id] ?? { transaction_date: record.transaction_date, jumlah_kpm: String(record.jumlah_kpm) }
                  return (
                    <div key={record.id} className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-slate-800 bg-slate-900/55 p-3 sm:grid-cols-[minmax(160px,220px)_minmax(140px,220px)_1fr] sm:items-center">
                      <label className="block min-w-0">
                        <span className="mb-1 block text-[10px] text-slate-500">Tanggal</span>
                        <input type="date" value={draft.transaction_date} onChange={event => setDrafts(current => ({ ...current, [record.id]: { ...draft, transaction_date: event.target.value } }))} disabled={saving} className="h-9 w-full min-w-0 rounded-md border border-slate-700 bg-slate-950 px-2 text-xs text-slate-200 outline-none focus:border-sky-600" />
                      </label>
                      <label className="block min-w-0">
                        <span className="mb-1 block text-[10px] text-slate-500">Jumlah KPM</span>
                        <input type="number" min="0" max="999999999" step="1" value={draft.jumlah_kpm} onChange={event => setDrafts(current => ({ ...current, [record.id]: { ...draft, jumlah_kpm: event.target.value.replace(/[^0-9]/g, '').slice(0, 9) } }))} disabled={saving} className="h-9 w-full min-w-0 rounded-md border border-slate-700 bg-slate-950 px-2 text-right text-xs font-semibold tabular-nums text-slate-100 outline-none focus:border-sky-600" />
                      </label>
                      <p className="text-[10px] text-slate-500 sm:text-right">Versi data {record.version}</p>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-700 px-4 py-10 text-center text-xs text-slate-400">Belum ada data KPM pada rentang tanggal ini.</div>
            )}
          </div>
        </section>
        {error && <p role="alert" className="rounded-lg border border-rose-900/60 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">{error}</p>}
        {message && <p role="status" className="rounded-lg border border-emerald-900/60 bg-emerald-950/20 px-3 py-2 text-xs text-emerald-300">{message}</p>}
      </div>
    </main>
  )
}
