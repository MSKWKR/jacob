import { t } from '../lib/locale'
import { useState, type ChangeEvent } from 'react'
import { decodeCsvBytes, readCsvTable, type CsvTable } from '../lib/csvImport'
import { exportCsv, exportJson, importJson, shareOrDownload } from '../lib/exporter'
import { requestSync } from '../lib/sync'
import { CsvImportSheet } from './CsvImportSheet'
import { toFormError } from './errors'

export function DataFiles() {
  const [waiting, setWaiting] = useState<File | null>(null)
  const [csvDraft, setCsvDraft] = useState<{ fileName: string; table: CsvTable } | null>(null)
  const [message, setMessage] = useState('')

  async function hand(file: File) {
    if (!navigator.canShare?.({ files: [file] })) return shareOrDownload(file)
    try {
      // Called here rather than through shareOrDownload, which hides NotAllowedError.
      await navigator.share({ files: [file] })
      setWaiting(null)
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      // The user closed the share sheet.
      if (name === 'AbortError') return
      // The tap is too old to open the sheet: a second tap on the ready file will.
      if (name === 'NotAllowedError' && waiting !== file) {
        setWaiting(file)
        setMessage(t(`${file.name} is ready.`, `${file.name} 已可儲存。`))
        return
      }
      await shareOrDownload(file)
      setWaiting(null)
    }
  }

  async function run(action: () => Promise<void>) {
    setMessage('')
    try {
      await action()
    } catch (error) {
      setMessage(toFormError(error).message)
    }
  }

  async function loadJson(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    // Lets the same file be chosen again.
    input.value = ''
    await run(() => restore(file))
  }

  async function openCsv(file: Blob, fileName: string) {
    setWaiting(null)
    const table = readCsvTable(decodeCsvBytes(await file.arrayBuffer()))
    setCsvDraft({ fileName, table })
  }

  async function loadCsv(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    input.value = ''
    await run(() => openCsv(file, file.name))
  }

  async function restore(file: Blob) {
    setWaiting(null)
    const { entries, mappings } = await importJson(file)
    requestSync()
    setMessage(t(`Imported ${entries} entries and ${mappings} item mappings.`, `已匯入 ${entries} 筆支出和 ${mappings} 條分類記錄。`))
  }

  return (
    <section aria-labelledby="files-heading">
      <h2 id="files-heading">{t('Your data', '我的資料')}</h2>
      <div className="actions file-actions">
        {import.meta.env.MODE === 'demo' && (
          <>
            <button type="button" onClick={() => run(async () => {
              const { sampleBackup } = await import('../lib/demo')
              await restore(sampleBackup())
            })}>
              {t('Import sample JSON', '匯入範例 JSON')}
            </button>
            <button type="button" onClick={() => run(async () => {
              const { sampleCsv } = await import('../lib/demo')
              await openCsv(sampleCsv(), 'sample-expenses.csv')
            })}>
              {t('Import sample CSV', '匯入範例 CSV')}
            </button>
          </>
        )}
        <button type="button" onClick={() => run(async () => hand(await exportJson()))}>
          {t('Export JSON', '匯出 JSON')}
        </button>
        <button type="button" onClick={() => run(async () => hand(await exportCsv()))}>
          {t('Export CSV', '匯出 CSV')}
        </button>
        {waiting && (
          <button type="button" className="primary" onClick={() => run(() => hand(waiting))}>
            {t('Save file', '儲存檔案')}
          </button>
        )}
      </div>
      {import.meta.env.MODE !== 'demo' && <label className="field">
        <span>{t('Import JSON', '匯入 JSON')}</span>
        <input type="file" accept=".json,application/json" onChange={loadJson} />
      </label>}
      <label className="field">
        <span>{t('Import CSV', '匯入 CSV')}</span>
        <input type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" onChange={loadCsv} />
      </label>
      <p className="report" role="status">
        {message}
      </p>
      {csvDraft && (
        <CsvImportSheet
          fileName={csvDraft.fileName}
          table={csvDraft.table}
          onClose={() => setCsvDraft(null)}
          onImported={({ imported, duplicates, skipped }) => {
            setCsvDraft(null)
            requestSync()
            const details: string[] = []
            if (duplicates > 0) details.push(t(`${duplicates} already existed`, `${duplicates} 筆已存在`))
            if (skipped > 0) details.push(t(`${skipped} skipped`, `${skipped} 筆略過`))
            const suffix = details.length > 0 ? t(` (${details.join(', ')})`, `（${details.join('、')}）`) : ''
            setMessage(t(`Imported ${imported} entries${suffix}.`, `已匯入 ${imported} 筆支出${suffix}。`))
          }}
        />
      )}
    </section>
  )
}
