import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { announce } from '../lib/a11y'
import { defaultDeps, VoiceEngine, type EngineDeps } from './engine'
import type { SpeechContext } from './tidy'
import type { EngineStatus } from './types'

/** Hold-to-talk voice capture. `release()` resolves with the final transcript (or null on failure). It calls `stopped` when
 *  the recording has ended: until it resolves, a new one cannot start. */
export function useVoice(sid: string, deps?: EngineDeps) {
  const engine = useMemo(() => new VoiceEngine(deps ?? defaultDeps(sid)), [sid, deps])
  const [status, setStatus] = useState<EngineStatus>(engine.status)
  const [partial, setPartial] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [holding, setHolding] = useState(false)
  const starting = useRef<Promise<void> | null>(null)

  useEffect(() => {
    let last = ''
    const unsub = engine.subscribe((s) => {
      setStatus(s)
      if (s.state !== last) { last = s.state; announce(`Voice ${s.state.toLowerCase()}. ${s.detail}`) }
    })
    const on = () => engine.setOnline(true)
    const off = () => engine.setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    void engine.init()
    return () => { unsub(); window.removeEventListener('online', on); window.removeEventListener('offline', off); engine.abort() }
  }, [engine])

  /** `context`: what is being dictated; without it, plain sentences. False: the recording before is still being worked out. */
  const press = useCallback((context?: SpeechContext): boolean => {
    if (starting.current || engine.busy) return false
    setError(null); setPartial(''); setHolding(true)
    starting.current = engine.begin(setPartial, context).catch((e: Error) => {
      setError(e.message); setHolding(false); announce(e.message)
      throw e
    })
    starting.current.catch(() => {}) // reported above; release() still sees the rejection when it awaits
    return true
  }, [engine])

  const release = useCallback(async (stopped?: () => void): Promise<string | null> => {
    const s = starting.current
    if (!s) return null
    starting.current = null
    setHolding(false)
    try { await s } catch { return null }  // the start error was already reported
    stopped?.()
    try {
      const text = await engine.end()
      setPartial(text)
      return text
    } catch (e) {
      setError((e as Error).message); announce((e as Error).message)
      return null
    }
  }, [engine])

  const retry = useCallback(() => { setError(null); void engine.init() }, [engine])

  return { status, config: engine.config, partial, error, holding, press, release, retry }
}
