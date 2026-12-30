import { useEffect, useSyncExternalStore } from 'react'
import { announce } from '../lib/a11y'
import { loadAppVoice } from '../lib/tts'
import { getLoads, subscribeLoads, TOTAL_BYTES, type Part } from '../voice/loads'
import { loadAsr } from '../voice/local'
import { btnSecondary, Notice } from './ui'

const mb = (bytes: number) => Math.round(bytes / 1e6)

/** Fetches speech recognition, and the app's voice unless a screen reader does the talking, and says how far it is. */
export function SpeechReady({ voice }: { voice: boolean }) {
  const loads = useSyncExternalStore(subscribeLoads, getLoads)
  const parts: Part[] = voice ? ['asr', 'voice'] : ['asr']
  const states = parts.map((p) => loads[p].state)
  const ready = states.every((s) => s === 'ready')
  const failed = !ready && states.every((s) => s === 'ready' || s === 'failed')
  const total = parts.reduce((n, p) => n + TOTAL_BYTES[p], 0)
  const got = Math.min(total, parts.reduce((n, p) => n + loads[p].bytes, 0)) // a server that unpacks files sends more

  const load = () => { loadAsr().catch(() => {}); if (voice) void loadAppVoice() }
  useEffect(load, [voice])
  useEffect(() => { if (ready) announce('Speech is ready on this device.') }, [ready])

  if (ready) return <Notice tone="ok"><p>Speech is ready on this device. Your voice does not leave it.</p></Notice>
  if (failed) return (
    <Notice tone="warn">
      <p>Speech could not be set up on this device, so your browser's own speech is used where needed.</p>
      <button type="button" className={`${btnSecondary} mt-2`} onClick={load}>Try again</button>
    </Notice>
  )
  return (
    <div className="space-y-2 rounded-md border border-line bg-raised p-3 text-sm">
      <p>{got < total ? `Getting speech ready on this device: ${mb(got)} of ${mb(total)} MB. This happens only once.` : 'Starting speech on this device…'}</p>
      <progress aria-label="Speech download" max={total} value={got} className="h-2 w-full accent-[var(--accent)]" />
    </div>
  )
}
