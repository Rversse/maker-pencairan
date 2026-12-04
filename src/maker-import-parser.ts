import type { MakerKitchen, MakerMasterData } from './services/master-data'
import type { DailyPaymentKind, RabEntry, SimpleEntry, TransactionGroup } from './App'

export type MakerImportGroup = {
  kitchenId: string
  kitchenName: string
  transactionDate: string
  sourceHeader: string
  transaction: TransactionGroup
  output: string
  lines: string[]
  categories: Array<{ label: string; count: number; amount: number }>
  totalRab: number
  totalOpsHarian: number
  totalOverall: number
}
export type MakerImportParseResult = { groups: MakerImportGroup[]; errors: string[] }

type ParserHelpers = Pick<typeof import('./App'), 'normalizeTransaction' | 'makeTransaction' | 'formatSupplierAccountName' | 'parseSecurityPeriodLabel' | 'getSecurityPaymentAccount' | 'createSecurityPayrollEntry' | 'getSppgRental' | 'getDailyPaymentMappingForKinds' | 'capitalizeEachWord' | 'emptySimpleEntry' | 'createOperationalEntry' | 'emptyOtherEntry' | 'formatDate'>

function parseMakerOutputHeader(line: string) {
  const match = /^(?:(REVISI|TAMBAHAN|KEKURANGAN)\s*-\s*)?(.+),\s*(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+\(\d+\))?$/.exec(line.trim())
  if (!match) return null
  const monthMap: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, jun: 6,
    jul: 7, agu: 8, sep: 9, okt: 10, nov: 11, des: 12
  }
  const month = monthMap[match[4].toLocaleLowerCase('id-ID')]
  const day = Number(match[3])
  const year = Number(match[5])
  if (!month || day < 1 || day > 31 || year < 2000 || year > 2100) return null
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null
  return {
    kitchenName: match[2].trim(),
    transactionDate: year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0'),
    eventMarker: (match[1] ?? '').toUpperCase()
  }
}

function normalizeImportIdentity(value: string) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID')
}
function normalizeImportAccountNumber(value: string) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits || (String(value ?? '').trim() === '-' ? '-' : '')
}
function makerIdentityMatches(
  identity: { ownerName: string; bank: string; accountNumber: string },
  expected: { ownerName: string; bank: string; accountNumber: string } | null | undefined
) {
  if (!expected) return false
  return normalizeImportIdentity(identity.ownerName) === normalizeImportIdentity(expected.ownerName) &&
    normalizeImportIdentity(identity.bank) === normalizeImportIdentity(expected.bank) &&
    normalizeImportAccountNumber(identity.accountNumber) === normalizeImportAccountNumber(expected.accountNumber)
}
function parseMakerOutputAmount(line: string) {
  const separator = line.lastIndexOf(' · ')
  if (separator < 0) throw new Error('pemisah nominal tidak ditemukan')
  const amountText = line.slice(separator + 3).trim()
  if (!/^[0-9][0-9.,\s]*$/.test(amountText)) throw new Error('format nominal tidak dikenali')
  const digits = amountText.replace(/\D/g, '')
  const amount = Number(digits)
  if (!digits || !Number.isSafeInteger(amount) || amount <= 0) throw new Error('nominal harus lebih besar dari nol')
  return { body: line.slice(0, separator).trim(), amount: String(amount), numericAmount: amount }
}
function parseMakerAccountIdentity(value: string) {
  const bankSeparator = value.lastIndexOf(' - ')
  const accountSeparator = value.indexOf(' / ', bankSeparator + 3)
  if (bankSeparator <= 0 || accountSeparator < bankSeparator + 4) {
    throw new Error('identitas rekening harus berformat Nama - Bank / Nomor Rekening')
  }
  const ownerName = value.slice(0, bankSeparator).trim()
  const bank = value.slice(bankSeparator + 3, accountSeparator).trim().toUpperCase()
  const accountNumber = value.slice(accountSeparator + 3).trim()
  if (!ownerName || !bank || !accountNumber) throw new Error('nama, bank, atau nomor rekening kosong')
  return { ownerName, bank, accountNumber }
}
function splitMakerProductList(value: string): string[] {
  const text = value.trim()
  if (!text) return []
  const parts = text.split(/\s*,\s*/).filter(Boolean)
  if (parts.length > 1) {
    const last = parts[parts.length - 1]
    const conjunction = /\s+dan\s+/i.exec(last)
    if (conjunction) {
      parts.splice(parts.length - 1, 1, last.slice(0, conjunction.index).trim(), last.slice(conjunction.index + conjunction[0].length).trim())
    }
    return parts.map(item => item.trim()).filter(Boolean)
  }
  const conjunction = /\s+dan\s+/i.exec(text)
  if (conjunction) return [text.slice(0, conjunction.index).trim(), text.slice(conjunction.index + conjunction[0].length).trim()].filter(Boolean)
  return [text]
}

function parseMakerOutputGroup(
  kitchen: MakerKitchen,
  transactionDate: string,
  lines: string[],
  sourceHeader: string,
  masterData: MakerMasterData,
  helpers: ParserHelpers
): MakerImportGroup {
  const kitchenRules = masterData.account_rules.filter(rule => rule.kitchen_id === kitchen.id)
  const rabRules = kitchenRules.filter(rule => rule.flow_type === 'income' && rule.accounts && rule.supplier)
  const gasRules = kitchenRules.filter(rule => rule.flow_type === 'neutral' && rule.accounts)
  const base = helpers.normalizeTransaction(
    helpers.makeTransaction(
      1,
      transactionDate,
      rabRules.map(rule => ({ account_id: rule.account_id })),
      gasRules.map(rule => ({ account_id: rule.account_id, accounts: rule.accounts })),
      kitchen.name,
      masterData
    ),
    transactionDate
  )
  const rab: RabEntry[] = base.rab.map(row => ({
    ...row,
    productTypes: [] as string[],
    amount: '',
    b3Enabled: false,
    b3ProductTypes: [] as string[],
    b3Amount: ''
  }))
  const gas: SimpleEntry[] = []
  const operasional: SimpleEntry[] = []
  const dailyPayments = base.pencairan_harian.map(entry => ({ ...entry, amount: '' }))
  const sewaEntry = dailyPayments.find(entry => entry.category === 'sewa')
  const payrollKinds: Record<string, DailyPaymentKind> = {
    'GAJI RELAWAN': 'Gaji Relawan',
    'INSENTIF PIC SEKOLAH': 'Insentif PIC Sekolah',
    'INSENTIF PIC POSYANDU': 'Insentif PIC Posyandu'
  }
  const mappedOpsRules = masterData.operational_rules.filter(rule =>
    rule.kitchen_id === kitchen.id && rule.is_active && rule.rule_type === 'ops_harian'
  )
  const mappedSalaryRules = masterData.operational_rules.filter(rule =>
    rule.kitchen_id === kitchen.id && rule.is_active &&
    (rule.rule_type === 'gaji_akuntan' || rule.rule_type === 'gaji_ahli_gizi')
  )
  const seenRab = new Set<string>()
  const categories = new Map<string, { count: number; amount: number }>()
  let totalRab = 0
  let totalOpsHarian = 0
  let totalOverall = 0
  let gasId = 0
  let operationalId = 0
  let fallbackDailyId = Math.max(0, ...dailyPayments.map(entry => entry.id)) + 1

  const addCategory = (label: string, value: number) => {
    const current = categories.get(label) ?? { count: 0, amount: 0 }
    current.count += 1
    current.amount += value
    categories.set(label, current)
    totalOverall += value
    if (label === 'RAB' || label === 'RAB B3') totalRab += value
    else totalOpsHarian += value
  }

  for (const sourceLine of lines) {
    const parsed = parseMakerOutputAmount(sourceLine)
    const separator = parsed.body.indexOf(' : ')
    if (separator < 0) throw new Error('kategori transaksi tidak dikenali')
    const prefix = parsed.body.slice(0, separator).trim().toLocaleUpperCase('id-ID')
    const detail = parsed.body.slice(separator + 3).trim()
    const segments = detail.split(' · ').map(part => part.trim())
    const amount = parsed.amount
    const numericAmount = parsed.numericAmount

    if (prefix === 'RAB' || prefix === 'RAB B3') {
      const identity = parseMakerAccountIdentity(segments[0] ?? '')
      const rule = rabRules.find(candidate => {
        const account = candidate.accounts
        const supplier = candidate.supplier
        if (!account || !supplier) return false
        return makerIdentityMatches(identity, {
          ownerName: helpers.formatSupplierAccountName(supplier.business_name || account.name, supplier.owner_name),
          bank: account.bank,
          accountNumber: account.account_number ?? '-'
        })
      })
      if (!rule) throw new Error('rekening RAB tidak cocok dengan mapping dapur ' + kitchen.name)
      const lineKey = prefix + ':' + rule.account_id
      if (seenRab.has(lineKey)) throw new Error('rekening RAB yang sama muncul dua kali pada kategori ' + prefix)
      seenRab.add(lineKey)
      const products = splitMakerProductList(segments.slice(1).join(' · '))
      const row = rab.find(entry => entry.accountId === rule.account_id)
      if (!row) throw new Error('baris RAB tidak tersedia untuk rekening ' + identity.ownerName)
      if (prefix === 'RAB') {
        row.amount = amount
        row.productTypes = products
      } else {
        row.b3Enabled = true
        row.b3Amount = amount
        row.b3ProductTypes = products
      }
      addCategory(prefix, numericAmount)
      continue
    }

    if (/^GAJI SECURITY \d+ HARI \(/i.test(prefix)) {
      const periodText = prefix.replace(/^GAJI SECURITY \d+ HARI \((.+)\)$/i, '$1')
      const securityPeriod = helpers.parseSecurityPeriodLabel(periodText)
      if (!securityPeriod) throw new Error('periode Gaji Security pada output tidak valid')
      const identity = parseMakerAccountIdentity(segments[0] ?? '')
      const mapping = helpers.getSecurityPaymentAccount(kitchen.name, masterData)
      if (!mapping || !makerIdentityMatches(identity, mapping)) {
        throw new Error('rekening Gaji Security tidak cocok dengan mapping dapur')
      }
      let row = dailyPayments.find(entry => entry.category === 'security')
      if (!row) {
        row = helpers.createSecurityPayrollEntry(fallbackDailyId++, kitchen.name, masterData)
        dailyPayments.push(row)
      }
      row.workPeriod = securityPeriod
      row.amount = amount
      row.ownerName = identity.ownerName
      row.bank = identity.bank
      row.accountNumber = normalizeImportAccountNumber(identity.accountNumber)
      addCategory('Gaji Security', numericAmount)
      continue
    }

    if (prefix === 'INSENTIF FASILITAS SPPG') {
      const identity = parseMakerAccountIdentity(segments[0] ?? '')
      const rental = helpers.getSppgRental(kitchen.name, masterData)
      if (!rental || !makerIdentityMatches(identity, rental)) {
        throw new Error('rekening Insentif SPPG tidak cocok dengan mapping dapur')
      }
      if (!sewaEntry) throw new Error('baris Insentif SPPG tidak tersedia')
      sewaEntry.amount = amount
      sewaEntry.ownerName = identity.ownerName
      sewaEntry.bank = identity.bank
      sewaEntry.accountNumber = normalizeImportAccountNumber(identity.accountNumber)
      addCategory('INSENTIF FASILITAS SPPG', numericAmount)
      continue
    }

    const payrollLabels = prefix.split(',').map(item => item.trim()).filter(Boolean)
    if (payrollLabels.some(label => Boolean(payrollKinds[label]))) {
      const identity = parseMakerAccountIdentity(segments[0] ?? '')
      const kinds = payrollLabels.map(label => {
        const kind = payrollKinds[label]
        if (!kind) throw new Error('kategori gaji/insentif tidak dikenali: ' + label)
        return kind
      })
      const mapped = helpers.getDailyPaymentMappingForKinds(kitchen.name, kinds, masterData)
      if (mapped && !makerIdentityMatches(identity, mapped)) {
        throw new Error('rekening Gaji/Insentif tidak cocok dengan mapping dapur')
      }
      const kindKey = [...new Set(kinds)].sort((a, b) => a.localeCompare(b, 'id')).join('|')
      let row = dailyPayments.find(entry =>
        entry.category === 'gaji' &&
        [...entry.kinds].sort((a, b) => a.localeCompare(b, 'id')).join('|') === kindKey
      )
      if (!row) {
        row = {
          id: fallbackDailyId++,
          category: 'gaji',
          kinds: [...new Set(kinds)],
          bank: identity.bank,
          accountNumber: normalizeImportAccountNumber(identity.accountNumber),
          ownerName: identity.ownerName,
          amount: ''
        }
        dailyPayments.push(row)
      }
      row.amount = amount
      row.bank = identity.bank
      row.accountNumber = normalizeImportAccountNumber(identity.accountNumber)
      row.ownerName = identity.ownerName
      addCategory(payrollLabels.length > 1 ? 'GAJI + INSENTIF PIC' : payrollLabels[0], numericAmount)
      continue
    }

    if (prefix === 'OPS HARIAN' || prefix === 'GAS') {
      const identity = parseMakerAccountIdentity(segments[0] ?? '')
      const noteSegments = segments.slice(1)
      const note = noteSegments.find(part => part.toUpperCase() !== 'VA') ?? ''
      const isVirtualAccount = noteSegments.some(part => part.toUpperCase() === 'VA')
      const gasMatch = /^Gas(?:\s+(12kg|50kg))?(?:\s+\((\d+)\s+tabung\))?(?:,\s*(.*))?$/i.exec(note)

      if (gasMatch || prefix === 'GAS') {
        const arutalaRule = gasRules.find(rule => {
          if (normalizeImportIdentity(rule.accounts?.name ?? '') !== 'koperasi arutala' || !rule.accounts) return false
          const expectedOwner = helpers.capitalizeEachWord(rule.supplier?.business_name || rule.accounts.name)
          return makerIdentityMatches(identity, {
            ownerName: expectedOwner,
            bank: rule.accounts.bank,
            accountNumber: rule.accounts.account_number ?? '-'
          })
        })
        if (!arutalaRule?.accounts) {
          throw new Error('Rekening GAS Arutala tidak cocok dengan mapping dapur ' + kitchen.name)
        }
        if (prefix === 'GAS' && !gasMatch) throw new Error('baris GAS tidak memiliki keterangan Gas yang valid')
        gasId += 1
        gas.push({
          ...helpers.emptySimpleEntry(gasId),
          accountId: arutalaRule.accounts.id,
          amount,
          ownerName: identity.ownerName,
          bank: identity.bank,
          accountNumber: normalizeImportAccountNumber(identity.accountNumber),
          need: 'Gas',
          gasQuantity: gasMatch?.[2] ?? '',
          gasSize: gasMatch?.[1] === '12kg' || gasMatch?.[1] === '50kg' ? gasMatch[1] : '',
          gasNote: gasMatch?.[3]?.trim() ?? '',
          transactionType: 'gas'
        })
        addCategory('GAS', numericAmount)
        continue
      }

      const mappedOps = mappedOpsRules.find(rule => makerIdentityMatches(identity, {
        ownerName: rule.owner_name, bank: rule.bank, accountNumber: rule.account_number
      }))
      if (mappedOps) {
        operationalId += 1
        operasional.push({
          ...helpers.createOperationalEntry(operationalId),
          operationalRuleType: 'ops_harian',
          operationalRuleId: mappedOps.id,
          ownerName: identity.ownerName,
          bank: identity.bank,
          accountNumber: normalizeImportAccountNumber(identity.accountNumber),
          amount,
          customAccount: false,
          need: note || 'Ops Harian'
        })
        addCategory('OPS HARIAN', numericAmount)
        continue
      }

      const mappedSalary = mappedSalaryRules.find(rule => makerIdentityMatches(identity, {
        ownerName: rule.owner_name, bank: rule.bank, accountNumber: rule.account_number
      }))
      if (mappedSalary) {
        operationalId += 1
        const defaultNote = mappedSalary.rule_type === 'gaji_akuntan'
          ? 'Gaji Pengawas Keuangan'
          : 'Gaji Pengawas Gizi'
        operasional.push({
          ...helpers.createOperationalEntry(operationalId),
          operationalRuleType: mappedSalary.rule_type as SimpleEntry['operationalRuleType'],
          operationalRuleId: mappedSalary.id,
          ownerName: identity.ownerName,
          bank: identity.bank,
          accountNumber: normalizeImportAccountNumber(identity.accountNumber),
          amount,
          customAccount: true,
          need: note || defaultNote,
          isVirtualAccount
        })
        addCategory('GAJI PENGAWAS', numericAmount)
        continue
      }

      const arutalaIdentity = gasRules.some(rule =>
        normalizeImportIdentity(rule.accounts?.name ?? '') === 'koperasi arutala' &&
        Boolean(rule.accounts && rule.supplier) &&
        makerIdentityMatches(identity, {
          ownerName: helpers.capitalizeEachWord(rule.supplier?.business_name || rule.accounts?.name || ''),
          bank: rule.accounts?.bank ?? '',
          accountNumber: rule.accounts?.account_number ?? '-'
        })
      )
      operationalId += 1
      operasional.push({
        ...helpers.createOperationalEntry(operationalId),
        ownerName: identity.ownerName,
        bank: identity.bank,
        accountNumber: normalizeImportAccountNumber(identity.accountNumber),
        amount,
        customAccount: true,
        useArutalaAccount: arutalaIdentity,
        need: note,
        isVirtualAccount
      })
      addCategory(arutalaIdentity ? 'ARUTALA' : 'OPS HARIAN', numericAmount)
      continue
    }

    throw new Error('kategori "' + prefix + '" belum didukung oleh parser Maker-Pencairan')
  }

  const transaction = helpers.normalizeTransaction({
    ...base,
    date: transactionDate,
    rab,
    gas,
    operasional,
    pencairan_harian: dailyPayments,
    lain_lain: [helpers.emptyOtherEntry(1)],
    arutala_lain_lain: [],
    arutala_by_date: {},
    legacy_gaji: []
  }, transactionDate)
  transaction.arutala_by_date = {
    ...(transaction.arutala_by_date ?? {}),
    [transactionDate]: {
      gas: transaction.gas,
      lain_lain: transaction.operasional.filter(entry => entry.useArutalaAccount)
    }
  }

  return {
    kitchenId: kitchen.id,
    kitchenName: kitchen.name,
    transactionDate,
    sourceHeader,
    transaction,
    output: [sourceHeader, ...lines].join('\n'),
    lines: [...lines],
    categories: [...categories.entries()].map(([label, value]) => ({
      label, count: value.count, amount: value.amount
    })).sort((a, b) => a.label.localeCompare(b.label, 'id', { sensitivity: 'base' })),
    totalRab,
    totalOpsHarian,
    totalOverall
  }
}

function parseMakerOutputText(raw: string, masterData: MakerMasterData | null, helpers: ParserHelpers): MakerImportParseResult {
  if (!masterData) return { groups: [], errors: ['Master data belum selesai dimuat.'] }
  const errors: string[] = []
  const builders: Array<{ kitchen: MakerKitchen; date: string; lines: string[]; header: string }> = []
  let current: { kitchen: MakerKitchen; date: string; lines: string[]; header: string } | null = null
  const finishCurrent = () => {
    if (current) builders.push(current)
    current = null
  }

  raw.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.trim()
    if (!line) return
    const header = parseMakerOutputHeader(line)
    if (header) {
      finishCurrent()
      if (header.eventMarker) {
        errors.push('Baris ' + (index + 1) + ': output ' + header.eventMarker + ' adalah delta revisi, bukan snapshot final.')
        return
      }
      const kitchen = masterData.kitchens.find(item =>
        item.name.trim().toLocaleLowerCase('id-ID') === header.kitchenName.toLocaleLowerCase('id-ID')
      )
      if (!kitchen) {
        errors.push('Baris ' + (index + 1) + ': dapur "' + header.kitchenName + '" tidak ditemukan di master data.')
        return
      }
      current = { kitchen, date: header.transactionDate, lines: [], header: line }
      return
    }
    if (!current) {
      errors.push('Baris ' + (index + 1) + ': baris transaksi muncul sebelum header dapur/tanggal.')
      return
    }
    current.lines.push(line)
  })
  finishCurrent()

  const groups: MakerImportGroup[] = []
  const seenGroups = new Set<string>()
  for (const builder of builders) {
    const key = builder.kitchen.id + ':' + builder.date
    if (seenGroups.has(key)) {
      errors.push('Dapur ' + builder.kitchen.name + ' tanggal ' + helpers.formatDate(builder.date) + ' muncul lebih dari sekali di paste.')
      continue
    }
    seenGroups.add(key)
    if (!builder.lines.length) {
      errors.push('Dapur ' + builder.kitchen.name + ' tanggal ' + helpers.formatDate(builder.date) + ': tidak ada baris transaksi.')
      continue
    }
    try {
      groups.push(parseMakerOutputGroup(builder.kitchen, builder.date, builder.lines, builder.header, masterData, helpers))
    } catch (error) {
      errors.push('Dapur ' + builder.kitchen.name + ' tanggal ' + helpers.formatDate(builder.date) + ': ' +
        (error instanceof Error ? error.message : 'baris output tidak dapat dibaca'))
    }
  }
  if (!builders.length && !errors.length) errors.push('Output kosong. Paste hasil Copy dari Maker-Pencairan.')
  return { groups, errors }
}

export function parseMakerOutputTextLazy(
  raw: string,
  masterData: MakerMasterData | null,
  helpers: ParserHelpers
): MakerImportParseResult {
  return parseMakerOutputText(raw, masterData, helpers)
}
