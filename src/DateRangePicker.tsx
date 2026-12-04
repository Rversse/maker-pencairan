import './styles/features/date-range-picker.css'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export type DateRangeValue = {
  startDate: string
  endDate: string
}

type DateRangePickerProps = {
  value: DateRangeValue
  onChange: (value: DateRangeValue) => void
  placeholder?: string
  active?: boolean
  singleDate?: boolean
  ariaLabel?: string
  className?: string
  minDate?: string
  maxDate?: string
  disabled?: boolean
}

const WEEK_DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
const WEEK_DAY_LONG = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']
const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
]
const MONTH_LONG_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]

function getTodayKey() {
  const now = new Date()
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0')
  ].join('-')
}

function parseDateKey(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

function toDateKey(date: Date) {
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0')
  ].join('-')
}

function compareDateKeys(left: string, right: string) {
  return left.localeCompare(right)
}

function addMonths(date: Date, amount: number) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1))
}

function getMonthCells(month: Date) {
  const year = month.getUTCFullYear()
  const monthIndex = month.getUTCMonth()
  const firstDay = new Date(Date.UTC(year, monthIndex, 1))
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0))
  const cells: Array<string | null> = Array(firstDay.getUTCDay()).fill(null)

  for (let day = 1; day <= lastDay.getUTCDate(); day += 1) {
    cells.push(toDateKey(new Date(Date.UTC(year, monthIndex, day))))
  }

  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

function formatRangeText(value: DateRangeValue, placeholder: string) {
  if (!value.startDate) return placeholder

  const start = parseDateKey(value.startDate)
  const startDay = String(start.getUTCDate()).padStart(2, '0')
  const startMonth = MONTH_NAMES[start.getUTCMonth()]
  const startYear = start.getUTCFullYear()

  if (!value.endDate) return startDay + ' ' + startMonth + ' ' + startYear + ' – Pilih tanggal akhir'

  const end = parseDateKey(value.endDate)
  const endDay = String(end.getUTCDate()).padStart(2, '0')
  const endMonth = MONTH_NAMES[end.getUTCMonth()]
  const endYear = end.getUTCFullYear()

  if (value.endDate === value.startDate) return startDay + ' ' + startMonth + ' ' + startYear

  if (startYear === endYear && start.getUTCMonth() === end.getUTCMonth()) {
    return startDay + '-' + endDay + ' ' + endMonth + ' ' + endYear
  }

  if (startYear === endYear) {
    return startDay + ' ' + startMonth + '-' + endDay + ' ' + endMonth + ' ' + endYear
  }

  return startDay + ' ' + startMonth + ' ' + startYear + '-' +
    endDay + ' ' + endMonth + ' ' + endYear
}


function formatSingleDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const [year, month, day] = value.split('-')
  return day + '-' + MONTH_NAMES[Number(month) - 1] + '-' + year
}

type DateFieldProps = {
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  min?: string
  max?: string
  disabled?: boolean
  className?: string
}

export function DateField({ value, onChange, ariaLabel, min, max, disabled = false, className = '' }: DateFieldProps) {
  return (
    <DateRangePicker
      value={{ startDate: value, endDate: value }}
      onChange={range => onChange(range.startDate)}
      placeholder="Pilih tanggal"
      active={Boolean(value)}
      singleDate
      ariaLabel={ariaLabel}
      minDate={min}
      maxDate={max}
      disabled={disabled}
      className={className}
    />
  )
}

export function DateRangePicker({
  value,
  onChange,
  placeholder = 'Pilih rentang tanggal',
  active = false,
  singleDate = false,
  ariaLabel,
  className = '',
  minDate,
  maxDate,
  disabled = false
}: DateRangePickerProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const initialDayButtonRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [popupPosition, setPopupPosition] = useState<{
    top: number
    left: number
    placement: 'above' | 'below'
  } | null>(null)
  const [density, setDensity] = useState<'normal' | 'compact' | 'tight'>('normal')
  const today = getTodayKey()
  const initialMonth = useMemo(() => {
    const date = value.startDate ? parseDateKey(value.startDate) : parseDateKey(today)
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
  }, [today, value.startDate])

  const [open, setOpen] = useState(false)
  const [viewMonth, setViewMonth] = useState(initialMonth)
  const [pendingStart, setPendingStart] = useState('')
  const [hoverDate, setHoverDate] = useState('')
  const [showMonthYearPicker, setShowMonthYearPicker] = useState(false)

  useLayoutEffect(() => {
    if (!open) return

    function updatePopupPosition() {
      const trigger = triggerRef.current
      const popup = popoverRef.current
      if (!trigger || !popup) return

      const rect = trigger.getBoundingClientRect()
      const viewportMargin = 12
      const gap = 8
      const viewportHeight = window.innerHeight
      const viewportWidth = window.innerWidth
      const availableAbove = Math.max(0, rect.top - gap - viewportMargin)
      const availableBelow = Math.max(
        0,
        viewportHeight - rect.bottom - gap - viewportMargin
      )
      const popupRect = popup.getBoundingClientRect()
      const naturalHeight = popupRect.height
      const naturalWidth = popupRect.width
      const shouldOpenAbove =
        availableBelow < naturalHeight && availableAbove > availableBelow
      const availableSpace = shouldOpenAbove ? availableAbove : availableBelow

      // Compact the calendar before constraining its height. This keeps all
      // dates visible without introducing a nested scrollbar on typical screens.
      let nextDensity = density
      if (availableSpace < naturalHeight + 8) {
        if (density === 'normal') nextDensity = 'compact'
        else if (density === 'compact') nextDensity = 'tight'
      } else if (availableSpace > naturalHeight + 140) {
        if (density === 'tight') nextDensity = 'compact'
        else if (density === 'compact') nextDensity = 'normal'
      }
      if (nextDensity !== density) {
        setDensity(nextDensity)
        return
      }

      const popupHeight = naturalHeight
      const preferredTop = shouldOpenAbove
        ? rect.top - gap - popupHeight
        : rect.bottom + gap
      const maxTop = viewportHeight - popupHeight - viewportMargin
      // If neither side has enough room, keep the complete compact popup
      // inside the viewport. It may overlap the trigger rather than clip dates.
      const top = maxTop >= viewportMargin
        ? Math.max(viewportMargin, Math.min(preferredTop, maxTop))
        : viewportMargin
      const left = Math.max(
        viewportMargin,
        Math.min(rect.left, viewportWidth - naturalWidth - viewportMargin)
      )

      setPopupPosition({
        top,
        left,
        placement: shouldOpenAbove ? 'above' : 'below'
      })
    }

    // Measure after the popup is rendered (initially hidden), then keep it
    // anchored to the trigger while the page or viewport scrolls/resizes.
    updatePopupPosition()
    window.addEventListener('resize', updatePopupPosition)
    window.addEventListener('scroll', updatePopupPosition, true)

    return () => {
      window.removeEventListener('resize', updatePopupPosition)
      window.removeEventListener('scroll', updatePopupPosition, true)
    }
  }, [density, open, showMonthYearPicker, viewMonth])

  const selectedYear = viewMonth.getUTCFullYear()
  const selectedMonth = viewMonth.getUTCMonth()
  const yearOptions = useMemo(() => {
    const years = new Set<number>()
    const currentYear = new Date().getFullYear()
    for (let year = currentYear - 10; year <= currentYear + 10; year += 1) {
      years.add(year)
    }
    if (value.startDate) years.add(parseDateKey(value.startDate).getUTCFullYear())
    if (value.endDate) years.add(parseDateKey(value.endDate).getUTCFullYear())
    years.add(selectedYear)
    return [...years].sort((a, b) => a - b)
  }, [selectedYear, value.endDate, value.startDate])

  useEffect(() => {
    if (open && popupPosition) initialDayButtonRef.current?.focus()
  }, [open, popupPosition, viewMonth])

  useEffect(() => {
    if (!open) return

    function handlePointerDown(event: MouseEvent) {
      if (
        event.target instanceof Node &&
        rootRef.current &&
        !rootRef.current.contains(event.target) &&
        !popoverRef.current?.contains(event.target)
      ) {
        setOpen(false)
        setPendingStart('')
        setHoverDate('')
        setShowMonthYearPicker(false)
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      setPendingStart('')
      setHoverDate('')
      setShowMonthYearPicker(false)
      triggerRef.current?.focus()
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  function handleTriggerClick() {
    if (open) {
      setOpen(false)
      setPendingStart('')
      setHoverDate('')
      setShowMonthYearPicker(false)
      return
    }

    setPopupPosition(null)
    setViewMonth(initialMonth)
    setPendingStart('')
    setHoverDate('')
    setShowMonthYearPicker(false)
    setOpen(true)
  }

  function selectDate(dateKey: string) {
    if (minDate && compareDateKeys(dateKey, minDate) < 0) return
    if (maxDate && compareDateKeys(dateKey, maxDate) > 0) return
    if (singleDate) {
      onChange({ startDate: dateKey, endDate: dateKey })
      setOpen(false)
      setPendingStart('')
      setHoverDate('')
      setShowMonthYearPicker(false)
      triggerRef.current?.focus()
      return
    }
    if (!pendingStart) {
      setPendingStart(dateKey)
      setHoverDate(dateKey)
      return
    }

    if (compareDateKeys(dateKey, pendingStart) < 0) {
      setPendingStart(dateKey)
      setHoverDate(dateKey)
      return
    }

    onChange({ startDate: pendingStart, endDate: dateKey })
    setOpen(false)
    setPendingStart('')
    setHoverDate('')
    setShowMonthYearPicker(false)
    triggerRef.current?.focus()
  }

  const monthCells = getMonthCells(viewMonth)
  const preferredDate = pendingStart || value.startDate
  const initialFocusDate = monthCells.includes(preferredDate)
    ? preferredDate
    : monthCells.find((date): date is string => Boolean(date)) ?? ''

  return (
    <div
      ref={rootRef}
      className={`mp-date-range relative min-w-0 w-full ${open ? 'z-50' : 'z-0'} ${className}`}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`mp-date-range-trigger relative flex h-10 w-full min-w-0 items-center justify-center rounded-md border border-slate-700/90 bg-slate-900 px-3 text-sm font-medium text-slate-100 outline-none transition ${active ? 'mp-field--has-output' : ''}`}
        aria-label={ariaLabel ?? (singleDate ? "Pilih tanggal" : "Pilih rentang tanggal")}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={handleTriggerClick}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="absolute left-3 h-4 w-4 shrink-0 text-teal-300">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M16 3v4M8 3v4M3 10h18" />
        </svg>
        <span title={singleDate ? formatSingleDate(value.startDate) : formatRangeText(value, placeholder)} className="w-full min-w-0 truncate whitespace-nowrap px-6 text-center text-[clamp(9px,1.1vw,12px)] font-semibold tabular-nums">
          {singleDate ? formatSingleDate(value.startDate) : formatRangeText(value, placeholder)}
        </span>
        <span aria-hidden="true" className="absolute right-3 text-[10px] text-slate-400">▾</span>
      </button>

      {open && createPortal(
        <div
          ref={popoverRef}
          className={[
            'mp-date-range-popover fixed z-[9999] w-[min(256px,calc(100vw-24px))] overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-xl',
            density === 'normal' ? '' : density === 'compact' ? 'text-[12px]' : 'text-[11px]'
          ].join(' ')}
          style={{
            top: popupPosition?.top ?? 12,
            left: popupPosition?.left ?? 12,
            visibility: popupPosition ? 'visible' : 'hidden'
          }}
          data-placement={popupPosition?.placement ?? 'measuring'}
          role="dialog"
          aria-label={singleDate ? "Pilih tanggal" : "Pilih rentang tanggal"}
        >
          <div className={[
            'grid grid-cols-[26px_minmax(0,1fr)_26px] items-center gap-1.5 border-b border-slate-700 px-2',
            density === 'normal' ? 'py-2' : density === 'compact' ? 'py-1.5' : 'py-1'
          ].join(' ')}>
            <button
              type="button"
              aria-label="Bulan sebelumnya"
              className={[
                'grid w-6 place-items-center rounded-md border border-slate-600 bg-slate-900 text-slate-300 ',
                density === 'normal' ? 'h-6' : density === 'compact' ? 'h-5' : 'h-5'
              ].join(' ')}
              onClick={() => { setShowMonthYearPicker(false); setViewMonth((current) => addMonths(current, -1)) }}
            >‹</button>
            <button
              type="button"
              aria-expanded={showMonthYearPicker}
              aria-label="Pilih bulan dan tahun"
              className={[
                'flex min-w-0 items-center justify-center gap-1 px-2 font-bold text-teal-200 ',
                density === 'normal' ? 'rounded-md py-0.5 text-[11px]' : density === 'compact' ? 'rounded-md py-0 text-[10px]' : 'rounded py-0 text-[10px]'
              ].join(' ')}
              onClick={() => setShowMonthYearPicker((current) => !current)}
            >
              {MONTH_LONG_NAMES[selectedMonth]} {selectedYear} <span aria-hidden="true">▾</span>
            </button>
            <button
              type="button"
              aria-label="Bulan berikutnya"
              className={[
                'grid w-7 place-items-center rounded-md border border-slate-600 bg-slate-900 text-slate-300 ',
                density === 'normal' ? 'h-7' : density === 'compact' ? 'h-6' : 'h-5'
              ].join(' ')}
              onClick={() => { setShowMonthYearPicker(false); setViewMonth((current) => addMonths(current, 1)) }}
            >›</button>
          </div>

          {showMonthYearPicker && (
            <div className={[
              'grid grid-cols-[1.2fr_.8fr] gap-2 border-b border-slate-700 bg-slate-900/70',
              density === 'normal' ? 'p-2' : density === 'compact' ? 'p-1.5' : 'p-1'
            ].join(' ')}>
              <label className="grid min-w-0 gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Bulan
                <select
                  value={selectedMonth}
                  onChange={(event) => setViewMonth(new Date(Date.UTC(selectedYear, Number(event.target.value), 1)))}
                  className={[
                    'min-w-0 rounded-md border border-slate-600 bg-slate-800 px-2 font-medium text-white',
                    density === 'normal' ? 'h-7 text-[11px]' : density === 'compact' ? 'h-6 text-[10px]' : 'h-6 text-[10px]'
                  ].join(' ')}
                >
                  {MONTH_LONG_NAMES.map((name, index) => <option value={index} key={name}>{name}</option>)}
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Tahun
                <select
                  value={selectedYear}
                  onChange={(event) => setViewMonth(new Date(Date.UTC(Number(event.target.value), selectedMonth, 1)))}
                  className={[
                    'min-w-0 rounded-md border border-slate-600 bg-slate-800 px-2 font-medium text-white',
                    density === 'normal' ? 'h-8 text-xs' : density === 'compact' ? 'h-7 text-[11px]' : 'h-6 text-[10px]'
                  ].join(' ')}
                >
                  {yearOptions.map((year) => <option value={year} key={year}>{year}</option>)}
                </select>
              </label>
            </div>
          )}

          <div className={[
            'grid grid-cols-7',
            density === 'normal' ? 'gap-0.5 p-2' : density === 'compact' ? 'gap-0.5 p-1.5' : 'gap-0.5 p-1'
          ].join(' ')}>
            {WEEK_DAYS.map((day, index) => (
              <span
                key={day}
                aria-label={WEEK_DAY_LONG[index]}
                className={[
                  'text-center font-black uppercase text-slate-400',
                  density === 'normal' ? 'pb-1 text-[10px]' : density === 'compact' ? 'pb-0.5 text-[10px]' : 'text-[10px]'
                ].join(' ')}
              >{day}</span>
            ))}
            {monthCells.map((dateKey, index) => {
              if (!dateKey) return (
                <span
                  key={`empty-${index}`}
                  className={density === 'normal' ? 'h-7' : density === 'compact' ? 'h-6' : 'h-5'}
                />
              )
              const isStart = dateKey === (pendingStart || value.startDate)
              const isEnd = !pendingStart && Boolean(value.endDate) && dateKey === value.endDate
              const rangeStart = pendingStart || value.startDate
              const rangeEnd = pendingStart
                ? hoverDate && compareDateKeys(hoverDate, pendingStart) >= 0
                  ? hoverDate
                  : pendingStart
                : value.endDate
              const inRange =
                Boolean(rangeStart) &&
                Boolean(rangeEnd) &&
                compareDateKeys(dateKey, rangeStart) >= 0 &&
                compareDateKeys(dateKey, rangeEnd) <= 0
              const beforePending = Boolean(pendingStart && compareDateKeys(dateKey, pendingStart) < 0) || Boolean(minDate && compareDateKeys(dateKey, minDate) < 0) || Boolean(maxDate && compareDateKeys(dateKey, maxDate) > 0)

              return (
                <button
                  key={dateKey}
                  ref={dateKey === initialFocusDate ? initialDayButtonRef : undefined}
                  type="button"
                  data-calendar-day="true"
                  aria-label={`${Number(dateKey.slice(-2))} ${MONTH_LONG_NAMES[Number(dateKey.slice(5, 7)) - 1]} ${dateKey.slice(0, 4)}`}
                  aria-pressed={isStart || isEnd}
                  aria-current={dateKey === today ? 'date' : undefined}
                  disabled={beforePending}
                  onMouseEnter={() => setHoverDate(dateKey)}
                  onFocus={() => setHoverDate(dateKey)}
                  onClick={() => selectDate(dateKey)}
                  className={[
                    'grid w-full place-items-center rounded-md border font-bold transition',
                    density === 'normal'
                      ? 'h-6 text-[10px]'
                      : density === 'compact'
                        ? 'h-7 text-[10px]'
                        : 'h-6 text-[10px]',
                    isStart || isEnd
                      ? 'border-teal-400 bg-teal-500 text-slate-950'
                      : inRange
                        ? 'border-teal-500/25 bg-teal-500/15 text-teal-100'
                        : 'border-transparent bg-transparent text-slate-200  ',
                    beforePending ? ' opacity-30' : ''
                  ].join(' ')}
                >
                  {Number(dateKey.slice(-2))}
                </button>
              )
            })}
          </div>

          <div className={[
            'flex items-center justify-between gap-2 border-t border-slate-700 bg-slate-900/70 px-3 text-slate-400',
            density === 'normal'
              ? 'min-h-9 py-2 text-[10px]'
              : density === 'compact'
                ? 'min-h-7 py-1 text-[10px]'
                : 'min-h-6 py-0.5 text-[10px]'
          ].join(' ')}>
            <span>{singleDate ? 'Pilih satu tanggal' : pendingStart ? 'Pilih tanggal akhir' : 'Pilih tanggal awal lalu tanggal akhir'}</span>
            {pendingStart && (
              <button
                type="button"
                className="shrink-0 rounded-md border border-slate-600 px-2 py-1 font-bold text-slate-300"
                onClick={() => { setPendingStart(''); setHoverDate('') }}
              >Batal</button>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
