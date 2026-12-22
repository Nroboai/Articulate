import { ArrowLeft, Mic, Square, Video } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import './recorder.css'

type RecorderProps = {
  prompt: string
  seconds: number
  camera: boolean
  onCancel: () => void
  onFinish: (blob: Blob) => void
}

type Status = 'opening' | 'recording' | 'finishing' | 'error'

const barCount = 48
const minimumRecordingMs = 750
const emptyWave = Array<number>(barCount).fill(0)

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function deviceError(error: unknown, camera: boolean) {
  const devices = camera ? 'microphone and camera' : 'microphone'
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return `Allow access to your ${devices} in your device settings, then try again.`
      case 'NotFoundError':
      case 'OverconstrainedError':
        return `Connect your ${devices} and try again.`
      case 'NotReadableError':
        return `Close any other app using your ${devices}, then try again.`
    }
  }
  return `The ${devices} could not be opened. Check your device and try again.`
}

export default function Recorder({ prompt, seconds, camera, onCancel, onFinish }: RecorderProps) {
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<Status>('opening')
  const [message, setMessage] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const [wave, setWave] = useState(emptyWave)
  const preview = useRef<HTMLVideoElement>(null)
  const stopRecording = useRef<(() => void) | null>(null)
  const finish = useRef(onFinish)
  const durationMs = Math.max(1, seconds) * 1000

  useEffect(() => {
    finish.current = onFinish
  }, [onFinish])

  useEffect(() => {
    let active = true
    let requestedStop = false
    let stream: MediaStream | undefined
    let recorder: MediaRecorder | undefined
    let audioContext: AudioContext | undefined
    let deadline: number | undefined
    let ticker: number | undefined
    let levelTimer: number | undefined
    let startedAt = 0
    const video = preview.current
    const chunks: Blob[] = []

    function release() {
      window.clearTimeout(deadline)
      window.clearInterval(ticker)
      window.clearInterval(levelTimer)
      stopRecording.current = null
      if (recorder) {
        recorder.ondataavailable = null
        recorder.onstop = null
        recorder.onerror = null
        if (recorder.state !== 'inactive') recorder.stop()
      }
      for (const track of stream?.getTracks() ?? []) {
        track.onended = null
        track.stop()
      }
      if (video) video.srcObject = null
      if (audioContext && audioContext.state !== 'closed') void audioContext.close().catch(() => {})
    }

    function fail(reason: string) {
      release()
      setMessage(reason)
      setStatus('error')
    }

    function stop() {
      if (!recorder || recorder.state !== 'recording' || requestedStop) return
      requestedStop = true
      window.clearTimeout(deadline)
      window.clearInterval(ticker)
      window.clearInterval(levelTimer)
      setElapsed(Math.min(durationMs, performance.now() - startedAt))
      setStatus('finishing')
      recorder.stop()
    }

    async function openDevices() {
      try {
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
          fail('Recording is unavailable on this device.')
          return
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: camera ? { width: { ideal: 960 }, height: { ideal: 540 } } : false,
        })
        if (!active) {
          stream.getTracks().forEach(track => track.stop())
          return
        }

        const preferredType = camera ? 'video/webm;codecs=vp8,opus' : 'audio/webm;codecs=opus'
        recorder = new MediaRecorder(stream, MediaRecorder.isTypeSupported(preferredType) ? { mimeType: preferredType } : undefined)
        recorder.ondataavailable = event => {
          if (event.data.size > 0) chunks.push(event.data)
        }
        recorder.onerror = () => fail('The recording was interrupted. Try again to start a new take.')
        recorder.onstop = () => {
          if (!active) return
          if (!requestedStop) {
            fail('The recording was interrupted. Check your device and try again.')
            return
          }
          const clip = new Blob(chunks, { type: chunks[0]?.type || recorder?.mimeType || preferredType })
          release()
          if (!clip.size) {
            setMessage('No audio was captured. Check your microphone and try again.')
            setStatus('error')
            return
          }
          finish.current(clip)
        }
        for (const track of stream.getTracks()) {
          track.onended = () => {
            if (!requestedStop) fail('A recording device disconnected. Reconnect it and try again.')
          }
        }
        if (video) video.srcObject = stream

        recorder.start()
        startedAt = performance.now()
        stopRecording.current = stop
        ticker = window.setInterval(() => setElapsed(Math.min(durationMs, performance.now() - startedAt)), 100)
        deadline = window.setTimeout(stop, durationMs)
        setStatus('recording')

        try {
          audioContext = new AudioContext()
          const analyser = audioContext.createAnalyser()
          analyser.fftSize = 512
          audioContext.createMediaStreamSource(stream).connect(analyser)
          void audioContext.resume().catch(() => {})
          const samples = new Float32Array(analyser.fftSize)
          levelTimer = window.setInterval(() => {
            analyser.getFloatTimeDomainData(samples)
            let sum = 0
            for (const value of samples) sum += value * value
            const level = Math.min(1, Math.sqrt(sum / samples.length) * 5)
            setWave(previous => [...previous.slice(1), level])
          }, 50)
        } catch {
          // Recording can continue when a live input meter is unavailable.
        }
      } catch (error) {
        if (active) fail(deviceError(error, camera))
      }
    }

    void openDevices()
    return () => {
      active = false
      release()
    }
  }, [attempt, camera, durationMs])

  function retry() {
    setElapsed(0)
    setWave(emptyWave)
    setMessage('')
    setStatus('opening')
    setAttempt(previous => previous + 1)
  }

  const isRecording = status === 'recording'
  const remaining = Math.ceil((durationMs - elapsed) / 1000)
  const statusLabel = {
    opening: 'Connecting',
    recording: 'Recording',
    finishing: 'Finishing',
    error: 'Recording unavailable',
  }[status]

  return (
    <section className="recorder" aria-label="Practice recording">
      <div className="recorder-top">
        <button className="recorder-back" onClick={onCancel} type="button">
          <ArrowLeft size={16} aria-hidden="true" /> Back to setup
        </button>
        <span className={`recorder-status${isRecording ? ' is-recording' : ''}`} role="status">
          <span aria-hidden="true" /> {statusLabel}
        </span>
      </div>
      <div className="recorder-content">
        <header className="recorder-prompt">
          <p>Your practice prompt</p>
          <h1>{prompt}</h1>
        </header>
        {camera && (
          <div className="recorder-camera" hidden={status === 'error'}>
            {status === 'opening' && <Video size={30} aria-hidden="true" />}
            <video ref={preview} autoPlay muted playsInline aria-label="Live camera preview" />
          </div>
        )}
        {status === 'error' ? (
          <p className="recorder-message" role="alert">{message}</p>
        ) : (
          <div className="recorder-meter">
            <div className="recorder-wave" aria-hidden="true">
              {wave.map((level, index) => (
                <span key={index} style={{ height: `${4 + level * 50}px`, opacity: 0.35 + level * 0.65 }} />
              ))}
            </div>
            <div className="recorder-time" aria-label={`${remaining} seconds remaining`}>
              <Mic size={16} aria-hidden="true" />
              <span>{formatTime(remaining)}</span>
            </div>
            <div className="recorder-progress" aria-hidden="true">
              <div style={{ width: `${100 * elapsed / durationMs}%` }} />
            </div>
          </div>
        )}
        {status === 'error' ? (
          <button className="recorder-action" onClick={retry} type="button">Try again</button>
        ) : (
          <button
            className="recorder-action"
            disabled={!isRecording || elapsed < minimumRecordingMs}
            onClick={() => stopRecording.current?.()}
            type="button"
          >
            <Square size={14} fill="currentColor" aria-hidden="true" /> Finish recording
          </button>
        )}
      </div>
    </section>
  )
}
