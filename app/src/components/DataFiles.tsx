import { useState, type ChangeEvent } from 'react'
import { exportCsv, exportJson, importJson, shareOrDownload } from '../lib/exporter'
import { requestSync } from '../lib/sync'
import { toFormError } from './errors'

export function DataFiles() {
  const [waiting, setWaiting] = useState<File | null>(null)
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
        setMessage(`${file.name} is ready.`)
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

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    setWaiting(null)
    await run(async () => {
      const { entries, mappings } = await importJson(file)
      requestSync()
      setMessage(`Imported ${entries} entries and ${mappings} item mappings.`)
    })
    // Lets the same file be chosen again.
    input.value = ''
  }

  return (
    <section aria-labelledby="files-heading">
      <h2 id="files-heading">Your data</h2>
      <div className="actions">
        <button type="button" onClick={() => run(async () => hand(await exportJson()))}>
          Export JSON
        </button>
        <button type="button" onClick={() => run(async () => hand(await exportCsv()))}>
          Export CSV
        </button>
        {waiting && (
          <button type="button" className="primary" onClick={() => run(() => hand(waiting))}>
            Save file
          </button>
        )}
      </div>
      <label className="field">
        <span>Import JSON</span>
        <input type="file" accept=".json,application/json" onChange={load} />
      </label>
      <p className="report" role="status">
        {message}
      </p>
    </section>
  )
}
