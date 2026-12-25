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


type OpsRealDetail = { id: string; note: string; amount: string }

function createOpsRealDetail(note = '', amount = ''): OpsRealDetail {
  return { id: String(Date.now()) + String(Math.random()), note, amount }
}

function parseOpsRealDetails(note: string, total: string): OpsRealDetail[] {
  const lines = note.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const parsed = lines.map(line => {
    const match = line.match(/^(.*?)\s*:\s*Rp\s*([\d.]+)$/i)
    return match ? { note: match[1].trim(), amount: digits(match[2]) } : null
  })
  if (lines.length > 0 && parsed.every((item): item is { note: string; amount: string } => Boolean(item))) {
    return parsed.map(item => createOpsRealDetail(item.note, item.amount))
  }
  return [createOpsRealDetail(note, total)]
}

export function OpsRealModal({ token, kitchenId, kitchenName, kitchenOptions, onKitchenChange, transactionDate, onTransactionDateChange, onClose, onSaved, initialAmount = '', initialNote = '', initialVersion = 0, transactionId, mode = 'create', showClose = mode === 'edit' }: BaseProps & {
  kitchenOptions?: Array<{ id: string; name: string }>
  onKitchenChange?: (kitchenId: string) => void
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
  const [details, setDetails] = useState<OpsRealDetail[]>(() =>
    mode === 'edit' ? parseOpsRealDetails(initialNote, initialAmount) : [createOpsRealDetail()]
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showValidation, setShowValidation] = useState(false)
  const [success, setSuccess] = useState('')
  const [frequentAmounts, setFrequentAmounts] = useState<Array<{ amount: number; frequency: number }>>([])
  const [frequentAmountsError, setFrequentAmountsError] = useState('')
  const total = details.reduce((sum, item) => sum + (Number(digits(item.amount)) || 0), 0)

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

  function updateDetail(id: string, patch: Partial<Pick<OpsRealDetail, 'note' | 'amount'>>) {
    setDetails(current => current.map(item => item.id === id ? { ...item, ...patch } : item))
    setError('')
  }

  function addDetail() {
    setDetails(current => [...current, createOpsRealDetail()])
  }

  function removeDetail(id: string) {
    setDetails(current => current.length > 1 ? current.filter(item => item.id !== id) : current)
    setError('')
  }

  function setLatestDetailAmount(value: number) {
    setDetails(current => current.map((item, index) =>
      index === current.length - 1 ? { ...item, amount: String(value) } : item
    ))
    setError('')
  }

  async function save() {
    setShowValidation(true)
    const normalized = details.map(item => ({
      note: item.note.trim(),
      amount: digits(item.amount)
    }))
    if (normalized.some(item => !item.note || !item.amount || Number(item.amount) <= 0)) {
      setError('Setiap rincian wajib memiliki catatan dan nominal lebih dari Rp 0.')
      return
    }
    if (normalized.some(item => Number(item.amount) > 999999999) || total > 999999999 || !Number.isSafeInteger(total)) {
      setError('Total OPS Real maksimal Rp999.999.999.')
      return
    }
    if (total <= 0) {
      setError('Masukkan nominal rincian lebih dari Rp 0.')
      return
    }

    const note = normalized.map(item => item.note + ' : Rp ' + money(item.amount)).join('\n')
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      await request(token, {
        action: mode === 'create' ? 'ops_real_create' : 'ops_real_update',
        kitchen_id: kitchenId,
        transaction_date: transactionDate,
        ...(mode === 'edit' ? { transaction_id: transactionId } : {}),
        amount: String(total),
        note,
        expected_version: initialVersion
      })
      if (mode === 'create') {
        setDetails([createOpsRealDetail()])
        setShowValidation(false)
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
    <section aria-label="Form OPS Real" className="mp-ops-real-dialog mx-auto w-full max-w-[520px] !shadow-none rounded-xl border border-slate-700 bg-[#111b2a] p-4">
      <div className="mp-ops-real-form-row mx-auto mb-4 grid w-full max-w-[480px] min-w-0 grid-cols-2 min-[420px]:grid-cols-[minmax(0,1.1fr)_minmax(90px,0.75fr)_minmax(0,1fr)] items-center gap-2.5">
        <DateField
          value={transactionDate}
          onChange={value => onTransactionDateChange?.(value)}
          ariaLabel="Tanggal input OPS Real"
          disabled={!onTransactionDateChange || busy}
          className="mp-date-width-170 !w-full min-w-0"
        />
        {kitchenOptions ? (
          <select
            value={kitchenId}
            onChange={event => onKitchenChange?.(event.target.value)}
            disabled={busy || !onKitchenChange}
            aria-label="Pilih dapur OPS Real"
            className="mp-kitchen-select mp-control-surface h-10 w-full min-w-0 px-2.5 text-xs font-semibold text-white"
          >
            <option value="">Pilih dapur</option>
            {kitchenOptions.map(kitchen => <option key={kitchen.id} value={kitchen.id}>{kitchen.name}</option>)}
          </select>
        ) : (
          <div title={kitchenName} className="flex h-10 min-w-0 items-center rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs font-semibold text-slate-200">
            <span className="truncate">{kitchenName}</span>
          </div>
        )}
        <label className="col-span-2 min-[420px]:col-span-1 flex h-10 w-full min-w-0 items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3">
          <span className="shrink-0 text-xs font-semibold text-slate-500">Total</span>
          <span className="shrink-0 text-xs font-semibold text-slate-500">Rp</span>
          <input value={total ? money(total) : '0'} readOnly disabled aria-label="Total nominal OPS Real" className="h-full min-h-0 min-w-0 w-full !border-0 !rounded-none !bg-transparent !p-0 text-right text-sm font-semibold tabular-nums text-slate-300 !shadow-none opacity-100 outline-none" />
        </label>
        {showClose && <button type="button" onClick={onClose} disabled={busy} aria-label="Tutup" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-700 bg-slate-900 text-base text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50">×</button>}
      </div>

      <div className="mx-auto w-full max-w-[480px] space-y-2.5">
        {details.map((item, index) => (
          <section key={item.id} className="rounded-lg border border-slate-700/90 bg-slate-900/40 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-300">Catatan {index + 1}</p>
              {details.length > 1 && <button type="button" onClick={() => removeDetail(item.id)} disabled={busy} className="rounded-md border border-rose-800/70 px-2.5 py-1 text-[11px] font-semibold text-rose-200 disabled:opacity-40">Hapus</button>}
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-2 min-[420px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_40px]">
              <div className="min-w-0">
                <div className={'flex h-10 min-w-0 w-full items-center rounded-lg border ' + (showValidation && !item.note.trim() ? 'border-rose-500' : 'border-slate-700') + ' bg-slate-950 px-3'}>
                  <input type="text" value={item.note} onChange={event => updateDetail(item.id, { note: event.target.value })} placeholder="Catatan wajib diisi" aria-label={'Catatan ' + (index + 1)} aria-invalid={showValidation && !item.note.trim()} disabled={busy} className="h-full min-h-0 min-w-0 w-full !border-0 !rounded-none !bg-transparent !p-0 text-sm text-white !shadow-none outline-none placeholder:text-slate-500 focus:!border-0" />
                </div>
                {showValidation && !item.note.trim() && <p className="mt-1 text-[10px] text-rose-400">Catatan wajib diisi.</p>}
              </div>
              <div className="min-w-0">
                <div className={'flex h-10 min-w-0 w-full items-center gap-2 rounded-lg border ' + (showValidation && (!digits(item.amount) || Number(digits(item.amount)) <= 0) ? 'border-rose-500' : 'border-slate-700') + ' bg-slate-950 px-3'}>
                  <span className="shrink-0 text-xs font-semibold text-slate-500">Rp</span>
                  <input inputMode="numeric" value={item.amount ? money(digits(item.amount)) : ''} onChange={event => updateDetail(item.id, { amount: digits(event.target.value).slice(0, 9) })} aria-label={'Nominal catatan ' + (index + 1)} aria-invalid={showValidation && (!digits(item.amount) || Number(digits(item.amount)) <= 0)} placeholder="Nominal" disabled={busy} className="h-full min-h-0 min-w-0 w-full !border-0 !rounded-none !bg-transparent !p-0 text-right text-sm font-semibold tabular-nums text-white !shadow-none outline-none placeholder:text-slate-500 focus:!border-0" />
                </div>
                {showValidation && (!digits(item.amount) || Number(digits(item.amount)) <= 0) && <p className="mt-1 text-[10px] text-rose-400">Nominal wajib diisi.</p>}
              </div>
              <button type="button" onClick={addDetail} disabled={busy} title="Tambah catatan" aria-label="Tambah catatan" className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-lg font-medium text-slate-300 transition hover:border-sky-600 hover:bg-slate-800 hover:text-white disabled:opacity-40">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              </button>
            </div>
          </section>
        ))}

      </div>

      {mode === 'create' && frequentAmounts.length > 0 && (
        <div className="mx-auto mt-3 flex max-w-[480px] min-w-0 flex-wrap items-center gap-2" aria-label="Nominal OPS Real yang sering digunakan">
          <span className="text-[11px] font-medium text-slate-400">Nominal sering digunakan:</span>
          {frequentAmounts.map(item => <button key={item.amount} type="button" onClick={() => setLatestDetailAmount(item.amount)} title={item.frequency + ' kali tersimpan'} className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-slate-200 transition hover:border-sky-600 hover:text-white">Rp {money(item.amount)}</button>)}
        </div>
      )}
      {frequentAmountsError && mode === 'create' && <p role="status" className="mx-auto mt-1 max-w-[410px] text-[10px] text-slate-500">{frequentAmountsError}</p>}
      {error && <p role="alert" className="mx-auto mt-2 max-w-[410px] text-xs text-rose-300">{error}</p>}
      {success && <p role="status" className="mx-auto mt-2 max-w-[410px] text-xs text-emerald-300">{success}</p>}
      <div className="mx-auto mt-3 flex w-full max-w-[480px] justify-end gap-2">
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
  const onEditingChange = props.onEditingChange

  useEffect(() => () => {
    onEditingChange?.(false)
  }, [onEditingChange])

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
          <p className="font-semibold text-slate-400">Total:</p>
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
