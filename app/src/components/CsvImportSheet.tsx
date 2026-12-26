import { useEffect, useMemo, useRef, useState } from 'react'
import defaultCategories from '../../../config/categories.json'
import {
  commitCsvImport,
  defaultCategoryMap,
  defaultPaymentMap,
  detectColumns,
  extractDistinctValues,
  loadExistingDedupeSets,
  parseCsvPreview,
  type CsvColumnMap,
  type CsvTable,
  type DateOrder,
  type SkipReason,
} from '../lib/csvImport'
import { categoryLabel, t } from '../lib/locale'
import { prefersReducedMotion } from '../lib/motion'
import { getCategories } from '../lib/settings'
import type { PaymentMethod } from '../lib/types'
import { toFormError } from './errors'
import { formatAmount, PAYMENT_LABELS } from './format'

const PREVIEW_LIMIT = 5

function skipReasonLabel(reason: SkipReason): string {
  return {
    extra_fields: t('extra columns (unquoted delimiter?)', '欄位數量過多（可能有未加引號的分隔符號）'),
    income: t('income or transfer rows', '收入或轉帳列'),
    unknown_type: t('unrecognized type', '無法辨識的收支類型'),
    invalid_date: t('unrecognized date', '無法辨識的日期'),
    ambiguous_date: t('ambiguous day/month date (choose date order below)', '日期的日/月順序不明（請在下方選擇日期順序）'),
    empty_item: t('empty item', '品項空白'),
    item_too_long: t('item longer than 500 characters', '品項超過 500 個字元'),
    invalid_amount: t('amount is not a number', '金額不是有效數字'),
    amount_range: t('amount is zero or too large', '金額為 0 或過大'),
    positive_in_signed: t('positive amount in a file with negatives', '含負數檔案中的正數金額'),
  }[reason]
}

const DEFAULT_CATEGORY_NAMES = defaultCategories.map((category) => category.name)

export function CsvImportSheet({
  fileName,
  table,
  onImported,
  onClose,
}: {
  fileName: string
  table: CsvTable
  onImported: (result: {
    imported: number
    duplicates: number
    skipped: number
    mappings: number
  }) => void
  onClose: () => void
}) {
  const [categories, setCategories] = useState<string[]>(DEFAULT_CATEGORY_NAMES)
  const [existing, setExisting] = useState<{ ids: Set<string>; dedupeKeys: Set<string> }>(() => ({
    ids: new Set(),
    dedupeKeys: new Set(),
  }))
  const [columns, setColumns] = useState<CsvColumnMap>(() => detectColumns(table.headers))
  const [dateOrder, setDateOrder] = useState<DateOrder>('auto')
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, string | null>>({})
  const [paymentOverrides, setPaymentOverrides] = useState<Record<string, PaymentMethod | null>>({})
  const [busy, setBusy] = useState(false)
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const closeTimer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  function requestClose(afterClose?: () => void) {
    if (closing) return
    const finish = () => {
      dialog.current?.close()
      afterClose?.()
    }
    if (prefersReducedMotion()) {
      finish()
      return
    }
    setClosing(true)
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      finish()
    }, 170)
  }

  const initialColumns = useMemo(() => detectColumns(table.headers), [table.headers])
  const initialMissingRequired =
    initialColumns.date === null || initialColumns.item === null || initialColumns.amount === null
  const initialPreview = useMemo(
    () =>
      parseCsvPreview(table, {
        columns: initialColumns,
        dateOrder: 'auto',
        categoryMap: {},
        paymentMap: {},
        categories: DEFAULT_CATEGORY_NAMES,
      }),
    [table, initialColumns],
  )
  const initialUnmappedCategories = useMemo(() => {
    const mapped = defaultCategoryMap(initialPreview.rawCategories, DEFAULT_CATEGORY_NAMES)
    return initialPreview.rawCategories.some((value) => mapped[value] === null)
  }, [initialPreview.rawCategories])
  const initialUnmappedPayments = useMemo(() => {
    const mapped = defaultPaymentMap(initialPreview.rawPayments)
    return initialPreview.rawPayments.some((value) => mapped[value] === null)
  }, [initialPreview.rawPayments])

  useEffect(() => {
    let active = true
    void Promise.all([getCategories(), loadExistingDedupeSets()]).then(([cats, sets]) => {
      if (!active) return
      setCategories(cats)
      setExisting(sets)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    heading.current?.focus()
    const viewport = window.visualViewport
    const fit = () => element.style.setProperty('--visible', `${viewport?.height}px`)
    if (viewport) fit()
    viewport?.addEventListener('resize', fit)
    return () => {
      viewport?.removeEventListener('resize', fit)
      element.close()
    }
  }, [])

  const rawCategories = useMemo(
    () => extractDistinctValues(table, columns.category),
    [table, columns.category],
  )
  const rawPayments = useMemo(
    () => extractDistinctValues(table, columns.payment),
    [table, columns.payment],
  )

  const categoryMap = useMemo(
    () => ({ ...defaultCategoryMap(rawCategories, categories), ...categoryOverrides }),
    [rawCategories, categories, categoryOverrides],
  )
  const paymentMap = useMemo(
    () => ({ ...defaultPaymentMap(rawPayments), ...paymentOverrides }),
    [rawPayments, paymentOverrides],
  )

  const preview = useMemo(
    () =>
      parseCsvPreview(
        table,
        { columns, dateOrder, categoryMap, paymentMap, categories },
        existing.ids,
        existing.dedupeKeys,
      ),
    [table, columns, dateOrder, categoryMap, paymentMap, categories, existing],
  )

  const missingRequired =
    columns.date === null || columns.item === null || columns.amount === null
  const activeCategories = preview.rawCategories
  const activePayments = preview.rawPayments
  const unmappedCategories = activeCategories.filter((raw) => categoryMap[raw] === null).length
  const unmappedPayments = activePayments.filter((raw) => paymentMap[raw] === null).length
  const skipEntries = Object.entries(preview.skipCounts) as [SkipReason, number][]
  const sampleRows = (preview.newRows.length > 0 ? preview.newRows : preview.rows).slice(
    0,
    PREVIEW_LIMIT,
  )

  function updateColumn(field: keyof CsvColumnMap, value: string) {
    setColumns((current) => ({ ...current, [field]: value === '' ? null : Number(value) }))
  }

  async function confirm() {
    if (busy || preview.newRows.length === 0) return
    setBusy(true)
    setError('')
    try {
      const result = await commitCsvImport(preview)
      requestClose(() => onImported(result))
    } catch (failure) {
      setError(toFormError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  const columnFields: { key: keyof CsvColumnMap; label: string; required?: boolean }[] = [
    { key: 'date', label: t('Date', '日期'), required: true },
    { key: 'item', label: t('Item / note', '品項／備註'), required: true },
    { key: 'amount', label: t('Amount', '金額'), required: true },
    { key: 'category', label: t('Category (optional)', '類別（選填）') },
    { key: 'payment', label: t('Payment / account (optional)', '付款方式／帳戶（選填）') },
    { key: 'type', label: t('Income / expense type (optional)', '收支類型（選填）') },
  ]

  return (
    <dialog
      ref={dialog}
      className="sheet"
      data-closing={closing ? 'true' : undefined}
      aria-labelledby="csv-sheet-title"
      onCancel={(event) => {
        event.preventDefault()
        requestClose()
      }}
      onClick={(event) => {
        if (event.target === dialog.current) requestClose()
      }}
      onClose={() => {
        if (!dialog.current?.open) onClose()
      }}
    >
      <h2 id="csv-sheet-title" ref={heading} tabIndex={-1}>
        {t('Import CSV', '匯入 CSV')}
      </h2>
      <p className="meta">{fileName}</p>

      <div className="csv-summary" role="status">
        {missingRequired ? (
          <p className="error">
            {t(
              'Choose the Date, Item, and Amount columns below.',
              '請在下方選擇「日期」、「品項」與「金額」欄位。',
            )}
          </p>
        ) : (
          <p>
            <strong>
              {t(`${preview.newRows.length} ready to import`, `可匯入 ${preview.newRows.length} 筆`)}
            </strong>
            {preview.duplicateCount > 0 &&
              t(
                ` · ${preview.duplicateCount} already imported`,
                ` · ${preview.duplicateCount} 筆已存在`,
              )}
            {preview.skipped.length > 0 &&
              t(` · ${preview.skipped.length} skipped`, ` · ${preview.skipped.length} 筆略過`)}
          </p>
        )}
        {preview.hasSignedMix && (
          <p className="meta">
            {t(
              'No type column and amounts have both signs: only negative amounts are imported as expenses.',
              '沒有收支欄位且金額同時有正負數：僅匯入負數作為支出。',
            )}
          </p>
        )}
        {skipEntries.length > 0 && (
          <ul className="csv-skips meta">
            {skipEntries.map(([reason, count]) => (
              <li key={reason}>
                {t(`${count} ${skipReasonLabel(reason)}`, `${count} 筆：${skipReasonLabel(reason)}`)}
              </li>
            ))}
          </ul>
        )}
      </div>

      {(preview.ambiguousDateCount > 0 || dateOrder !== 'auto') && (
        <label className="field">
          <span>{t('Date order', '日期順序')}</span>
          <select value={dateOrder} onChange={(e) => setDateOrder(e.target.value as DateOrder)}>
            <option value="auto">{t('Auto (YYYY-MM-DD)', '自動偵測（年-月-日）')}</option>
            <option value="mdy">{t('Month / Day / Year (MM/DD/YYYY)', '月 / 日 / 年 (MM/DD/YYYY)')}</option>
            <option value="dmy">{t('Day / Month / Year (DD/MM/YYYY)', '日 / 月 / 年 (DD/MM/YYYY)')}</option>
          </select>
        </label>
      )}

      <details className="csv-section" open={initialMissingRequired || undefined}>
        <summary>
          {t('Columns', '欄位對應')}
          {missingRequired && <span className="flag"> · {t('Check required', '需要確認')}</span>}
        </summary>
        <div className="csv-map">
          {columnFields.map(({ key, label, required }) => (
            <label key={key} className="field">
              <span>{label}</span>
              <select
                value={columns[key] === null ? '' : String(columns[key])}
                onChange={(e) => updateColumn(key, e.target.value)}
              >
                <option value="">
                  {required ? t('Choose column…', '選擇欄位…') : t('None', '不使用')}
                </option>
                {table.headers.map((header, index) => (
                  <option key={`${index}-${header}`} value={String(index)}>
                    {header}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </details>

      {activeCategories.length > 0 && (
        <details className="csv-section" open={initialUnmappedCategories || undefined}>
          <summary>
            {t(`Categories (${activeCategories.length})`, `類別對應（${activeCategories.length} 項）`)}
            {unmappedCategories > 0 && (
              <span className="meta">
                {' '}
                · {t(`${unmappedCategories} auto-classify`, `${unmappedCategories} 項待分類`)}
              </span>
            )}
          </summary>
          <div className="csv-map">
            {activeCategories.map((raw) => (
              <label key={raw} className="field">
                <span>{raw}</span>
                <select
                  value={categoryMap[raw] ?? ''}
                  onChange={(e) =>
                    setCategoryOverrides((current) => ({
                      ...current,
                      [raw]: e.target.value || null,
                    }))
                  }
                >
                  <option value="">{t('Auto-classify (pending)', '自動分類（待分類）')}</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {categoryLabel(cat)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </details>
      )}

      {activePayments.length > 0 && (
        <details className="csv-section" open={initialUnmappedPayments || undefined}>
          <summary>
            {t(`Payments (${activePayments.length})`, `付款方式對應（${activePayments.length} 項）`)}
            {unmappedPayments > 0 && (
              <span className="meta">
                {' '}
                · {t(`${unmappedPayments} unmapped`, `${unmappedPayments} 項未指定`)}
              </span>
            )}
          </summary>
          <div className="csv-map">
            {activePayments.map((raw) => (
              <label key={raw} className="field">
                <span>{raw}</span>
                <select
                  value={paymentMap[raw] ?? ''}
                  onChange={(e) =>
                    setPaymentOverrides((current) => ({
                      ...current,
                      [raw]: (e.target.value || null) as PaymentMethod | null,
                    }))
                  }
                >
                  <option value="">{t('None', '不指定')}</option>
                  <option value="cash">{PAYMENT_LABELS.cash}</option>
                  <option value="card">{PAYMENT_LABELS.card}</option>
                  <option value="cod">{PAYMENT_LABELS.cod}</option>
                </select>
              </label>
            ))}
          </div>
        </details>
      )}

      {sampleRows.length > 0 && (
        <div className="csv-preview">
          <h3>
            {t(
              `Preview (first ${sampleRows.length})`,
              `預覽（前 ${sampleRows.length} 筆）`,
            )}
          </h3>
          <ul>
            {sampleRows.map((row) => (
              <li key={row.id}>
                <span className="csv-preview-item">{row.item}</span>
                <span className="num">{formatAmount(row.amount)}</span>
                <span className="meta">
                  {row.occurred_on} ·{' '}
                  {row.category ? categoryLabel(row.category) : t('Pending', '待分類')}
                  {row.payment_method ? ` · ${PAYMENT_LABELS[row.payment_method]}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={busy || missingRequired || preview.newRows.length === 0}
          onClick={() => void confirm()}
        >
          {busy
            ? t('Importing…', '匯入中…')
            : t(`Import ${preview.newRows.length} entries`, `匯入 ${preview.newRows.length} 筆支出`)}
        </button>
        <button type="button" onClick={() => requestClose()}>
          {t('Cancel', '取消')}
        </button>
      </div>
    </dialog>
  )
}
