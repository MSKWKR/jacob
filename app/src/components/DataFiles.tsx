import { t } from '../lib/locale'
import { useRef, useState, type ChangeEvent } from 'react'
import { decodeCsvBytes, readCsvTable, type CsvTable } from '../lib/csvImport'
import { exportCsv, exportJson, importJson, shareOrDownload } from '../lib/exporter'
import { requestSync } from '../lib/sync'
import { CsvImportSheet } from './CsvImportSheet'
import { toFormError } from './errors'

type BusyAction = 'export-json' | 'export-csv' | 'save' | 'import' | 'sample-json' | 'sample-csv'

export function DataFiles() {
  const [waiting, setWaiting] = useState<File | null>(null)
  const [csvDraft, setCsvDraft] = useState<{ fileName: string; table: CsvTable } | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null)
  const [busyAction, setBusyAction] = useState<BusyAction | null>(null)
  const busyRef = useRef(false)
  const busy = busyAction !== null

  async function hand(file: File) {
    const exported = () =>
      setFeedback({ text: t(`Exported ${file.name}.`, `已匯出 ${file.name}。`), isError: false })
    if (!navigator.canShare?.({ files: [file] })) {
      await shareOrDownload(file)
      setWaiting(null)
      exported()
      return
    }
    try {
      // Called here rather than through shareOrDownload, which hides NotAllowedError.
      await navigator.share({ files: [file] })
      setWaiting(null)
      exported()
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      // The user closed the share sheet.
      if (name === 'AbortError') return
      // The tap is too old to open the sheet: a second tap on the ready file will.
      if (name === 'NotAllowedError' && waiting !== file) {
        setWaiting(file)
        setFeedback({
          text: t(
            `${file.name} is ready. Tap "Save file" to save it.`,
            `${file.name} 已準備好，請點「儲存檔案」。`,
          ),
          isError: false,
        })
        return
      }
      await shareOrDownload(file)
      setWaiting(null)
      exported()
    }
  }

  async function run(kind: BusyAction, action: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusyAction(kind)
    setFeedback(null)
    try {
      await action()
    } catch (error) {
      setFeedback({ text: toFormError(error).message, isError: true })
    } finally {
      busyRef.current = false
      setBusyAction(null)
    }
  }

  async function loadJson(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    // Lets the same file be chosen again.
    input.value = ''
    await run('import', () => restore(file))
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
    await run('import', () => openCsv(file, file.name))
  }

  async function restore(file: Blob) {
    setWaiting(null)
    const { entries, mappings } = await importJson(file)
    requestSync()
    setFeedback({
      text: t(
        `Imported ${entries} entries and ${mappings} item mappings.`,
        `已匯入 ${entries} 筆支出和 ${mappings} 條分類記錄。`,
      ),
      isError: false,
    })
  }

  const exportingLabel = t('Exporting…', '匯出中…')
  const importingLabel = t('Importing…', '匯入中…')
  const statusText = feedback?.text ?? (busyAction === 'import' ? importingLabel : '')
  const isError = feedback?.isError ?? false

  return (
    <section aria-labelledby="files-heading">
      <h2 id="files-heading">{t('Your data', '我的資料')}</h2>
      <div className="actions file-actions">
        {import.meta.env.MODE === 'demo' && (
          <>
            <button
              type="button"
              disabled={busy}
              aria-busy={busyAction === 'sample-json'}
              onClick={() =>
                void run('sample-json', async () => {
                  const { sampleBackup } = await import('../lib/demo')
                  await restore(sampleBackup())
                })
              }
            >
              {busyAction === 'sample-json' ? importingLabel : t('Import sample JSON', '匯入範例 JSON')}
            </button>
            <button
              type="button"
              disabled={busy}
              aria-busy={busyAction === 'sample-csv'}
              onClick={() =>
                void run('sample-csv', async () => {
                  const { sampleCsv } = await import('../lib/demo')
                  await openCsv(sampleCsv(), 'sample-expenses.csv')
                })
              }
            >
              {busyAction === 'sample-csv' ? importingLabel : t('Import sample CSV', '匯入範例 CSV')}
            </button>
          </>
        )}
        <button
          type="button"
          disabled={busy}
          aria-busy={busyAction === 'export-json'}
          onClick={() => void run('export-json', async () => hand(await exportJson()))}
        >
          {busyAction === 'export-json' ? exportingLabel : t('Export JSON', '匯出 JSON')}
        </button>
        <button
          type="button"
          disabled={busy}
          aria-busy={busyAction === 'export-csv'}
          onClick={() => void run('export-csv', async () => hand(await exportCsv()))}
        >
          {busyAction === 'export-csv' ? exportingLabel : t('Export CSV', '匯出 CSV')}
        </button>
        {waiting && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            aria-busy={busyAction === 'save'}
            onClick={() => void run('save', () => hand(waiting))}
          >
            {busyAction === 'save' ? exportingLabel : t('Save file', '儲存檔案')}
          </button>
        )}
      </div>
      {import.meta.env.MODE !== 'demo' && <label className="field">
        <span>{t('Import JSON', '匯入 JSON')}</span>
        <input type="file" accept=".json,application/json" disabled={busy} onChange={loadJson} />
      </label>}
      <label className="field">
        <span>{t('Import CSV', '匯入 CSV')}</span>
        <input
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
          disabled={busy}
          onChange={loadCsv}
        />
      </label>
      <p className={isError ? 'report error' : 'report'} role={isError ? 'alert' : 'status'}>
        {statusText}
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
            setFeedback({
              text: t(`Imported ${imported} entries${suffix}.`, `已匯入 ${imported} 筆支出${suffix}。`),
              isError: false,
            })
          }}
        />
      )}
    </section>
  )
}
