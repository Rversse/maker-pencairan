import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import { DateField } from './DateRangePicker'

type BaseProps = {
  token: string
  kitchenId: string
  kitchenName: string
  transactionDate: string
  dateFrom?: string
  dateTo?: string
}
const money = (value: string | number) => new Intl.NumberFormat('id-ID').format(Number(value) || 0)
const digits = (value: string) => value.replace(/\D/g, '')
const dateLabel = (value: string) => {
  const [year, month, day] = value.split('-')
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  return day && month && year ? day + '-' + (months[Number(month) - 1] ?? month) + '-' + year : value
}
async function request(token: string, body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('maker-history', {
    body,
    headers: { Authorization: 'Bearer ' + token }
  })
  if (error instanceof FunctionsHttpError) {
    const payload = await error.context.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error ?? error.message ?? 'OPS REAL gagal diproses.')
  }
  if (error || data?.error) throw new Error(data?.error ?? error?.message ?? 'OPS REAL gagal diproses.')
  return data
}

type OpsRealModalMode = 'create' | 'edit'

export function OpsRealModal({ token, kitchenId, transactionDate, onTransactionDateChange, onClose, onSaved, initialAmount = '', initialNote = '', initialVersion = 0, transactionId, mode = 'create', showClose = mode === 'edit' }: BaseProps & {
  onClose?: () => void
  onSaved: () => void
  showClose?: boolean
  onTransactionDateChange?: (value: string) => void
  initialAmount?: string
  initialNote?: string
  initialVersion?: number
  transactionId?: string
  mode?: OpsRealModalMode
}) {
  const [amount, setAmount] = useState(initialAmount)
  const [note, setNote] = useState(initialNote)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [frequentAmounts, setFrequentAmounts] = useState<Array<{ amount: number; frequency: number }>>([])
  const [frequentAmountsError, setFrequentAmountsError] = useState('')

  const loadFrequentAmounts = useCallback(async () => {
    if (mode !== 'create') return
    try {
      const data = await request(token, {
        action: 'ops_real_frequent_amounts',
        kitchen_id: kitchenId,
        transaction_date: transactionDate,
        min_frequency: 5
      })
      setFrequentAmounts(Array.isArray(data.amounts) ? data.amounts : [])
      setFrequentAmountsError('')
    } catch (err) {
      setFrequentAmountsError(err instanceof Error ? err.message : 'Rekomendasi nominal gagal dimuat.')
    }
  }, [token, kitchenId, transactionDate, mode])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadFrequentAmounts() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadFrequentAmounts])

  useEffect(() => {
    const field = noteRef.current
    if (!field) return
    field.style.height = 'auto'
    field.style.height = `${Math.max(field.scrollHeight, 40)}px`
  }, [note])
  async function save() {
    const value = digits(amount)
    if (!value || Number(value) <= 0) {
      setError('Masukkan nominal lebih dari Rp 0.')
      return
    }
    if (Number(value) > 999999999) {
      setError('Maksimum nominal OPS Real Rp999.999.999.')
      return
    }
    if (!note.trim()) {
      setError('Catatan wajib diisi.')
      return
    }
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      await request(token, {
        action: mode === 'create' ? 'ops_real_create' : 'ops_real_update',
        kitchen_id: kitchenId,
        transaction_date: transactionDate,
        ...(mode === 'edit' ? { transaction_id: transactionId } : {}),
        amount: value,
        note,
        expected_version: initialVersion
      })
      if (mode === 'create') {
        setAmount('')
        setNote('')
        setSuccess('Transaksi OPS Real berhasil disimpan.')
      }
      if (mode === 'create') void loadFrequentAmounts()
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OPS REAL gagal disimpan.')
    } finally {
      setBusy(false)
    }
  }
  return (
      <section aria-label="Form OPS Real" className={`mp-ops-real-dialog w-full !max-w-none !shadow-none rounded-xl border border-slate-700 bg-[#111b2a] p-4 ${error === 'Catatan wajib diisi.' ? 'mp-ops-real-note-error' : ''}`}>
        <div className={`mp-ops-real-form-row mb-3 grid min-w-0 items-center gap-3 ${showClose ? "grid-cols-[170px_minmax(150px,220px)_minmax(220px,1fr)_36px]" : "grid-cols-[170px_minmax(150px,220px)_minmax(220px,1fr)]"}`}>
          <DateField
            value={transactionDate}
            onChange={value => onTransactionDateChange?.(value)}
            ariaLabel="Tanggal input OPS Real"
            disabled={!onTransactionDateChange || busy}
            className="mp-date-width-170"
          />
          <div className="flex h-10 min-w-0 items-center gap-3 rounded-lg border border-slate-700 bg-slate-950 px-3 transition focus-within:border-slate-700">
            <span className="shrink-0 text-xs font-semibold text-slate-500">Rp</span>
            <input
              id="mp-ops-real-amount"
              inputMode="numeric"
              value={amount ? money(digits(amount)) : ''}
              onChange={event => {
                const next = digits(event.target.value)
                if (next.length > 9) {
                  setAmount(next.slice(0, 9))
                  setError('Maksimum nominal OPS Real Rp999.999.999.')
                  return
                }
                setAmount(next)
                setError('')
              }}
              onKeyDown={event => { if (event.key === 'Enter') void save() }}
              aria-label="Nominal OPS Real"
              className="mp-ops-real-amount-control h-full min-h-0 min-w-0 w-full border-0 bg-transparent p-0 text-right text-sm font-semibold tabular-nums text-white outline-none shadow-none placeholder:text-slate-500"
            />
          </div>
          <textarea
            ref={noteRef}
            id="mp-ops-real-note"
            rows={1}
            value={note}
            onChange={event => setNote(event.target.value)}
            placeholder="Catatan wajib diisi"
            aria-label="Catatan OPS Real"
            className="mp-ops-real-note-control block min-h-[40px] w-full min-w-0 max-w-full box-border resize-none overflow-hidden rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm font-normal leading-relaxed text-white outline-none placeholder:text-slate-500 focus:border-slate-700 [overflow-wrap:anywhere]"
          />
          {showClose && <button type="button" onClick={onClose} disabled={busy} aria-label="Tutup" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-700 bg-slate-900 text-base text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50">×</button>}
        </div>
        {mode === 'create' && frequentAmounts.length > 0 && (
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2" aria-label="Nominal OPS Real yang sering digunakan">
            <span className="text-[11px] font-medium text-slate-400">Sering digunakan:</span>
            {frequentAmounts.map(item => (
              <button
                key={item.amount}
                type="button"
                onClick={() => { setAmount(String(item.amount)); setError('') }}
                title={item.frequency + ' kali tersimpan'}
                className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-slate-200 transition hover:border-sky-600 hover:text-white"
              >
                Rp {money(item.amount)}
              </button>
            ))}
          </div>
        )}
        {frequentAmountsError && mode === 'create' && <p role="status" className="mt-1 text-[10px] text-slate-500">{frequentAmountsError}</p>}
        {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
        {success && <p role="status" className="mt-2 text-xs text-emerald-300">{success}</p>}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" data-button-kind="primary" disabled={busy} onClick={() => void save()} className="h-8 min-w-[81px] rounded-lg px-2.5 text-xs font-semibold disabled:opacity-40">{busy ? 'Menyimpan...' : 'Simpan'}</button>
        </div>
      </section>
  )
}

type OpsRealRecord = {
  id: string
  transaction_date: string
  amount: number
  note: string | null
  version: number
  source_created_role: string | null
  source_created_name: string | null
  edited_role: string | null
  edited_name: string | null
}

export function OpsRealHistoryItem(props: BaseProps & { onEditingChange?: (editing: boolean) => void }) {
  const [records, setRecords] = useState<OpsRealRecord[]>([])
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [editingRecord, setEditingRecord] = useState<OpsRealRecord | null>(null)
  const [expandedDates, setExpandedDates] = useState<Set<string>>(() => new Set())
  const dateFrom = props.dateFrom ?? props.transactionDate
  const dateTo = props.dateTo ?? props.transactionDate
  const isDateRange = dateFrom !== dateTo
  const groupedRecords = useMemo(() => {
    const groups = new Map<string, OpsRealRecord[]>()
    for (const record of records) {
      const group = groups.get(record.transaction_date) ?? []
      group.push(record)
      groups.set(record.transaction_date, group)
    }
    return [...groups.entries()].sort(([left], [right]) => right.localeCompare(left))
  }, [records])
  useEffect(() => {
    setExpandedDates(new Set())
  }, [dateFrom, dateTo, props.kitchenId])

  useEffect(() => () => {
    props.onEditingChange?.(false)
  }, [props.onEditingChange])

  function openEdit(record: OpsRealRecord) {
    setEditingRecord(record)
    props.onEditingChange?.(true)
  }

  function closeEdit() {
    setEditingRecord(null)
    props.onEditingChange?.(false)
  }

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const data = await request(props.token, {
        action: 'ops_real_list',
        kitchen_id: props.kitchenId,
        date_from: dateFrom,
        date_to: dateTo
      })
      setRecords(Array.isArray(data.records) ? data.records : data.record ? [data.record] : [])
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Data OPS Real gagal dimuat.')
    } finally {
      setBusy(false)
    }
  }, [props.token, props.kitchenId, dateFrom, dateTo])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  }, [load])

  useEffect(() => {
    // Each mounted OPS Real list needs its own channel. Workspace and History
    // render this component together, so a shared topic would collide.
    const channel = supabase
      .channel('maker-ops-real-history-' + props.kitchenId + '-' + crypto.randomUUID())
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'transactions',
        filter: 'kitchen_id=eq.' + props.kitchenId
      }, () => { void loadRef.current() })
      .subscribe()
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void loadRef.current()
    }
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      void supabase.removeChannel(channel)
    }
  }, [props.kitchenId])

  async function copy(record: OpsRealRecord) {
    try {
      await navigator.clipboard.writeText([
        '*Operasional Real*',
        dateLabel(record.transaction_date) + ' : Rp ' + money(record.amount),
        'Catatan : ' + (record.note ?? '')
      ].join('\n'))
      setError('')
    } catch {
      setError('Clipboard tidak tersedia di browser ini.')
    }
  }

  async function remove(record: OpsRealRecord) {
    if (deleting) return
    if (!window.confirm('Hapus transaksi OPS Real sebesar Rp ' + money(record.amount) + ' untuk ' + props.kitchenName + ' tanggal ' + dateLabel(record.transaction_date) + '?')) return
    setDeleting(true)
    setError('')
    try {
      await request(props.token, {
        action: 'ops_real_delete',
        kitchen_id: props.kitchenId,
        transaction_date: record.transaction_date,
        transaction_id: record.id,
        expected_version: record.version
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OPS - Pencairan Real gagal dihapus.')
    } finally {
      setDeleting(false)
    }
  }

  function renderRecord(record: OpsRealRecord) {
    return (
      <div key={record.id} className="mp-history-list-item w-full min-w-0 rounded-xl border border-slate-800/90 bg-slate-900/55 px-3.5 py-3 text-left sm:px-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-sky-300">{dateLabel(record.transaction_date)}</p>
          <div className="flex shrink-0 items-center justify-end gap-1.5">
            <button type="button" disabled={deleting} onClick={() => void copy(record)} className="mp-history-secondary-button rounded-md border border-slate-700/80 px-3 py-2 text-xs font-semibold text-slate-200 disabled:opacity-40">Salin</button>
            <button type="button" disabled={deleting} onClick={() => openEdit(record)} className="mp-history-secondary-button rounded-md border border-slate-700/80 px-3 py-2 text-xs font-semibold text-slate-200 disabled:opacity-40">Edit</button>
            <button type="button" disabled={deleting} onClick={() => void remove(record)} className="mp-history-danger-button rounded-md border border-rose-800/70 px-3 py-2 text-xs font-semibold text-rose-200 disabled:opacity-40">Hapus</button>
          </div>
        </div>
        <div className="mt-2 text-xs leading-relaxed">
          <p className="font-semibold text-slate-400">Nominal:</p>
          <p className="font-semibold tabular-nums text-slate-100">Rp {money(record.amount)}</p>
        </div>
        <div className="mt-2 min-w-0 space-y-1 text-xs leading-relaxed text-slate-300">
          <p className="font-semibold text-slate-400">Catatan:</p>
          <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{record.note?.trim() || '-'}</p>
        </div>
        <div className="mt-2 space-y-0.5 text-[10px] text-slate-500">
          <p>Dibuat: {record.source_created_name || (record.source_created_role ? record.source_created_role : 'Nama belum direkam')}</p>
          <p>Diubah: {record.edited_name || (record.edited_role ? record.edited_role : 'Nama belum direkam')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="mt-2 space-y-2">
      {busy && records.length === 0 ? <p className="text-xs text-slate-400">Memuat OPS - Pencairan Real...</p> : null}
      {isDateRange ? groupedRecords.map(([date, dateRecords]) => {
        const expanded = expandedDates.has(date)
        return (
          <section key={date} className="overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900/30">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpandedDates(current => {
                const next = new Set(current)
                if (next.has(date)) next.delete(date)
                else next.add(date)
                return next
              })}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/60"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="text-xs text-slate-400">{expanded ? '▼' : '▶'}</span>
                <span className="text-sm font-semibold text-sky-300">{dateLabel(date)}</span>
              </span>
              <span className="shrink-0 text-xs text-slate-400">{dateRecords.length} catatan</span>
            </button>
            {expanded ? <div className="space-y-2 border-t border-slate-800/80 p-2.5">
              {dateRecords.map(renderRecord)}
            </div> : null}
          </section>
        )
      }) : records.map(renderRecord)}
      {!busy && records.length === 0 && !error ? (
        <div className="rounded-xl border border-dashed border-slate-700/80 bg-slate-900/25 px-4 py-10 text-center">
          <svg viewBox="0 0 24 24" className="mx-auto h-8 w-8 text-slate-600" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="4" y="4.5" width="16" height="16" rx="2" />
            <path d="M8 3v3M16 3v3M4 9h16M8 13h3M8 16.5h6" />
          </svg>
          <p className="mt-3 text-sm font-semibold text-slate-300">Data tidak ditemukan</p>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-[10px] text-rose-300">{error}</p> : null}
      {editingRecord ? (
        <OpsRealModal
          token={props.token}
          kitchenId={props.kitchenId}
          kitchenName={props.kitchenName}
          transactionDate={editingRecord.transaction_date}
          mode="edit"
          transactionId={editingRecord.id}
          initialAmount={String(editingRecord.amount)}
          initialNote={editingRecord.note ?? ''}
          initialVersion={editingRecord.version}
          onClose={closeEdit}
          onSaved={() => { closeEdit(); void load() }}
        />
      ) : null}
    </div>
  )
}
