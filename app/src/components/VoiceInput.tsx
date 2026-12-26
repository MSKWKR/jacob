import { Icon } from '../demo/Icon'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../lib/locale'
import { listen, type SpeechState } from '../lib/speech'

const SPEECH_MESSAGES: Record<SpeechState['status'], string> = {
  starting: t('Waiting for the microphone…', '正在啟用麥克風…'),
  listening: t('Say the item and price.', '請說出品項和金額。'),
  heard: t('Review the entry, then tap Add.', '確認內容後，再按「新增」。'),
  unsupported: t('Use the microphone on your keyboard to dictate.', '請使用鍵盤上的麥克風輸入。'),
  permission: t('Allow microphone access or use keyboard dictation.', '請允許使用麥克風，或使用鍵盤聽寫。'),
  quiet: t('No speech detected. Try again.', '沒聽到聲音，請再試一次。'),
  failed: t('Voice input is unavailable. Try the microphone on your keyboard.', '無法使用語音輸入，請試試鍵盤上的麥克風。'),
}

export function VoiceInput({
  leading,
  onDraft,
  onType,
}: {
  leading?: ReactNode
  onDraft: (text: string) => boolean
  onType: () => void
}) {
  const [speech, setSpeech] = useState<SpeechState | null>(null)
  const [draftChanged, setDraftChanged] = useState(false)
  const stopListening = useRef<(() => void) | null>(null)
  const listening = speech?.status === 'starting' || speech?.status === 'listening'

  useEffect(() => () => stopListening.current?.(), [])

  const label = listening ? t('Cancel voice input', '取消語音輸入') : t('Voice', '語音')
  function toggle() {
    if (listening) {
      stopListening.current?.()
      setSpeech(null)
      return
    }
    setDraftChanged(false)
    stopListening.current = listen((result) => {
      setSpeech(result)
      if (result.status === 'heard') setDraftChanged(!onDraft(result.text))
      if (result.status === 'unsupported' || result.status === 'permission' || result.status === 'failed') {
        onType()
      }
    })
  }

  return (
    <div className="voice-input">
      {leading}
      <button type="button" title={import.meta.env.MODE === 'demo' ? label : undefined} onClick={toggle} aria-pressed={listening}>
        {import.meta.env.MODE === 'demo'
          ? <><Icon name={listening ? 'close' : 'mic'} /><span className="sr-only">{label}</span></>
          : label}
      </button>
      {speech && <p className="capture-status" role="status">
        {draftChanged ? t('Kept the text you entered while waiting.', '已保留你等待時輸入的內容。')
          : (speech.status === 'listening' && speech.text) || SPEECH_MESSAGES[speech.status]}
      </p>}
    </div>
  )
}
