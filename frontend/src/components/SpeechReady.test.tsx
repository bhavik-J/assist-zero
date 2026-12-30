import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { loadAppVoice } from '../lib/tts'
import { setLoad } from '../voice/loads'
import { loadAsr } from '../voice/local'
import { SpeechReady } from './SpeechReady'

vi.mock('../voice/local', () => ({ loadAsr: vi.fn(async () => {}) }))
vi.mock('../lib/tts', () => ({ loadAppVoice: vi.fn(async () => {}) }))
beforeEach(() => { vi.clearAllMocks(); setLoad('asr', { state: 'idle', bytes: 0 }); setLoad('voice', { state: 'idle', bytes: 0 }) })
afterEach(cleanup)

test('fetches speech and says how far it is, then that it is ready', () => {
  render(<SpeechReady voice />)
  expect(loadAsr).toHaveBeenCalled(); expect(loadAppVoice).toHaveBeenCalled()
  act(() => { setLoad('asr', { state: 'loading', bytes: 20_000_000 }); setLoad('voice', { state: 'loading', bytes: 3_000_000 }) })
  expect(screen.getByText(/23 of 53 MB/)).toBeInTheDocument()
  expect(screen.getByRole('progressbar', { name: 'Speech download' })).toHaveAttribute('value', '23000000')
  act(() => { setLoad('asr', { state: 'ready' }); setLoad('voice', { state: 'ready' }) })
  expect(screen.getByText(/Speech is ready on this device/)).toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).toBeNull()
})

test('leaves out the voice in screen-reader mode', () => {
  render(<SpeechReady voice={false} />)
  expect(loadAppVoice).not.toHaveBeenCalled()
  act(() => setLoad('asr', { state: 'loading', bytes: 0 }))
  expect(screen.getByText(/0 of 36 MB/)).toBeInTheDocument()
})

test('when it fails, says what is used instead and offers another try', async () => {
  render(<SpeechReady voice />)
  act(() => { setLoad('asr', { state: 'failed' }); setLoad('voice', { state: 'ready' }) })
  expect(screen.getByText(/browser's own speech/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(loadAsr).toHaveBeenCalledTimes(2)
})
