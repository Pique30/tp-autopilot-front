import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react"
import Icon from "./Icon"
import RichTextEditor from "./components/RichTextEditor"
import ScriptViewerModal from "./components/ScriptViewerModal"
import {
  architectureLayers,
  requirements,
  TONES,
  toneOrder,
  type Block,
  type Script,
  type Tone,
} from "./data"
import {
  getParagraphInnerHtmlList,
  htmlToPlainText,
  plainTextToHtml,
  splitRichHtmlByParagraphs,
} from "./richText"
import {
  cloneScriptWithFreshIds,
  generateNextBlockCode,
  getDemoScripts,
  loadScripts,
  normalizeScript,
  sanitizeBlockCode,
  saveScripts,
} from "./storage"
import {
  createSyncTransport,
  loadSyncSnapshot,
  saveSyncSnapshot,
  WINDOW_TAB_ID,
  type AlertMode,
  type Contrast,
  type SyncedState,
  type SyncMessage,
  type VoiceTrackingMode,
} from "./sync"
import {
  buildScriptSpeechIndex,
  computeMicRmsPercent,
  estimateCursorFromAnchorFrac,
  evaluateLocalWindow,
  extractParagraphWordTokens,
  findContextShiftMatch,
  getSpeechRecognitionCtor,
  getWordRelativeCenterY,
  type BlockSpeechIndex,
  type MicStatus,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionLike,
  type SpeechRecognitionResultEventLike,
  type SttStatus,
  type WordDomToken,
} from "./voiceAudio"

type Page = "console" | "scripts" | "requirements" | "architecture"
const navigation = [
  { id: "console", label: "Console de operação", icon: "monitor" },
  { id: "scripts", label: "Meus roteiros", icon: "document" },
  { id: "requirements", label: "Requisitos", icon: "requirements" },
  { id: "architecture", label: "Arquitetura & segurança", icon: "shield" },
] as const

type Prefs = {
  speed: number
  fontSize: number
  lineSpacing: number
  contrast: Contrast
  guideOn: boolean
  guidePos: number
  guideOpacity: number
  alertMode: AlertMode
  mirrorX: boolean
  mirrorY: boolean
  locked: boolean
}
const prefsKey = "tp-autopilot-prefs-v1"
const defaultPrefs: Prefs = {
  speed: 32,
  fontSize: 32,
  lineSpacing: 1.55,
  contrast: "normal",
  guideOn: true,
  guidePos: 40,
  guideOpacity: 65,
  alertMode: "completo",
  mirrorX: false,
  mirrorY: false,
  locked: false,
}
const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(prefsKey) || "null")
    if (p && typeof p === "object")
      return {
        speed: clamp(p.speed, 10, 90, defaultPrefs.speed),
        fontSize: clamp(p.fontSize, 24, 52, defaultPrefs.fontSize),
        lineSpacing: clamp(p.lineSpacing, 1.2, 2.2, defaultPrefs.lineSpacing),
        contrast: ["normal", "branco", "amarelo"].includes(p.contrast)
          ? p.contrast
          : "normal",
        guideOn: p.guideOn !== false,
        guidePos: clamp(p.guidePos, 20, 65, defaultPrefs.guidePos),
        guideOpacity: clamp(p.guideOpacity, 15, 100, defaultPrefs.guideOpacity),
        alertMode: ["completo", "cor", "off"].includes(p.alertMode)
          ? p.alertMode
          : "completo",
        mirrorX: p.mirrorX === true,
        mirrorY: p.mirrorY === true,
        locked: p.locked === true,
      }
  } catch {
    /* Preferências indisponíveis: usa o padrão. */
  }
  return defaultPrefs
}
function detectPresenterWindow(): boolean {
  if (typeof window === "undefined") return false
  const params = new URLSearchParams(window.location.search)
  return (
    params.get("view") === "presenter" || window.location.hash === "#presenter"
  )
}
/** Antecedência (s) do pré-aviso e do aviso final de mudança de tom. */
const WARN_SECONDS = 25
const FINAL_SECONDS = 8
/** Diferença mínima de "peso emocional" para considerar mudança relevante de tom. */
const TONE_JUMP = 2

function ToneChip({ tone }: { tone: Tone }) {
  const t = TONES[tone]
  return (
    <span className="tone-chip" style={{ "--tone": t.color } as CSSProperties}>
      <span aria-hidden="true">{t.icon}</span>
      {t.label}
    </span>
  )
}

function timeLabel(seconds: number) {
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(seconds % 60)
    .toString()
    .padStart(2, "0")}`
}

export default function App() {
  const [isPresenterWindow] = useState(detectPresenterWindow)
  const [initialSnapshot] = useState(() =>
    detectPresenterWindow() ? loadSyncSnapshot() : null,
  )
  const [page, setPage] = useState<Page>("console")
  const [scripts, setScripts] = useState<Script[]>(() =>
    initialSnapshot?.scripts?.length
      ? initialSnapshot.scripts.map(normalizeScript)
      : loadScripts(),
  )
  const [scriptId, setScriptId] = useState(
    () => initialSnapshot?.scriptId ?? (scripts[0]?.id ?? ""),
  )
  const [blockIndex, setBlockIndex] = useState(
    () => initialSnapshot?.blockIndex ?? 0,
  )
  const [running, setRunning] = useState(
    () => initialSnapshot?.running ?? false,
  )
  const [initialPrefs] = useState(loadPrefs)
  const [speed, setSpeed] = useState(
    () => initialSnapshot?.speed ?? initialPrefs.speed,
  )
  const [fontSize, setFontSize] = useState(
    () => initialSnapshot?.fontSize ?? initialPrefs.fontSize,
  )
  const [lineSpacing, setLineSpacing] = useState(
    () => initialSnapshot?.lineSpacing ?? initialPrefs.lineSpacing,
  )
  const [contrast, setContrast] = useState<Contrast>(
    () => initialSnapshot?.contrast ?? initialPrefs.contrast,
  )
  const [guideOn, setGuideOn] = useState(
    () => initialSnapshot?.guideOn ?? initialPrefs.guideOn,
  )
  const [guidePos, setGuidePos] = useState(
    () => initialSnapshot?.guidePos ?? initialPrefs.guidePos,
  )
  const [guideOpacity, setGuideOpacity] = useState(
    () => initialSnapshot?.guideOpacity ?? initialPrefs.guideOpacity,
  )
  const [alertMode, setAlertMode] = useState<AlertMode>(
    () => initialSnapshot?.alertMode ?? initialPrefs.alertMode,
  )
  const [mirrorX, setMirrorX] = useState(
    () => initialSnapshot?.mirrorX ?? initialPrefs.mirrorX,
  )
  const [mirrorY, setMirrorY] = useState(
    () => initialSnapshot?.mirrorY ?? initialPrefs.mirrorY,
  )
  const [locked, setLocked] = useState(
    () => initialSnapshot?.locked ?? initialPrefs.locked,
  )
  const [resetSeq, setResetSeq] = useState(
    () => initialSnapshot?.resetSeq ?? 0,
  )
  const [voiceFollowing, setVoiceFollowing] = useState(
    () => initialSnapshot?.voiceFollowing ?? false,
  )
  const [voiceTrackingMode, setVoiceTrackingMode] = useState<VoiceTrackingMode>(
    () => initialSnapshot?.voiceTrackingMode ?? "idle",
  )
  const [voiceContextNote, setVoiceContextNote] = useState(
    () => initialSnapshot?.voiceContextNote ?? "",
  )
  const [micMonitoring, setMicMonitoring] = useState(false)
  const [micStatus, setMicStatus] = useState<MicStatus>("idle")
  const [micLevel, setMicLevel] = useState(0)
  const [micAlertMessage, setMicAlertMessage] = useState("")
  const [micDeviceLabel, setMicDeviceLabel] = useState("Não conectado")
  const [sttSupported] = useState(() => Boolean(getSpeechRecognitionCtor()))
  const [sttStatus, setSttStatus] = useState<SttStatus>(() =>
    getSpeechRecognitionCtor() ? "idle" : "unsupported",
  )
  const [sttConfidence, setSttConfidence] = useState<number | null>(null)
  const [sttLatencyMs, setSttLatencyMs] = useState<number | null>(null)
  const [sttTranscript, setSttTranscript] = useState("")
  const [sttMatchedLabel, setSttMatchedLabel] = useState("")
  const [sttNote, setSttNote] = useState(() =>
    getSpeechRecognitionCtor()
      ? ""
      : "SpeechRecognition (pt-BR) indisponível neste navegador. Monitoramento de microfone e rolagem manual seguem ativos.",
  )
  const [remaining, setRemaining] = useState<number | null>(null)
  const [presenter, setPresenter] = useState(false)
  const [presenterConnected, setPresenterConnected] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [editor, setEditor] = useState<Script | null>(null)
  const [editorError, setEditorError] = useState("")
  const [viewingId, setViewingId] = useState<string | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const [toast, setToast] = useState("")
  const [saveError, setSaveError] = useState(false)
  const [elapsed, setElapsed] = useState(() => initialSnapshot?.elapsed ?? 0)
  const [query, setQuery] = useState("")
  const [blockJumpQuery, setBlockJumpQuery] = useState("")
  const [checks, setChecks] = useState<boolean[]>([false, false, false, false])
  const [activeDoc, setActiveDoc] = useState("pipeline")
  const viewport = useRef<HTMLDivElement>(null)
  const player = useRef<HTMLElement>(null)
  const frame = useRef(0)
  const scrollPosition = useRef(0)
  const readingText = useRef<HTMLDivElement>(null)
  const endSpacer = useRef<HTMLDivElement>(null)
  const presenterWindowRef = useRef<Window | null>(null)
  const syncTransportRef = useRef<ReturnType<typeof createSyncTransport> | null>(
    null,
  )
  const isApplyingRemoteScroll = useRef(false)
  const suppressLocalScrollUntilRef = useRef(0)
  const isScrollLeaderRef = useRef(true)
  const skipNextBlockReset = useRef(false)
  const hasMountedBlockEffect = useRef(false)
  const lastScrollSyncAt = useRef(0)
  const wheelSyncTimerRef = useRef<number | null>(null)
  const runningRef = useRef(running)
  runningRef.current = running
  const voiceFollowingRef = useRef(voiceFollowing)
  voiceFollowingRef.current = voiceFollowing
  const voiceTrackingModeRef = useRef<VoiceTrackingMode>(voiceTrackingMode)
  voiceTrackingModeRef.current = voiceTrackingMode
  const micStatusRef = useRef<MicStatus>(micStatus)
  micStatusRef.current = micStatus
  const sttStatusRef = useRef<SttStatus>(sttStatus)
  sttStatusRef.current = sttStatus
  const lockedRef = useRef(locked)
  lockedRef.current = locked
  const audioStreamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const audioAnalyserRef = useRef<AnalyserNode | null>(null)
  const audioMeterIntervalRef = useRef<number | null>(null)
  const deviceChangeCleanupRef = useRef<(() => void) | null>(null)
  const lastAudioSignalAtRef = useRef(0)
  const flatlineStartAtRef = useRef(0)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const sttShouldRunRef = useRef(false)
  const sttRestartTimerRef = useRef<number | null>(null)
  const sttConsecutiveErrorsRef = useRef(0)
  const lastSpeechEventAtRef = useRef(0)
  const wordTokensRef = useRef<WordDomToken[]>([])
  const scriptBlocksIndexRef = useRef<BlockSpeechIndex[]>([])
  const wordCursorRef = useRef(0)
  const voiceTargetFracRef = useRef<number | null>(null)
  const lastTranscriptChunkRef = useRef("")
  const offScriptStreakRef = useRef(0)
  const firstDeviationAtRef = useRef<number | null>(null)
  const resumeStreakRef = useRef(0)
  const contextCandidateRef = useRef<{ blockIndex: number; count: number } | null>(
    null,
  )
  const contextBadgeTimerRef = useRef<number | null>(null)
  const pendingContextJumpRef = useRef<{
    blockIndex: number
    wordOffset: number
    targetFrac: number
  } | null>(null)
  /** Âncora lógica da leitura: fração do texto que está sob o marcador. */
  const anchorFrac = useRef<number | null>(
    initialSnapshot?.anchorFrac ?? null,
  )
  const isPresenterView = isPresenterWindow || presenter
  const script: Script | null =
    scripts.find((s) => s.id === scriptId) || scripts[0] || null
  const block: Block | null = script
    ? script.blocks[Math.min(blockIndex, script.blocks.length - 1)]
    : null
  const words = script
    ? script.blocks.reduce(
        (sum, b) =>
          sum + (b.text.trim() ? b.text.trim().split(/\s+/).length : 0),
        0,
      )
    : 0
  const notify = useCallback((message: string) => setToast(message), [])
  const tone = block ? TONES[block.tone] : TONES.serio
  const nextBlock = script ? script.blocks[blockIndex + 1] : undefined
  const nextTone = nextBlock ? TONES[nextBlock.tone] : null
  const toneJump =
    nextTone !== null && Math.abs(nextTone.weight - tone.weight) >= TONE_JUMP
  const secondsLeft = remaining ?? Infinity
  const alertStage: "idle" | "warn" | "final" =
    alertMode === "off" || !toneJump
      ? "idle"
      : secondsLeft <= FINAL_SECONDS
        ? "final"
        : secondsLeft <= WARN_SECONDS
          ? "warn"
          : "idle"

  const latestStateRef = useRef<SyncedState>({
    scripts,
    scriptId,
    blockIndex,
    running,
    speed,
    elapsed,
    fontSize,
    lineSpacing,
    contrast,
    guideOn,
    guidePos,
    guideOpacity,
    alertMode,
    mirrorX,
    mirrorY,
    locked,
    anchorFrac: anchorFrac.current,
    resetSeq,
    voiceFollowing,
    voiceTrackingMode,
    voiceContextNote,
  })
  latestStateRef.current = {
    scripts,
    scriptId,
    blockIndex,
    running,
    speed,
    elapsed,
    fontSize,
    lineSpacing,
    contrast,
    guideOn,
    guidePos,
    guideOpacity,
    alertMode,
    mirrorX,
    mirrorY,
    locked,
    anchorFrac: anchorFrac.current,
    resetSeq,
    voiceFollowing,
    voiceTrackingMode,
    voiceContextNote,
  }

  /** Calcula onde está o marcador dentro do texto (independe de fonte e espaçamento). */
  const updateAnchor = useCallback(() => {
    const el = viewport.current
    const rt = readingText.current
    if (!el || !rt || !rt.offsetHeight) return
    const contentTop =
      rt.getBoundingClientRect().top -
      el.getBoundingClientRect().top +
      el.scrollTop
    const guideY = (el.clientHeight * guidePos) / 100
    anchorFrac.current = (el.scrollTop + guideY - contentTop) / rt.offsetHeight
  }, [guidePos])
  /** Reposiciona a rolagem para manter a mesma palavra sob o marcador. */
  const restoreAnchor = useCallback(() => {
    const el = viewport.current
    const rt = readingText.current
    if (!el || !rt || anchorFrac.current === null) return
    const contentTop =
      rt.getBoundingClientRect().top -
      el.getBoundingClientRect().top +
      el.scrollTop
    const guideY = (el.clientHeight * guidePos) / 100
    suppressLocalScrollUntilRef.current = performance.now() + 80
    isApplyingRemoteScroll.current = true
    el.scrollTop = Math.max(
      0,
      contentTop + anchorFrac.current * rt.offsetHeight - guideY,
    )
    scrollPosition.current = el.scrollTop
    window.requestAnimationFrame(() => {
      isApplyingRemoteScroll.current = false
    })
  }, [guidePos])

  const broadcastState = useCallback((partial: Partial<SyncedState>) => {
    const merged: SyncedState = { ...latestStateRef.current, ...partial }
    latestStateRef.current = merged
    saveSyncSnapshot(merged)
    syncTransportRef.current?.send({
      type: "STATE_UPDATE",
      senderId: WINDOW_TAB_ID,
      timestamp: Date.now(),
      payload: partial,
    })
  }, [])

  const broadcastScroll = useCallback(
    (force = false) => {
      const now = performance.now()
      if (!force && now - lastScrollSyncAt.current < 45) return
      lastScrollSyncAt.current = now
      const frac = anchorFrac.current ?? 0
      const state = latestStateRef.current
      saveSyncSnapshot({ ...state, anchorFrac: frac })
      syncTransportRef.current?.send({
        type: "SCROLL_SYNC",
        senderId: WINDOW_TAB_ID,
        timestamp: Date.now(),
        scriptId: state.scriptId,
        blockIndex: state.blockIndex,
        anchorFrac: frac,
        running: state.running,
      })
    },
    [],
  )

  useEffect(() => {
    const handleMessage = (msg: SyncMessage) => {
      if (msg.type === "REQUEST_STATE") {
        if (!isPresenterWindow) {
          setPresenterConnected(true)
          updateAnchor()
          const snapshot = {
            ...latestStateRef.current,
            anchorFrac: anchorFrac.current,
          }
          saveSyncSnapshot(snapshot)
          syncTransportRef.current?.send({
            type: "STATE_UPDATE",
            senderId: WINDOW_TAB_ID,
            timestamp: Date.now(),
            payload: snapshot,
          })
        }
        return
      }
      if (msg.type === "PRESENTER_HELLO") {
        if (!isPresenterWindow) setPresenterConnected(true)
        return
      }
      if (msg.type === "PRESENTER_BYE") {
        if (!isPresenterWindow) setPresenterConnected(false)
        return
      }
      if (msg.type === "SCROLL_SYNC") {
        if (
          msg.scriptId === latestStateRef.current.scriptId &&
          msg.blockIndex === latestStateRef.current.blockIndex
        ) {
          isScrollLeaderRef.current = false
          const drift = Math.abs((anchorFrac.current ?? 0) - msg.anchorFrac)
          if (msg.running && runningRef.current) {
            // Evita jitter durante reprodução contínua nas duas telas: só corrige se houver desvio real
            if (drift > 0.015) {
              anchorFrac.current = msg.anchorFrac
              restoreAnchor()
            }
            return
          }
          runningRef.current = msg.running
          setRunning(msg.running)
          anchorFrac.current = msg.anchorFrac
          restoreAnchor()
        }
        return
      }
      if (msg.type === "STATE_UPDATE") {
        const p = msg.payload
        if (!isPresenterWindow) setPresenterConnected(true)
        if (p.scripts) setScripts(p.scripts.map(normalizeScript))
        const blockChanged =
          (p.scriptId !== undefined &&
            p.scriptId !== latestStateRef.current.scriptId) ||
          (p.blockIndex !== undefined &&
            p.blockIndex !== latestStateRef.current.blockIndex)
        if (blockChanged && p.anchorFrac !== undefined) {
          skipNextBlockReset.current = true
        }
        if (p.scriptId !== undefined) setScriptId(p.scriptId)
        if (p.blockIndex !== undefined) setBlockIndex(p.blockIndex)
        if (p.running !== undefined) {
          if (p.running) isScrollLeaderRef.current = false
          runningRef.current = p.running
          setRunning(p.running)
        }
        if (p.voiceFollowing !== undefined) {
          if (p.voiceFollowing) isScrollLeaderRef.current = false
          voiceFollowingRef.current = p.voiceFollowing
          setVoiceFollowing(p.voiceFollowing)
        }
        if (p.voiceTrackingMode !== undefined) {
          voiceTrackingModeRef.current = p.voiceTrackingMode
          setVoiceTrackingMode(p.voiceTrackingMode)
        }
        if (p.voiceContextNote !== undefined) {
          setVoiceContextNote(p.voiceContextNote)
        }
        if (p.speed !== undefined) setSpeed(p.speed)
        if (p.elapsed !== undefined) setElapsed(p.elapsed)
        if (p.fontSize !== undefined) setFontSize(p.fontSize)
        if (p.lineSpacing !== undefined) setLineSpacing(p.lineSpacing)
        if (p.contrast !== undefined) setContrast(p.contrast)
        if (p.guideOn !== undefined) setGuideOn(p.guideOn)
        if (p.guidePos !== undefined) setGuidePos(p.guidePos)
        if (p.guideOpacity !== undefined) setGuideOpacity(p.guideOpacity)
        if (p.alertMode !== undefined) setAlertMode(p.alertMode)
        if (p.mirrorX !== undefined) setMirrorX(p.mirrorX)
        if (p.mirrorY !== undefined) setMirrorY(p.mirrorY)
        if (p.locked !== undefined) setLocked(p.locked)
        if (p.resetSeq !== undefined && p.resetSeq !== latestStateRef.current.resetSeq) {
          setResetSeq(p.resetSeq)
          setElapsed(0)
          scrollPosition.current = 0
          anchorFrac.current = 0
          suppressLocalScrollUntilRef.current = performance.now() + 80
          isApplyingRemoteScroll.current = true
          if (viewport.current) viewport.current.scrollTop = 0
          window.requestAnimationFrame(() => {
            isApplyingRemoteScroll.current = false
          })
        } else if (p.anchorFrac !== undefined && p.anchorFrac !== null) {
          anchorFrac.current = p.anchorFrac
          window.requestAnimationFrame(() => restoreAnchor())
        }
      }
    }

    const transport = createSyncTransport(handleMessage)
    syncTransportRef.current = transport

    if (isPresenterWindow) {
      transport.send({
        type: "PRESENTER_HELLO",
        senderId: WINDOW_TAB_ID,
        timestamp: Date.now(),
      })
      transport.send({
        type: "REQUEST_STATE",
        senderId: WINDOW_TAB_ID,
        timestamp: Date.now(),
      })
    }

    const handleBeforeUnload = () => {
      if (isPresenterWindow) {
        transport.send({
          type: "PRESENTER_BYE",
          senderId: WINDOW_TAB_ID,
          timestamp: Date.now(),
        })
      }
    }
    window.addEventListener("beforeunload", handleBeforeUnload)

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload)
      if (isPresenterWindow) {
        transport.send({
          type: "PRESENTER_BYE",
          senderId: WINDOW_TAB_ID,
          timestamp: Date.now(),
        })
      }
      transport.close()
      syncTransportRef.current = null
    }
  }, [isPresenterWindow, restoreAnchor, updateAnchor])

  useEffect(() => {
    if (isPresenterWindow || !presenterConnected) return
    const id = window.setInterval(() => {
      if (presenterWindowRef.current && presenterWindowRef.current.closed) {
        presenterWindowRef.current = null
        setPresenterConnected(false)
      }
    }, 1000)
    return () => window.clearInterval(id)
  }, [isPresenterWindow, presenterConnected])

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener("fullscreenchange", onFullscreenChange)
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange)
  }, [])

  useEffect(() => {
    if (isPresenterWindow) return
    setSaveError(!saveScripts(scripts))
  }, [scripts, isPresenterWindow])
  useEffect(() => {
    try {
      localStorage.setItem(
        prefsKey,
        JSON.stringify({
          speed,
          fontSize,
          lineSpacing,
          contrast,
          guideOn,
          guidePos,
          guideOpacity,
          alertMode,
          mirrorX,
          mirrorY,
          locked,
        } satisfies Prefs),
      )
    } catch {
      /* Preferências não salvas: a operação continua normalmente. */
    }
  }, [
    speed,
    fontSize,
    lineSpacing,
    contrast,
    guideOn,
    guidePos,
    guideOpacity,
    alertMode,
    mirrorX,
    mirrorY,
    locked,
  ])
  // RF07: fonte, espaçamento e posição do marcador mudam o layout do texto.
  // A rolagem NÃO é pausada: a posição é recalculada pela âncora lógica.
  useLayoutEffect(() => {
    restoreAnchor()
    updateAnchor()
  }, [
    fontSize,
    lineSpacing,
    guidePos,
    isPresenterView,
    restoreAnchor,
    updateAnchor,
  ])
  // RF03: estima quanto falta para o fim do bloco (rolagem + velocidade).
  useEffect(() => {
    const compute = () => {
      const el = viewport.current
      const tail = endSpacer.current
      if (!el || !tail) return
      const textEnd = el.scrollHeight - tail.offsetHeight
      const guideY = (el.clientHeight * guidePos) / 100
      const distance = textEnd - (el.scrollTop + guideY)
      setRemaining(Math.max(0, Math.round(distance / Math.max(speed, 1))))
    }
    compute()
    const id = window.setInterval(compute, 250)
    return () => window.clearInterval(id)
  }, [
    speed,
    guidePos,
    fontSize,
    lineSpacing,
    scriptId,
    blockIndex,
    isPresenterView,
    page,
  ])
  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(""), 4500)
    return () => window.clearTimeout(timeout)
  }, [toast])
  // Índice lexical de todos os blocos do roteiro para Mudança de Contexto (RF14)
  useEffect(() => {
    scriptBlocksIndexRef.current = buildScriptSpeechIndex(script)
  }, [script])

  // Atualiza índice de palavras do bloco ativo para acompanhamento STT (RF11–RF14)
  useEffect(() => {
    if (isPresenterWindow || page !== "console") {
      wordTokensRef.current = []
      return
    }
    const rt = readingText.current
    const tokens = rt ? extractParagraphWordTokens(rt) : []
    wordTokensRef.current = tokens

    const pending = pendingContextJumpRef.current
    if (pending && pending.blockIndex === blockIndex && rt) {
      const idx =
        tokens.length > 0
          ? Math.min(tokens.length - 1, Math.max(0, pending.wordOffset))
          : 0
      wordCursorRef.current = idx
      pendingContextJumpRef.current = null
      window.requestAnimationFrame(() => {
        const currentRt = readingText.current
        if (!currentRt) return
        const currentTokens = wordTokensRef.current
        const wordY =
          idx <= 5 || !currentTokens[idx]
            ? 0
            : getWordRelativeCenterY(currentRt, currentTokens[idx])
        const exactFrac =
          wordY !== null && currentRt.offsetHeight
            ? Math.min(1, Math.max(0, wordY / currentRt.offsetHeight))
            : pending.targetFrac
        anchorFrac.current = exactFrac
        voiceTargetFracRef.current = exactFrac
        restoreAnchor()
        broadcastScroll(true)
      })
      return
    }

    wordCursorRef.current = rt
      ? estimateCursorFromAnchorFrac(rt, tokens, anchorFrac.current)
      : 0
  }, [
    isPresenterWindow,
    isPresenterView,
    page,
    block?.id,
    block?.richText,
    block?.text,
    blockIndex,
    fontSize,
    lineSpacing,
    restoreAnchor,
    broadcastScroll,
  ])

  useEffect(() => {
    if (!hasMountedBlockEffect.current) {
      hasMountedBlockEffect.current = true
      if (anchorFrac.current !== null) {
        window.requestAnimationFrame(() => restoreAnchor())
      }
      return
    }
    if (skipNextBlockReset.current) {
      skipNextBlockReset.current = false
      return
    }
    if (
      pendingContextJumpRef.current &&
      pendingContextJumpRef.current.blockIndex === blockIndex
    ) {
      setElapsed(0)
      scrollPosition.current = 0
      setSttMatchedLabel("")
      return
    }
    runningRef.current = false
    setRunning(false)
    voiceFollowingRef.current = false
    setVoiceFollowing(false)
    voiceTrackingModeRef.current = "idle"
    setVoiceTrackingMode("idle")
    setVoiceContextNote("")
    if (sttStatusRef.current === "listening") {
      setSttStatus("paused-manual")
    }
    setElapsed(0)
    scrollPosition.current = 0
    anchorFrac.current = null
    wordCursorRef.current = 0
    voiceTargetFracRef.current = null
    setSttMatchedLabel("")
    suppressLocalScrollUntilRef.current = performance.now() + 80
    if (viewport.current) viewport.current.scrollTop = 0
  }, [scriptId, blockIndex, restoreAnchor])

  useEffect(() => {
    if (!running) return
    const interval = window.setInterval(() => setElapsed((v) => v + 1), 1000)
    let last = performance.now()
    const tick = (now: number) => {
      const element = viewport.current
      if (element) {
        scrollPosition.current += (speed * Math.min(now - last, 80)) / 1000
        suppressLocalScrollUntilRef.current = now + 50
        isApplyingRemoteScroll.current = true
        element.scrollTop = scrollPosition.current
        updateAnchor()
        window.requestAnimationFrame(() => {
          isApplyingRemoteScroll.current = false
        })
        if (
          isScrollLeaderRef.current &&
          now - lastScrollSyncAt.current >= 120
        ) {
          broadcastScroll(true)
        }
        if (
          element.scrollTop >=
          element.scrollHeight - element.clientHeight - 1
        ) {
          runningRef.current = false
          setRunning(false)
          broadcastState({ running: false, anchorFrac: anchorFrac.current })
          notify("Fim do bloco. Selecione o próximo para continuar.")
          return
        }
      }
      last = now
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
    return () => {
      clearInterval(interval)
      cancelAnimationFrame(frame.current)
    }
  }, [
    running,
    speed,
    isPresenterView,
    notify,
    updateAnchor,
    broadcastState,
    broadcastScroll,
  ])

  // RF11: avanço suave da rolagem guiada por voz até a linha de guia (Eye-Line)
  useEffect(() => {
    if (!voiceFollowing || isPresenterWindow) return
    const elapsedId = window.setInterval(() => {
      if (!runningRef.current) setElapsed((v) => v + 1)
    }, 1000)
    let animId = 0
    let last = performance.now()
    let lastTickedAt = last

    const advanceVoiceFrame = (now: number) => {
      const dt = Math.min(0.12, Math.max(0.01, (now - last) / 1000))
      last = now
      lastTickedAt = now
      const el = viewport.current
      const rt = readingText.current
      const targetFrac = voiceTargetFracRef.current
      if (el && rt && rt.offsetHeight && targetFrac !== null) {
        const contentTop =
          rt.getBoundingClientRect().top -
          el.getBoundingClientRect().top +
          el.scrollTop
        const guideY = (el.clientHeight * guidePos) / 100
        const currentFrac =
          anchorFrac.current ??
          Math.max(0, (el.scrollTop + guideY - contentTop) / rt.offsetHeight)
        const diff = targetFrac - currentFrac
        if (Math.abs(diff) > 0.0008) {
          const nextFrac =
            Math.abs(diff) < 0.002
              ? targetFrac
              : currentFrac + diff * Math.min(1, dt * 8.5)
          anchorFrac.current = nextFrac
          const nextTop = Math.max(
            0,
            Math.min(
              el.scrollHeight - el.clientHeight,
              contentTop + nextFrac * rt.offsetHeight - guideY,
            ),
          )
          suppressLocalScrollUntilRef.current = now + 60
          isApplyingRemoteScroll.current = true
          el.scrollTop = nextTop
          scrollPosition.current = el.scrollTop
          window.requestAnimationFrame(() => {
            isApplyingRemoteScroll.current = false
          })
          if (now - lastScrollSyncAt.current >= 65) {
            broadcastScroll(true)
          }
        }
      }
    }

    const stepVoiceScroll = (now: number) => {
      advanceVoiceFrame(now)
      animId = window.requestAnimationFrame(stepVoiceScroll)
    }
    animId = window.requestAnimationFrame(stepVoiceScroll)

    // Fallback caso a aba do operador fique oculta atrás da janela ?view=presenter
    const bgIntervalId = window.setInterval(() => {
      const now = performance.now()
      if (now - lastTickedAt > 110) {
        advanceVoiceFrame(now)
      }
    }, 120)

    return () => {
      window.clearInterval(elapsedId)
      window.clearInterval(bgIntervalId)
      window.cancelAnimationFrame(animId)
    }
  }, [voiceFollowing, isPresenterWindow, guidePos, broadcastScroll])

  const stopMicMonitoring = useCallback((resetStatus = true) => {
    if (audioMeterIntervalRef.current !== null) {
      window.clearInterval(audioMeterIntervalRef.current)
      audioMeterIntervalRef.current = null
    }
    if (deviceChangeCleanupRef.current) {
      deviceChangeCleanupRef.current()
      deviceChangeCleanupRef.current = null
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((t) => {
        t.onended = null
        t.onmute = null
        t.onunmute = null
        t.stop()
      })
      audioStreamRef.current = null
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined)
      audioCtxRef.current = null
    }
    audioAnalyserRef.current = null
    setMicMonitoring(false)
    setMicLevel(0)
    if (resetStatus) {
      micStatusRef.current = "idle"
      setMicStatus("idle")
      setMicAlertMessage("")
      setMicDeviceLabel("Não conectado")
    }
  }, [])

  const teardownRecognition = useCallback(() => {
    sttShouldRunRef.current = false
    if (sttRestartTimerRef.current !== null) {
      window.clearTimeout(sttRestartTimerRef.current)
      sttRestartTimerRef.current = null
    }
    if (contextBadgeTimerRef.current !== null) {
      window.clearTimeout(contextBadgeTimerRef.current)
      contextBadgeTimerRef.current = null
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current
      recognitionRef.current = null
      rec.onstart = null
      rec.onend = null
      rec.onerror = null
      rec.onresult = null
      try {
        rec.stop()
      } catch {
        try {
          rec.abort()
        } catch {
          /* Ignora erro ao encerrar SpeechRecognition */
        }
      }
    }
  }, [])

  const stopSpeechRecognition = useCallback(
    (nextStatus: SttStatus = "idle") => {
      teardownRecognition()
      offScriptStreakRef.current = 0
      firstDeviationAtRef.current = null
      resumeStreakRef.current = 0
      contextCandidateRef.current = null
      pendingContextJumpRef.current = null
      lastTranscriptChunkRef.current = ""
      voiceFollowingRef.current = false
      setVoiceFollowing(false)
      voiceTrackingModeRef.current = "idle"
      setVoiceTrackingMode("idle")
      setVoiceContextNote("")
      voiceTargetFracRef.current = null
      sttStatusRef.current = nextStatus
      setSttStatus(nextStatus)
      broadcastState({
        voiceFollowing: false,
        voiceTrackingMode: "idle",
        voiceContextNote: "",
      })
    },
    [broadcastState, teardownRecognition],
  )

  // RF10 + prioridade humana: pausa rolagem automática e/ou voz quando operador intervém
  const interruptAutoByManual = useCallback(
    (pauseVoice = true) => {
      let changed = false
      if (runningRef.current) {
        runningRef.current = false
        setRunning(false)
        changed = true
      }
      if (
        pauseVoice &&
        (voiceFollowingRef.current || voiceTrackingModeRef.current !== "idle")
      ) {
        teardownRecognition()
        voiceFollowingRef.current = false
        setVoiceFollowing(false)
        voiceTrackingModeRef.current = "idle"
        setVoiceTrackingMode("idle")
        setVoiceContextNote("")
        voiceTargetFracRef.current = null
        if (sttStatusRef.current === "listening") {
          sttStatusRef.current = "paused-manual"
          setSttStatus("paused-manual")
        }
        changed = true
      }
      if (changed) {
        broadcastState({
          running: runningRef.current,
          voiceFollowing: voiceFollowingRef.current,
          voiceTrackingMode: voiceTrackingModeRef.current,
          voiceContextNote: "",
          anchorFrac: anchorFrac.current,
        })
      }
    },
    [broadcastState, teardownRecognition],
  )

  const startMicMonitoring = useCallback(async (): Promise<boolean> => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      micStatusRef.current = "unsupported"
      setMicStatus("unsupported")
      setMicMonitoring(false)
      setMicAlertMessage(
        "Captura de áudio (getUserMedia) não suportada neste navegador.",
      )
      return false
    }

    stopMicMonitoring(false)
    micStatusRef.current = "requesting"
    setMicStatus("requesting")
    setMicAlertMessage("")

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      const track = stream.getAudioTracks()[0]
      if (!track || track.readyState === "ended") {
        stream.getTracks().forEach((t) => t.stop())
        micStatusRef.current = "disconnected"
        setMicStatus("disconnected")
        setMicAlertMessage("Nenhuma faixa de áudio ativa encontrada no microfone.")
        return false
      }

      audioStreamRef.current = stream
      setMicDeviceLabel(track.label || "Microfone padrão")

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      if (!AudioCtx) {
        stream.getTracks().forEach((t) => t.stop())
        audioStreamRef.current = null
        micStatusRef.current = "unsupported"
        setMicStatus("unsupported")
        setMicAlertMessage("AudioContext indisponível neste navegador.")
        return false
      }

      const ctx = new AudioCtx()
      if (ctx.state === "suspended") {
        await ctx.resume().catch(() => undefined)
      }
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      analyser.smoothingTimeConstant = 0.65
      source.connect(analyser)

      audioCtxRef.current = ctx
      audioAnalyserRef.current = analyser

      const now = Date.now()
      lastAudioSignalAtRef.current = now
      flatlineStartAtRef.current = now
      setMicMonitoring(true)
      if (track.muted || !track.enabled) {
        micStatusRef.current = "muted"
        setMicStatus("muted")
        setMicAlertMessage(
          "Microfone silenciado (mute). Ative a entrada para enviar áudio.",
        )
      } else {
        micStatusRef.current = "active"
        setMicStatus("active")
        setMicAlertMessage("")
      }

      track.onended = () => {
        micStatusRef.current = "disconnected"
        setMicStatus("disconnected")
        setMicLevel(0)
        setMicAlertMessage(
          "Microfone desconectado durante a sessão! Verifique o cabo ou dispositivo de áudio.",
        )
        if (voiceFollowingRef.current) {
          stopSpeechRecognition("error")
        }
      }
      track.onmute = () => {
        micStatusRef.current = "muted"
        setMicStatus("muted")
        setMicAlertMessage(
          "Microfone silenciado (mute) no dispositivo ou sistema operacional.",
        )
      }
      track.onunmute = () => {
        lastAudioSignalAtRef.current = Date.now()
        flatlineStartAtRef.current = Date.now()
        micStatusRef.current = "active"
        setMicStatus("active")
        setMicAlertMessage("")
      }

      const handleDeviceChange = async () => {
        if (track.readyState === "ended") {
          micStatusRef.current = "disconnected"
          setMicStatus("disconnected")
          setMicAlertMessage("Microfone removido durante a sessão ativa.")
          return
        }
        try {
          const devices = await navigator.mediaDevices.enumerateDevices()
          const hasInput = devices.some((d) => d.kind === "audioinput")
          if (!hasInput) {
            micStatusRef.current = "disconnected"
            setMicStatus("disconnected")
            setMicAlertMessage("Nenhum microfone conectado no momento.")
          }
        } catch {
          /* Ignora falha ao enumerar dispositivos */
        }
      }
      navigator.mediaDevices.addEventListener("devicechange", handleDeviceChange)
      deviceChangeCleanupRef.current = () => {
        navigator.mediaDevices.removeEventListener(
          "devicechange",
          handleDeviceChange,
        )
      }

      const sampleBuffer = new Float32Array(analyser.fftSize)
      audioMeterIntervalRef.current = window.setInterval(() => {
        const currentAnalyser = audioAnalyserRef.current
        if (!currentAnalyser) return

        if (track.readyState === "ended") {
          if (micStatusRef.current !== "disconnected") {
            micStatusRef.current = "disconnected"
            setMicStatus("disconnected")
            setMicLevel(0)
            setMicAlertMessage("Microfone desconectado durante a sessão.")
          }
          return
        }

        if (track.muted || !track.enabled) {
          setMicLevel(0)
          if (micStatusRef.current !== "muted") {
            micStatusRef.current = "muted"
            setMicStatus("muted")
            setMicAlertMessage(
              "Microfone silenciado (mute) no sistema ou hardware.",
            )
          }
          return
        }

        currentAnalyser.getFloatTimeDomainData(sampleBuffer)
        const { level, rms, peak } = computeMicRmsPercent(sampleBuffer)
        setMicLevel(level)
        const ts = Date.now()

        if (peak > 0.002) {
          flatlineStartAtRef.current = ts
        }
        if (rms > 0.004 || peak > 0.012) {
          lastAudioSignalAtRef.current = ts
          if (
            micStatusRef.current === "no-signal" ||
            micStatusRef.current === "muted"
          ) {
            micStatusRef.current = "active"
            setMicStatus("active")
            setMicAlertMessage("")
          }
          return
        }

        // Sem sinal digital algum (mudo em hardware/driver) após 2s
        if (ts - flatlineStartAtRef.current > 2000) {
          if (micStatusRef.current !== "no-signal") {
            micStatusRef.current = "no-signal"
            setMicStatus("no-signal")
            setMicAlertMessage(
              "Microfone não está enviando sinal de áudio (silenciado ou sem entrada).",
            )
          }
          return
        }

        // Sessão ativa sem captação de voz/ruído ambiente por > 6s
        const activeSession =
          runningRef.current ||
          voiceFollowingRef.current ||
          lockedRef.current
        if (activeSession && ts - lastAudioSignalAtRef.current > 6000) {
          if (micStatusRef.current !== "no-signal") {
            micStatusRef.current = "no-signal"
            setMicStatus("no-signal")
            setMicAlertMessage(
              "Sem atividade de áudio detectada há mais de 6s durante a sessão ativa.",
            )
          }
        }
      }, 80)

      return true
    } catch (err) {
      const name = err instanceof Error ? err.name : ""
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        micStatusRef.current = "denied"
        setMicStatus("denied")
        setMicAlertMessage(
          "Permissão de microfone negada. Autorize o microfone no navegador.",
        )
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        micStatusRef.current = "disconnected"
        setMicStatus("disconnected")
        setMicAlertMessage("Nenhum microfone conectado neste dispositivo.")
      } else {
        micStatusRef.current = "error"
        setMicStatus("error")
        setMicAlertMessage(
          "Erro ao iniciar captura de áudio. Verifique se o microfone está em uso por outro app.",
        )
      }
      setMicMonitoring(false)
      return false
    }
  }, [stopMicMonitoring, stopSpeechRecognition])

  const startVoiceTracking = useCallback(async () => {
    const micOk =
      micMonitoring &&
      audioStreamRef.current &&
      micStatusRef.current !== "disconnected" &&
      micStatusRef.current !== "denied"
        ? true
        : await startMicMonitoring()

    if (!micOk) return

    const SpeechCtor = getSpeechRecognitionCtor()
    if (!SpeechCtor) {
      sttStatusRef.current = "unsupported"
      setSttStatus("unsupported")
      voiceFollowingRef.current = false
      setVoiceFollowing(false)
      setSttNote(
        "Web Speech API (pt-BR) não suportada neste navegador. O monitoramento de microfone (RF16) e a rolagem manual (RF10) continuam ativos.",
      )
      notify("STT indisponível neste navegador; monitor de microfone ativo.")
      return
    }

    // Pausa rolagem automática fixa para evitar conflito com avanço por voz
    if (runningRef.current) {
      runningRef.current = false
      setRunning(false)
    }

    const rt = readingText.current
    if (rt) {
      wordTokensRef.current = extractParagraphWordTokens(rt)
      updateAnchor()
      wordCursorRef.current = estimateCursorFromAnchorFrac(
        rt,
        wordTokensRef.current,
        anchorFrac.current,
      )
      voiceTargetFracRef.current = anchorFrac.current
    }
    offScriptStreakRef.current = 0
    firstDeviationAtRef.current = null
    resumeStreakRef.current = 0
    contextCandidateRef.current = null
    pendingContextJumpRef.current = null
    lastTranscriptChunkRef.current = ""

    const launchRecognition = () => {
      if (!sttShouldRunRef.current) return
      if (recognitionRef.current) {
        const prev = recognitionRef.current
        recognitionRef.current = null
        prev.onstart = null
        prev.onend = null
        prev.onerror = null
        prev.onresult = null
        try {
          prev.stop()
        } catch {
          try {
            prev.abort()
          } catch {
            /* Ignora */
          }
        }
      }
      const rec = new SpeechCtor()
      rec.lang = "pt-BR"
      rec.continuous = true
      rec.interimResults = true
      rec.maxAlternatives = 1
      recognitionRef.current = rec

      rec.onstart = () => {
        lastSpeechEventAtRef.current = performance.now()
        sttConsecutiveErrorsRef.current = 0
        setSttNote("")
        sttStatusRef.current = "listening"
        setSttStatus("listening")
      }

      rec.onresult = (event: SpeechRecognitionResultEventLike) => {
        const now = performance.now()
        if (lastSpeechEventAtRef.current > 0) {
          const delta = Math.round(now - lastSpeechEventAtRef.current)
          if (delta > 0 && delta < 5000) setSttLatencyMs(delta)
        }
        lastSpeechEventAtRef.current = now

        let currentSlice = ""
        let rawConfidence = 0.86
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i]
          const alt = res?.[0]
          if (alt?.transcript) {
            currentSlice += `${alt.transcript} `
            if (typeof alt.confidence === "number" && alt.confidence > 0) {
              rawConfidence = alt.confidence
            }
          }
        }
        let combined = currentSlice.trim()
        if (
          event.resultIndex > 0 &&
          combined.split(/\s+/).filter(Boolean).length < 2
        ) {
          const prevAlt = event.results[event.resultIndex - 1]?.[0]?.transcript
          if (prevAlt) {
            combined = `${prevAlt} ${combined}`.trim()
          }
        }
        const cleanedTranscript = combined.trim()
        if (!cleanedTranscript) return
        if (cleanedTranscript === lastTranscriptChunkRef.current) return
        lastTranscriptChunkRef.current = cleanedTranscript
        setSttTranscript(cleanedTranscript.slice(-90))

        // Respeita prioridade manual (se pausado manualmente ou encerrado, não avalia)
        if (
          !sttShouldRunRef.current ||
          voiceTrackingModeRef.current === "idle" ||
          sttStatusRef.current === "paused-manual"
        ) {
          return
        }

        const container = readingText.current
        if (!container || !container.offsetHeight) return
        const needsReextract =
          wordTokensRef.current.length === 0 ||
          !wordTokensRef.current[0]?.node.isConnected
        const tokens = needsReextract
          ? extractParagraphWordTokens(container)
          : wordTokensRef.current
        wordTokensRef.current = tokens
        if (tokens.length === 0) return

        const currentMode = voiceTrackingModeRef.current
        const isImprov = currentMode === "improv"
        // RF13: em improviso, amplia janela à frente para captar retomada automática
        const evalRes = evaluateLocalWindow(
          tokens,
          wordCursorRef.current,
          cleanedTranscript,
          rawConfidence,
          isImprov ? 6 : 5,
          isImprov ? 65 : 45,
        )

        const curState = latestStateRef.current
        const activeScript =
          curState.scripts.find((s) => s.id === curState.scriptId) ||
          curState.scripts[0] ||
          null
        const activeBlk = activeScript?.blocks[curState.blockIndex]
        const blkPrefix = activeBlk
          ? `${activeBlk.code}${activeBlk.marker ? ` · ${activeBlk.marker}` : ""}`
          : "BLOCO"

        // 1) Aderência válida ao trecho local do bloco atual (RF11 / RF13)
        if (
          evalRes.match &&
          (evalRes.match.matchedWords >= 2 || evalRes.adherenceRatio >= 0.35)
        ) {
          offScriptStreakRef.current = 0
          firstDeviationAtRef.current = null
          contextCandidateRef.current = null

          if (isImprov) {
            const strongResume =
              evalRes.match.matchedWords >= 2 || evalRes.adherenceRatio >= 0.55
            resumeStreakRef.current = strongResume
              ? 2
              : resumeStreakRef.current + 1

            if (resumeStreakRef.current < 2) {
              return
            }
            resumeStreakRef.current = 0
            voiceTrackingModeRef.current = "synced"
            setVoiceTrackingMode("synced")
            voiceFollowingRef.current = true
            setVoiceFollowing(true)
            setVoiceContextNote("")
            wordCursorRef.current = Math.max(
              wordCursorRef.current,
              evalRes.match.index,
            )
            setSttConfidence(Math.round(evalRes.match.confidence * 100))
            setSttMatchedLabel(
              `[${blkPrefix}] palavra ${wordCursorRef.current + 1}/${tokens.length}`,
            )
            const wordY = getWordRelativeCenterY(
              container,
              tokens[wordCursorRef.current],
            )
            if (wordY !== null) {
              voiceTargetFracRef.current = Math.min(
                1,
                Math.max(0, wordY / container.offsetHeight),
              )
            }
            broadcastState({
              running: false,
              voiceFollowing: true,
              voiceTrackingMode: "synced",
              voiceContextNote: "",
              anchorFrac: anchorFrac.current,
            })
            notify("Retomada automática no roteiro.")
            return
          }

          resumeStreakRef.current = 0
          // Permite leve ajuste regressivo para frase repetida; avança normalmente na leitura
          wordCursorRef.current =
            evalRes.match.matchedWords >= 2
              ? evalRes.match.index
              : Math.max(wordCursorRef.current, evalRes.match.index)
          setSttConfidence(Math.round(evalRes.match.confidence * 100))
          setSttMatchedLabel(
            `[${blkPrefix}] palavra ${wordCursorRef.current + 1}/${tokens.length}`,
          )
          const wordY = getWordRelativeCenterY(
            container,
            tokens[wordCursorRef.current],
          )
          if (wordY !== null) {
            voiceTargetFracRef.current = Math.min(
              1,
              Math.max(0, wordY / container.offsetHeight),
            )
          }
          return
        }

        // 2) Baixa aderência local: verifica Mudança de Contexto para outro bloco (RF14)
        if (evalRes.spokenCount >= 3 && evalRes.adherenceRatio < 0.35) {
          const ctxCand = findContextShiftMatch(
            scriptBlocksIndexRef.current,
            curState.blockIndex,
            cleanedTranscript,
          )
          if (ctxCand) {
            const prevCand = contextCandidateRef.current
            const nextCount =
              prevCand && prevCand.blockIndex === ctxCand.blockIndex
                ? prevCand.count + 1
                : 1
            contextCandidateRef.current = {
              blockIndex: ctxCand.blockIndex,
              count: nextCount,
            }

            const confirmedJump =
              (ctxCand.contiguousRun >= 3 && evalRes.adherenceRatio < 0.25) ||
              nextCount >= 2

            if (confirmedJump) {
              offScriptStreakRef.current = 0
              firstDeviationAtRef.current = null
              resumeStreakRef.current = 0
              contextCandidateRef.current = null

              const targetIdxObj = scriptBlocksIndexRef.current.find(
                (b) => b.blockIndex === ctxCand.blockIndex,
              )
              const estFrac =
                ctxCand.wordOffset <= 6 || !targetIdxObj?.words.length
                  ? 0
                  : Math.min(
                      0.85,
                      Math.max(0, ctxCand.wordOffset / targetIdxObj.words.length),
                    )
              const jumpNote = `[${ctxCand.code}${ctxCand.marker ? ` · ${ctxCand.marker}` : ""}] ${ctxCand.title}`

              pendingContextJumpRef.current = {
                blockIndex: ctxCand.blockIndex,
                wordOffset: ctxCand.wordOffset,
                targetFrac: estFrac,
              }
              anchorFrac.current = estFrac
              voiceTargetFracRef.current = estFrac
              voiceTrackingModeRef.current = "context-shift"
              setVoiceTrackingMode("context-shift")
              voiceFollowingRef.current = true
              setVoiceFollowing(true)
              setVoiceContextNote(jumpNote)
              setSttConfidence(
                Math.min(98, Math.round(70 + ctxCand.matchedWords * 6)),
              )
              setSttMatchedLabel(
                `[${ctxCand.code}${ctxCand.marker ? ` · ${ctxCand.marker}` : ""}] salto de contexto`,
              )

              latestStateRef.current = {
                ...latestStateRef.current,
                blockIndex: ctxCand.blockIndex,
                voiceFollowing: true,
                voiceTrackingMode: "context-shift",
                voiceContextNote: jumpNote,
              }
              setBlockIndex(ctxCand.blockIndex)
              broadcastState({
                blockIndex: ctxCand.blockIndex,
                running: false,
                voiceFollowing: true,
                voiceTrackingMode: "context-shift",
                voiceContextNote: jumpNote,
                elapsed: 0,
                anchorFrac: estFrac,
              })
              notify(`Mudança de contexto: ${jumpNote}`)

              if (contextBadgeTimerRef.current !== null) {
                window.clearTimeout(contextBadgeTimerRef.current)
              }
              contextBadgeTimerRef.current = window.setTimeout(() => {
                if (voiceTrackingModeRef.current === "context-shift") {
                  voiceTrackingModeRef.current = "synced"
                  setVoiceTrackingMode("synced")
                  setVoiceContextNote("")
                  broadcastState({
                    voiceTrackingMode: "synced",
                    voiceContextNote: "",
                  })
                }
              }, 2400)
              return
            }
          } else {
            contextCandidateRef.current = null
          }
        }

        // 3) Detecção de Improviso (RF12): desvio consistente sem corresponder a outro bloco
        if (
          currentMode === "synced" &&
          !evalRes.match &&
          evalRes.spokenCount >= 4 &&
          evalRes.adherenceRatio < 0.22
        ) {
          offScriptStreakRef.current += 1
          if (firstDeviationAtRef.current === null) {
            firstDeviationAtRef.current = now
          }
          const devElapsed = now - firstDeviationAtRef.current
          if (
            (evalRes.spokenCount >= 6 && devElapsed >= 1000) ||
            (offScriptStreakRef.current >= 3 && devElapsed >= 1500)
          ) {
            updateAnchor()
            voiceTargetFracRef.current = null
            voiceFollowingRef.current = false
            setVoiceFollowing(false)
            voiceTrackingModeRef.current = "improv"
            setVoiceTrackingMode("improv")
            resumeStreakRef.current = 0
            setVoiceContextNote("Fala fora do roteiro base")
            broadcastState({
              running: false,
              voiceFollowing: false,
              voiceTrackingMode: "improv",
              voiceContextNote: "Fala fora do roteiro base",
              anchorFrac: anchorFrac.current,
            })
            notify("Improviso detectado: rolagem pausada aguardando retomada.")
          }
        }
      }

      rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === "no-speech" || event.error === "aborted") {
          return
        }
        sttConsecutiveErrorsRef.current += 1
        if (
          event.error === "not-allowed" ||
          event.error === "service-not-allowed"
        ) {
          sttShouldRunRef.current = false
          voiceFollowingRef.current = false
          setVoiceFollowing(false)
          voiceTrackingModeRef.current = "idle"
          setVoiceTrackingMode("idle")
          setVoiceContextNote("")
          sttStatusRef.current = "error"
          setSttStatus("error")
          setSttNote(
            "Reconhecimento de fala bloqueado pela permissão do navegador.",
          )
          broadcastState({
            voiceFollowing: false,
            voiceTrackingMode: "idle",
            voiceContextNote: "",
          })
          return
        }
        if (event.error === "network") {
          sttShouldRunRef.current = false
          voiceFollowingRef.current = false
          setVoiceFollowing(false)
          voiceTrackingModeRef.current = "idle"
          setVoiceTrackingMode("idle")
          setVoiceContextNote("")
          sttStatusRef.current = "error"
          setSttStatus("error")
          setSttNote(
            "Serviço STT (pt-BR) indisponível sem conexão/suporte online neste browser. Monitoramento de microfone (RF16) e rolagem manual seguem ativos.",
          )
          broadcastState({
            voiceFollowing: false,
            voiceTrackingMode: "idle",
            voiceContextNote: "",
          })
          return
        }
        if (sttConsecutiveErrorsRef.current >= 3) {
          sttShouldRunRef.current = false
          voiceFollowingRef.current = false
          setVoiceFollowing(false)
          voiceTrackingModeRef.current = "idle"
          setVoiceTrackingMode("idle")
          setVoiceContextNote("")
          sttStatusRef.current = "error"
          setSttStatus("error")
          setSttNote(`STT interrompido (${event.error}). Use a rolagem manual.`)
          broadcastState({
            voiceFollowing: false,
            voiceTrackingMode: "idle",
            voiceContextNote: "",
          })
        }
      }

      rec.onend = () => {
        if (
          !sttShouldRunRef.current ||
          voiceTrackingModeRef.current === "idle" ||
          sttStatusRef.current !== "listening"
        ) {
          return
        }
        sttRestartTimerRef.current = window.setTimeout(() => {
          launchRecognition()
        }, 250)
      }

      try {
        rec.start()
      } catch {
        sttShouldRunRef.current = false
        voiceFollowingRef.current = false
        setVoiceFollowing(false)
        voiceTrackingModeRef.current = "idle"
        setVoiceTrackingMode("idle")
        setVoiceContextNote("")
        sttStatusRef.current = "error"
        setSttStatus("error")
        setSttNote("Não foi possível iniciar a sessão contínua de voz (pt-BR).")
        broadcastState({
          voiceFollowing: false,
          voiceTrackingMode: "idle",
          voiceContextNote: "",
        })
      }
    }

    sttShouldRunRef.current = true
    isScrollLeaderRef.current = true
    voiceFollowingRef.current = true
    setVoiceFollowing(true)
    voiceTrackingModeRef.current = "synced"
    setVoiceTrackingMode("synced")
    setVoiceContextNote("")
    sttStatusRef.current = "listening"
    setSttStatus("listening")
    setSttNote("")
    broadcastState({
      running: false,
      voiceFollowing: true,
      voiceTrackingMode: "synced",
      voiceContextNote: "",
      anchorFrac: anchorFrac.current,
    })
    launchRecognition()
    notify(
      lockedRef.current
        ? "Rolagem por voz (pt-BR) ativa com edição travada."
        : "Rolagem por voz (pt-BR) ativada.",
    )
  }, [broadcastState, micMonitoring, notify, startMicMonitoring, updateAnchor])

  useEffect(() => {
    return () => {
      stopSpeechRecognition("idle")
      stopMicMonitoring(false)
      if (wheelSyncTimerRef.current !== null) {
        window.clearTimeout(wheelSyncTimerRef.current)
      }
    }
  }, [stopMicMonitoring, stopSpeechRecognition])

  const updateSpeed = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setSpeed((prev) => {
        const raw = typeof updater === "function" ? updater(prev) : updater
        const next = Math.min(90, Math.max(10, Math.round(raw)))
        broadcastState({ speed: next })
        return next
      })
    },
    [broadcastState],
  )
  const updateFontSize = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setFontSize((prev) => {
        const next = Math.min(
          52,
          Math.max(24, typeof updater === "function" ? updater(prev) : updater),
        )
        broadcastState({ fontSize: next })
        return next
      })
    },
    [broadcastState],
  )
  const updateLineSpacing = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setLineSpacing((prev) => {
        const raw = typeof updater === "function" ? updater(prev) : updater
        const next = Math.min(2.2, Math.max(1.2, Math.round(raw * 100) / 100))
        broadcastState({ lineSpacing: next })
        return next
      })
    },
    [broadcastState],
  )
  const updateContrast = useCallback(
    (updater: Contrast | ((prev: Contrast) => Contrast)) => {
      setContrast((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater
        broadcastState({ contrast: next })
        return next
      })
    },
    [broadcastState],
  )
  const updateGuideOn = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      setGuideOn((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater
        broadcastState({ guideOn: next })
        return next
      })
    },
    [broadcastState],
  )
  const updateGuidePos = useCallback(
    (next: number) => {
      setGuidePos(next)
      broadcastState({ guidePos: next })
    },
    [broadcastState],
  )
  const updateGuideOpacity = useCallback(
    (next: number) => {
      setGuideOpacity(next)
      broadcastState({ guideOpacity: next })
    },
    [broadcastState],
  )
  const updateAlertMode = useCallback(
    (next: AlertMode) => {
      setAlertMode(next)
      broadcastState({ alertMode: next })
    },
    [broadcastState],
  )
  const updateMirrorX = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      setMirrorX((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater
        broadcastState({ mirrorX: next })
        return next
      })
    },
    [broadcastState],
  )
  const updateMirrorY = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      setMirrorY((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater
        broadcastState({ mirrorY: next })
        return next
      })
    },
    [broadcastState],
  )
  const toggleLock = useCallback(() => {
    setLocked((prev) => {
      const next = !prev
      if (next && editor && script && editor.id === script.id) {
        setEditor(null)
      }
      broadcastState({ locked: next })
      notify(
        next
          ? "Edição travada para apresentação."
          : "Edição destravada.",
      )
      return next
    })
  }, [broadcastState, editor, notify, script])
  const toggleRunning = useCallback(() => {
    updateAnchor()
    const next = !runningRef.current
    runningRef.current = next
    isScrollLeaderRef.current = true
    if (
      next &&
      (voiceFollowingRef.current || voiceTrackingModeRef.current !== "idle")
    ) {
      teardownRecognition()
      voiceFollowingRef.current = false
      setVoiceFollowing(false)
      voiceTrackingModeRef.current = "idle"
      setVoiceTrackingMode("idle")
      setVoiceContextNote("")
      voiceTargetFracRef.current = null
      if (sttStatusRef.current === "listening") {
        sttStatusRef.current = "paused-manual"
        setSttStatus("paused-manual")
      }
    }
    setRunning(next)
    broadcastState({
      running: next,
      voiceFollowing: voiceFollowingRef.current,
      voiceTrackingMode: voiceTrackingModeRef.current,
      voiceContextNote: "",
      elapsed: latestStateRef.current.elapsed,
      anchorFrac: anchorFrac.current,
    })
  }, [broadcastState, teardownRecognition, updateAnchor])

  const selectBlock = useCallback(
    (index: number) => {
      const total = script?.blocks.length ?? 0
      if (index >= 0 && index < total) {
        pendingContextJumpRef.current = null
        runningRef.current = false
        setRunning(false)
        teardownRecognition()
        voiceFollowingRef.current = false
        setVoiceFollowing(false)
        voiceTrackingModeRef.current = "idle"
        setVoiceTrackingMode("idle")
        setVoiceContextNote("")
        voiceTargetFracRef.current = null
        wordCursorRef.current = 0
        setSttConfidence(null)
        setSttMatchedLabel("")
        if (sttStatusRef.current === "listening") {
          sttStatusRef.current = "paused-manual"
          setSttStatus("paused-manual")
        }
        setBlockIndex(index)
        broadcastState({
          blockIndex: index,
          running: false,
          voiceFollowing: false,
          voiceTrackingMode: "idle",
          voiceContextNote: "",
          elapsed: 0,
          anchorFrac: 0,
        })
      }
    },
    [script?.blocks.length, broadcastState, teardownRecognition],
  )
  const manualScroll = useCallback(
    (delta: number) => {
      interruptAutoByManual(true)
      const el = viewport.current
      if (el) {
        isScrollLeaderRef.current = true
        suppressLocalScrollUntilRef.current = performance.now() + 70
        isApplyingRemoteScroll.current = true
        el.scrollTop = Math.max(
          0,
          Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + delta),
        )
        scrollPosition.current = el.scrollTop
        updateAnchor()
        window.requestAnimationFrame(() => {
          isApplyingRemoteScroll.current = false
        })
        broadcastState({
          running: false,
          voiceFollowing: false,
          voiceTrackingMode: "idle",
          voiceContextNote: "",
          anchorFrac: anchorFrac.current,
        })
        broadcastScroll(true)
      }
    },
    [broadcastScroll, broadcastState, interruptAutoByManual, updateAnchor],
  )
  const reset = useCallback(() => {
    pendingContextJumpRef.current = null
    runningRef.current = false
    setRunning(false)
    teardownRecognition()
    voiceFollowingRef.current = false
    setVoiceFollowing(false)
    voiceTrackingModeRef.current = "idle"
    setVoiceTrackingMode("idle")
    setVoiceContextNote("")
    voiceTargetFracRef.current = null
    wordCursorRef.current = 0
    setSttConfidence(null)
    setSttMatchedLabel("")
    if (sttStatusRef.current === "listening") {
      sttStatusRef.current = "paused-manual"
      setSttStatus("paused-manual")
    }
    setElapsed(0)
    scrollPosition.current = 0
    anchorFrac.current = null
    if (viewport.current) {
      suppressLocalScrollUntilRef.current = performance.now() + 80
      isApplyingRemoteScroll.current = true
      viewport.current.scrollTop = 0
      window.requestAnimationFrame(() => {
        isApplyingRemoteScroll.current = false
      })
    }
    setResetSeq((prev) => {
      const next = prev + 1
      broadcastState({
        resetSeq: next,
        running: false,
        voiceFollowing: false,
        voiceTrackingMode: "idle",
        voiceContextNote: "",
        elapsed: 0,
        anchorFrac: 0,
      })
      return next
    })
  }, [broadcastState, teardownRecognition])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        editor ||
        viewingId ||
        settings ||
        deleteId ||
        (page !== "console" && !isPresenterView)
      )
        return
      const target =
        event.target instanceof HTMLElement ? event.target : null
      // Digitando em campos: nenhum atalho. Foco em botão: só os atalhos
      // novos (C, G, H, V, [, ], + e −), que não têm função nativa no botão.
      if (target?.closest('input,textarea,select,[contenteditable="true"]'))
        return
      const basic = !target?.closest("button")
      if (basic && event.code === "Space") {
        event.preventDefault()
        toggleRunning()
      }
      if (basic && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault()
        if (event.shiftKey) {
          // Shift + setas ajusta velocidade em tempo real sem pausar
          updateSpeed((v) => v + (event.key === "ArrowUp" ? 4 : -4))
        } else {
          manualScroll(event.key === "ArrowDown" ? 56 : -56)
        }
      }
      if (basic && (event.key === "PageDown" || event.key === "PageUp")) {
        event.preventDefault()
        manualScroll(event.key === "PageDown" ? 180 : -180)
      }
      if (basic && event.key === "Home") {
        event.preventDefault()
        reset()
      }
      if (basic && event.key === "End") {
        event.preventDefault()
        const el = viewport.current
        if (el) {
          manualScroll(el.scrollHeight)
        }
      }
      if (basic && event.key === "ArrowRight") {
        event.preventDefault()
        selectBlock(blockIndex + 1)
      }
      if (basic && event.key === "ArrowLeft") {
        event.preventDefault()
        selectBlock(blockIndex - 1)
      }
      if (basic && event.key === "Escape" && presenter && !isPresenterWindow) {
        setPresenter(false)
        interruptAutoByManual(true)
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      // RF07: zoom e espaçamento em tempo real sem pausar a rolagem
      if (event.key === "+" || event.key === "=")
        updateFontSize((v) => v + 2)
      if (event.key === "-" || event.key === "_")
        updateFontSize((v) => v - 2)
      if (event.key === "]") updateLineSpacing((v) => v + 0.1)
      if (event.key === "[") updateLineSpacing((v) => v - 0.1)
      // RF06: espelhamento H e V
      if (event.key.toLowerCase() === "h") updateMirrorX((v) => !v)
      if (event.key.toLowerCase() === "v") updateMirrorY((v) => !v)
      // RF08: alto contraste
      if (event.key.toLowerCase() === "c")
        updateContrast((v) =>
          v === "normal" ? "branco" : v === "branco" ? "amarelo" : "normal",
        )
      // RF09: marcador visual
      if (event.key.toLowerCase() === "g") updateGuideOn((v) => !v)
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [
    editor,
    viewingId,
    settings,
    deleteId,
    page,
    presenter,
    isPresenterWindow,
    isPresenterView,
    manualScroll,
    reset,
    selectBlock,
    blockIndex,
    toggleRunning,
    interruptAutoByManual,
    updateSpeed,
    updateFontSize,
    updateLineSpacing,
    updateMirrorX,
    updateMirrorY,
    updateContrast,
    updateGuideOn,
  ])
  useEffect(() => {
    if (!editor && !viewingId && !settings && !deleteId) return
    const previous = document.activeElement as HTMLElement | null
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input,textarea,select,[tabindex="0"]',
        ) || [],
      )
    focusable()[0]?.focus()
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEditor(null)
        setViewingId(null)
        setSettings(false)
        setDeleteId(null)
      }
      if (e.key === "Tab") {
        const items = focusable()
        const first = items[0]
        const last = items[items.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last?.focus()
        }
        if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
      }
    }
    document.addEventListener("keydown", handler)
    return () => {
      document.removeEventListener("keydown", handler)
      previous?.focus()
    }
  }, [!!editor, !!viewingId, settings, deleteId])

  const changePage = (next: Page) => {
    pendingContextJumpRef.current = null
    runningRef.current = false
    setRunning(false)
    if (voiceFollowingRef.current || voiceTrackingModeRef.current !== "idle") {
      teardownRecognition()
      voiceFollowingRef.current = false
      setVoiceFollowing(false)
      voiceTrackingModeRef.current = "idle"
      setVoiceTrackingMode("idle")
      setVoiceContextNote("")
      if (sttStatusRef.current === "listening") {
        setSttStatus("paused-manual")
      }
      broadcastState({
        running: false,
        voiceFollowing: false,
        voiceTrackingMode: "idle",
        voiceContextNote: "",
      })
    }
    scrollPosition.current = 0
    anchorFrac.current = null
    setElapsed(0)
    setPage(next)
  }
  const chooseScript = (id: string, initialBlockIndex = 0) => {
    pendingContextJumpRef.current = null
    runningRef.current = false
    setRunning(false)
    teardownRecognition()
    voiceFollowingRef.current = false
    setVoiceFollowing(false)
    voiceTrackingModeRef.current = "idle"
    setVoiceTrackingMode("idle")
    setVoiceContextNote("")
    voiceTargetFracRef.current = null
    wordCursorRef.current = 0
    setSttConfidence(null)
    setSttMatchedLabel("")
    if (sttStatusRef.current === "listening") {
      setSttStatus("paused-manual")
    }
    setScriptId(id)
    setBlockIndex(initialBlockIndex)
    setBlockJumpQuery("")
    broadcastState({
      scriptId: id,
      blockIndex: initialBlockIndex,
      running: false,
      voiceFollowing: false,
      voiceTrackingMode: "idle",
      voiceContextNote: "",
      elapsed: 0,
      anchorFrac: 0,
    })
  }
  const edit = (value: Script) => {
    if (locked && script && value.id === script.id) {
      notify(
        "Edição travada para apresentação. Destrave o Modo Exibição para editar este roteiro.",
      )
      return
    }
    setRunning(false)
    setEditorError("")
    setEditor(normalizeScript(structuredClone(value)))
  }
  const create = () =>
    edit({
      id: crypto.randomUUID(),
      title: "",
      presenter: "",
      updated: "",
      blocks: [
        {
          id: crypto.randomUUID(),
          code: "BL-01",
          marker: "Abertura",
          title: "Abertura",
          type: "CABEÇA",
          tone: "serio",
          text: "",
          richText: "",
        },
      ],
    })
  const exportScript = (targetScript: Script | null = script) => {
    if (!targetScript) return
    const text = `${targetScript.title}\nApresentador: ${targetScript.presenter}\n\n${targetScript.blocks.map((b) => `[${b.code}${b.marker ? ` · ${b.marker}` : ""} · ${b.type} · ${TONES[b.tone].label}] ${b.title}\n\n${b.text}`).join("\n\n---\n\n")}`
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
    )
    const a = document.createElement("a")
    a.href = url
    a.download = `${targetScript.title || "roteiro"}.txt`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    notify("Roteiro exportado em TXT.")
  }
  const fullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await player.current?.requestFullscreen()
    } catch {
      notify("Tela cheia indisponível neste ambiente. Use o modo apresentador.")
    }
  }
  const openPresenterWindow = () => {
    const url = new URL(window.location.href)
    url.searchParams.set("view", "presenter")
    url.hash = ""
    updateAnchor()
    saveSyncSnapshot({
      ...latestStateRef.current,
      anchorFrac: anchorFrac.current,
    })
    const win = window.open(
      url.toString(),
      "tp-autopilot-presenter",
      "popup=yes,width=1280,height=800,resizable=yes",
    )
    if (!win) {
      notify(
        "Pop-up bloqueado pelo navegador. Libere pop-ups ou use o Modo apresentador.",
      )
      return
    }
    presenterWindowRef.current = win
    setPresenterConnected(true)
    win.focus()
    notify("Janela do apresentador aberta e sincronizada.")
  }
  const hasMicAlert = Boolean(micAlertMessage)
  const micStatusLabel: Record<MicStatus, string> = {
    idle: "Não conectado",
    requesting: "Solicitando...",
    active: `Ativo · ${micLevel}%`,
    denied: "Não autorizado",
    disconnected: "Desconectado",
    muted: "Silenciado (mute)",
    "no-signal": "Sem sinal",
    unsupported: "Não suportado",
    error: "Erro de áudio",
  }
  const sttStatusLabel: Record<SttStatus, string> = {
    idle: sttSupported ? "Pronto (pt-BR)" : "Indisponível",
    listening: "Web Speech (pt-BR)",
    "paused-manual": "Pausado (manual)",
    unsupported: "Indisponível (fallback)",
    error: "Indisponível (erro STT)",
  }
  const voiceAiStatusInfo: Record<
    VoiceTrackingMode,
    { label: string; shortTag: string; cls: string; dot: string }
  > = {
    idle: {
      label: "Voz em espera",
      shortTag: micMonitoring ? "MIC ATIVO" : "STT LOCAL",
      cls: "is-idle",
      dot: micMonitoring ? "lime" : "gray",
    },
    synced: {
      label: "Seguindo Roteiro: Sincronizado",
      shortTag: "SINCRONIZADO",
      cls: "is-synced",
      dot: "lime",
    },
    improv: {
      label: "Improviso: Pausado aguardando retomada",
      shortTag: "IMPROVISO",
      cls: "is-improv",
      dot: "amber",
    },
    "context-shift": {
      label: "Mudança: IA saltando o texto de contexto",
      shortTag: "MUDANÇA IA",
      cls: "is-shift",
      dot: "blue",
    },
  }
  const activeVoiceInfo = voiceAiStatusInfo[voiceTrackingMode]
  const hint = block?.toneHint?.trim() || tone.hint
  const nextHint = nextBlock?.toneHint?.trim() || nextTone?.hint || ""
  const eta = remaining === null ? "--:--" : timeLabel(remaining)
  const mirrorTransform =
    [mirrorX ? "scaleX(-1)" : "", mirrorY ? "scaleY(-1)" : ""]
      .filter(Boolean)
      .join(" ") || "none"
  const teleprompter = script && block && (
    <section
      className={`prompter ${isPresenterView ? "presenter-prompter" : ""} contrast-${contrast} ${
        contrast !== "normal" ? "hc" : ""
      }`}
      style={{ "--tone": tone.color } as CSSProperties}
      ref={player}
      aria-label="Teleprompter"
    >
      <div className="prompter-bar">
        <span>
          <span
            className={`dot ${
              running
                ? "lime"
                : voiceTrackingMode !== "idle"
                  ? activeVoiceInfo.dot
                  : "gray"
            }`}
          />
          {running
            ? "ROLAGEM EM CURSO"
            : voiceTrackingMode !== "idle"
              ? activeVoiceInfo.label.toUpperCase()
              : "PRONTO PARA LEITURA"}
        </span>
        <span>
          <ToneChip tone={block.tone} />
          <span className="prompter-code-tag">{block.code}</span>
          {block.marker && (
            <span className="prompter-marker-tag">{block.marker}</span>
          )}
          {block.type} <i /> BLOCO {String(blockIndex + 1).padStart(2, "0")} /{" "}
          {String(script.blocks.length).padStart(2, "0")}
        </span>
        <button
          title={isFullscreen ? "Sair da tela cheia" : "Entrar em tela cheia"}
          aria-pressed={isFullscreen}
          className="bare fullscreen-btn"
          onClick={fullscreen}
        >
          <Icon name="fullscreen" size={16} />
        </button>
      </div>
      <div
        className="reading-window"
        onWheel={() => {
          interruptAutoByManual(true)
        }}
      >
        <div className="tone-stripe" aria-hidden="true" />
        {guideOn && (
          <div
            className="reading-guide-line"
            style={{ top: `${guidePos}%`, opacity: guideOpacity / 100 }}
            aria-hidden="true"
          >
            <span className="g-arrow left" />
            <span className="g-line" />
            <span className="g-arrow right" />
          </div>
        )}
        <div
          className="script-scroll"
          ref={viewport}
          onScroll={(e) => {
            if (
              isApplyingRemoteScroll.current ||
              performance.now() < suppressLocalScrollUntilRef.current
            ) {
              return
            }
            if (!runningRef.current) {
              isScrollLeaderRef.current = true
              scrollPosition.current = e.currentTarget.scrollTop
              updateAnchor()
              broadcastScroll(false)
              if (wheelSyncTimerRef.current !== null) {
                window.clearTimeout(wheelSyncTimerRef.current)
              }
              wheelSyncTimerRef.current = window.setTimeout(() => {
                updateAnchor()
                broadcastScroll(true)
              }, 90)
            } else {
              updateAnchor()
            }
          }}
        >
          <div style={{ height: `${guidePos}%` }} aria-hidden="true" />
          <div
            className={`reading-text ${mirrorX ? "mirror-x" : ""} ${
              mirrorY ? "mirror-y" : ""
            }`}
            ref={readingText}
            style={{
              fontSize,
              lineHeight: lineSpacing,
              paddingBottom: 0,
              transform: mirrorTransform,
            }}
          >
            <span className="script-cue">
              [{block.code}] {block.title.toUpperCase()} · {tone.label}
            </span>
            <span className="script-hint">{hint}</span>
            {getParagraphInnerHtmlList(block.richText, block.text).map(
              (paragraphHtml, index) => (
                <p
                  key={`${block.id}-${index}`}
                  className={index === 1 ? "accent-line" : ""}
                  dangerouslySetInnerHTML={{ __html: paragraphHtml }}
                />
              ),
            )}
            <div className="end-cue">
              FIM DO BLOCO <span>◇</span>
            </div>
            {nextBlock && nextTone && (
              <div className="next-divider" aria-hidden="true">
                <span />
                {nextBlock.title.toUpperCase()} · {nextTone.label}
                <span />
              </div>
            )}
          </div>
          <div
            ref={endSpacer}
            style={{ height: `${100 - guidePos}%` }}
            aria-hidden="true"
          />
        </div>
        <div className="reading-vignette" />
      </div>
      <div
        className={`next-bar stage-${alertStage} ${
          alertMode === "cor" ? "color-only" : ""
        }`}
        style={
          { "--next-tone": nextTone?.color ?? "#6c7f62" } as CSSProperties
        }
      >
        {!nextBlock || !nextTone ? (
          <>
            <span className="next-label">A SEGUIR ›</span>
            <strong className="next-title">FIM DA EDIÇÃO</strong>
            <span className="next-eta">fim em ~{eta}</span>
          </>
        ) : alertStage === "idle" || alertMode === "cor" ? (
          <>
            <span className="next-label">A SEGUIR ›</span>
            <strong className="next-title">{nextBlock.title}</strong>
            <ToneChip tone={nextBlock.tone} />
            <span className="next-eta">em ~{eta}</span>
          </>
        ) : (
          <>
            <span className="next-alert" role="status">
              ⚠ MUDANÇA DE TOM{" "}
              <b>
                {tone.label} → {nextTone.label}
              </b>
            </span>
            <strong className="next-title">{nextBlock.title}</strong>
            {alertStage === "final" ? (
              <span className="next-hint">{nextHint}</span>
            ) : (
              <span className="next-progress" aria-hidden="true">
                <i
                  style={{
                    width: `${Math.round(
                      Math.min(1, Math.max(0, 1 - secondsLeft / WARN_SECONDS)) *
                        100,
                    )}%`,
                  }}
                />
              </span>
            )}
            <span className="next-eta">em ~{eta}</span>
          </>
        )}
      </div>
      <div className="prompter-bottom">
        <span>
          <Icon name={locked || isPresenterView ? "lock" : "unlock"} size={13} />{" "}
          {locked
            ? "EDIÇÃO TRAVADA PARA APRESENTAÇÃO"
            : isPresenterView
              ? "EDIÇÃO BLOQUEADA NA SAÍDA"
              : "MODO EXIBIÇÃO · PRÉVIA"}
        </span>
        <span>
          {presenterConnected && !isPresenterWindow ? (
            <>
              SAÍDA SINCRONIZADA <span className="dot lime" />
            </>
          ) : (
            <>
              MANUAL <span className="dot lime" />
            </>
          )}
        </span>
      </div>
    </section>
  )

  return (
    <div className={`app-shell ${isPresenterView ? "presenter-mode" : ""}`}>
      {isPresenterView ? (
        <>
          <div className="presenter-top">
            <div className="presenter-top-left">
              <span>
                TP AUTOPILOT{" "}
                <span className="dim">
                  /{" "}
                  {isPresenterWindow
                    ? "JANELA DO APRESENTADOR"
                    : "SAÍDA DE APRESENTAÇÃO"}
                </span>
              </span>
              {isPresenterWindow && (
                <span className="presenter-sync-pill">
                  <span className="dot lime" />
                  SINCRONIZADO
                </span>
              )}
              {locked && (
                <span className="presenter-lock-pill">
                  <Icon name="lock" size={11} />
                  ROTEIRO TRAVADO
                </span>
              )}
              {voiceTrackingMode !== "idle" && (
                <span className={`presenter-voice-pill ${activeVoiceInfo.cls}`}>
                  <span className={`dot ${activeVoiceInfo.dot}`} />
                  {activeVoiceInfo.label}
                </span>
              )}
            </div>
            <div className="presenter-top-actions">
              <button
                className="button"
                onClick={fullscreen}
                aria-pressed={isFullscreen}
              >
                <Icon name="fullscreen" size={14} />
                {isFullscreen ? "Sair da tela cheia" : "Tela cheia"}
              </button>
              <button
                className="button"
                onClick={() => {
                  if (isPresenterWindow) {
                    if (window.opener) {
                      window.close()
                    } else {
                      const url = new URL(window.location.href)
                      url.searchParams.delete("view")
                      url.hash = ""
                      window.location.href = url.toString()
                    }
                  } else {
                    setPresenter(false)
                    setRunning(false)
                    broadcastState({ running: false })
                  }
                }}
              >
                <Icon name="arrow" size={15} />{" "}
                {isPresenterWindow ? "Fechar saída" : "Voltar ao operador"}{" "}
                {!isPresenterWindow && <kbd>Esc</kbd>}
              </button>
            </div>
          </div>

          {teleprompter ?? (
            <div className="empty-state panel presenter-empty">
              <Icon name="document" size={32} />
              <h2>Nenhum roteiro ativo</h2>
              <p>Selecione ou crie um roteiro na janela do operador.</p>
            </div>
          )}

          {script && block && (
            <div className="presenter-controls">
              <div className="presenter-control-row">
                <div className="presenter-group">
                  <button
                    title="Voltar ao início do bloco"
                    className="small-control"
                    onClick={reset}
                  >
                    ↺
                  </button>
                  <button
                    className="button primary presenter-play-btn"
                    onClick={toggleRunning}
                  >
                    <Icon name={running ? "pause" : "play"} size={15} />
                    {running ? "Pausar" : "Iniciar"}
                  </button>
                  <button
                    title="Bloco anterior"
                    className="small-control"
                    disabled={blockIndex <= 0}
                    onClick={() => selectBlock(blockIndex - 1)}
                  >
                    ←
                  </button>
                  <button
                    title="Próximo bloco"
                    className="small-control"
                    disabled={blockIndex >= script.blocks.length - 1}
                    onClick={() => selectBlock(blockIndex + 1)}
                  >
                    →
                  </button>
                </div>

                <div className="presenter-group">
                  <span className="presenter-label">Espelho</span>
                  <button
                    title="Espelhar horizontalmente (H)"
                    aria-pressed={mirrorX}
                    className={`small-control ${mirrorX ? "is-active" : ""}`}
                    onClick={() => updateMirrorX((v) => !v)}
                  >
                    <Icon name="mirror" size={14} />H
                  </button>
                  <button
                    title="Espelhar verticalmente (V)"
                    aria-pressed={mirrorY}
                    className={`small-control ${mirrorY ? "is-active" : ""}`}
                    onClick={() => updateMirrorY((v) => !v)}
                  >
                    <span className="vertical-mirror">
                      <Icon name="mirror" size={14} />
                    </span>
                    V
                  </button>
                </div>

                <div className="presenter-group">
                  <span className="presenter-label">Fonte {fontSize}px</span>
                  <button
                    aria-label="Diminuir fonte"
                    className="small-control"
                    disabled={fontSize <= 24}
                    onClick={() => updateFontSize((v) => v - 2)}
                  >
                    A−
                  </button>
                  <button
                    aria-label="Aumentar fonte"
                    className="small-control"
                    disabled={fontSize >= 52}
                    onClick={() => updateFontSize((v) => v + 2)}
                  >
                    A+
                  </button>
                </div>

                <div className="presenter-group">
                  <span className="presenter-label">
                    Espaço {lineSpacing.toFixed(2)}
                  </span>
                  <button
                    aria-label="Diminuir espaçamento entre linhas"
                    className="small-control"
                    disabled={lineSpacing <= 1.2}
                    onClick={() => updateLineSpacing((v) => v - 0.1)}
                  >
                    ↕−
                  </button>
                  <button
                    aria-label="Aumentar espaçamento entre linhas"
                    className="small-control"
                    disabled={lineSpacing >= 2.2}
                    onClick={() => updateLineSpacing((v) => v + 0.1)}
                  >
                    ↕+
                  </button>
                </div>

                <div className="presenter-group">
                  <span className="presenter-label">Contraste</span>
                  <div
                    className="seg presenter-seg"
                    role="group"
                    aria-label="Contraste na saída"
                  >
                    {(
                      [
                        ["normal", "Normal"],
                        ["branco", "Branco"],
                        ["amarelo", "Amarelo"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        aria-pressed={contrast === value}
                        onClick={() => updateContrast(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="presenter-group presenter-guide-group">
                  <span className="presenter-label">Eye-Line</span>
                  <button
                    aria-pressed={guideOn}
                    className={`small-control ${guideOn ? "is-active" : ""}`}
                    onClick={() => updateGuideOn((v) => !v)}
                  >
                    {guideOn ? "Ligado" : "Desligado"}
                  </button>
                  <label className="presenter-slider-label">
                    <span>Pos {guidePos}%</span>
                    <input
                      type="range"
                      min="20"
                      max="65"
                      aria-label="Posição vertical do marcador"
                      value={guidePos}
                      disabled={!guideOn}
                      onChange={(e) => updateGuidePos(Number(e.target.value))}
                    />
                  </label>
                  <label className="presenter-slider-label">
                    <span>Opac {guideOpacity}%</span>
                    <input
                      type="range"
                      min="15"
                      max="100"
                      aria-label="Opacidade do marcador"
                      value={guideOpacity}
                      disabled={!guideOn}
                      onChange={(e) =>
                        updateGuideOpacity(Number(e.target.value))
                      }
                    />
                  </label>
                </div>
              </div>

              <div className="presenter-shortcuts">
                Espaço: pausar · ↑ ↓: rolar · Shift+↑↓: vel · ← →: bloco · + −:
                fonte · [ ]: espaço · H / V: espelhar · C: contraste · G:
                eye-line
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <aside className="sidebar">
            <div className="brand">
              <div className="brand-mark">
                <i />
                <i />
                <i />
                <i />
              </div>
              <div>
                <strong>
                  autopilot<span>™</span>
                </strong>
                <small>TELEPROMPTER INTELLIGENCE</small>
              </div>
            </div>
            <div className="workspace">
              <div className="workspace-avatar">ST</div>
              <div>
                <strong>Estúdio de jornalismo</strong>
                <small>Workspace local</small>
              </div>
              <Icon name="chevron" size={15} />
            </div>
            <div className="nav-label">WORKSPACE</div>
            <nav aria-label="Navegação principal">
              {navigation.map((item) => (
                <button
                  key={item.id}
                  className={page === item.id ? "active" : ""}
                  onClick={() => changePage(item.id)}
                  aria-current={page === item.id ? "page" : undefined}
                >
                  <Icon name={item.icon} size={19} />
                  <span>{item.label}</span>
                  {item.id === "scripts" && <small>{scripts.length}</small>}
                  {page === item.id && <span className="nav-active-dot" />}
                </button>
              ))}
            </nav>
            <div className="sidebar-note">
              <div className="sidebar-note-icon">
                <Icon name="shield" size={19} />
              </div>
              <strong>Controle sempre humano.</strong>
              <p>
                A automação auxilia.
                <br />O operador tem a última palavra.
              </p>
              <span>
                PROJETADO PARA O ESTÚDIO <Icon name="arrow" size={12} />
              </span>
            </div>
            <div className="sidebar-bottom">
              <div className="local-status">
                <span className="dot lime" />
                <span>
                  Armazenamento local
                  <small>
                    {saveError
                      ? "Indisponível · exporte seu roteiro"
                      : "Sem conta ou servidor externo"}
                  </small>
                </span>
              </div>
              <button
                onClick={() => {
                  setRunning(false)
                  setSettings(true)
                }}
              >
                <Icon name="settings" size={18} /> Preferências <span>⌘</span>
              </button>
              <div className="operator">
                <span>OP</span>
                <div>
                  <strong>Operador de TP</strong>
                  <small>Sessão local · demonstração</small>
                </div>
                <Icon name="chevron" size={15} />
              </div>
            </div>
          </aside>
          <main>
            <div className="topbar">
              <div>
                Workspace <span>/</span>{" "}
                <strong>{navigation.find((n) => n.id === page)?.label}</strong>
              </div>
              <div className="topbar-right">
                {presenterConnected && (
                  <span className="badge success">
                    <span className="dot lime" /> SAÍDA SINCRONIZADA
                  </span>
                )}
                {locked && (
                  <span className="badge warning">
                    <Icon name="lock" size={11} /> EDIÇÃO TRAVADA
                  </span>
                )}
                <span className="badge neutral">
                  <span className="dot gray" /> AMBIENTE LOCAL
                </span>
                <span className="divider" />
                <span className="version">v2.0</span>
                <div className="avatar">OP</div>
              </div>
            </div>
            <div className="content">
              <header className="page-header">
                <div>
                  <div className="eyebrow">
                    <span className="mini-line" /> BROADCAST WORKSPACE
                  </div>
                  <h1>
                    {page === "console"
                      ? "Sua voz. No ritmo certo."
                      : page === "scripts"
                        ? "Cada história, no seu lugar."
                        : page === "requirements"
                          ? "Do requisito à operação."
                          : "Preparado para o mundo real."}
                  </h1>
                  <p>
                    {page === "console"
                      ? "Prepare o roteiro, ajuste a leitura e mantenha o controle da operação."
                      : page === "scripts"
                        ? "Organize as edições e construa roteiros em blocos, com salvamento local."
                        : page === "requirements"
                          ? "Escopo transparente: o que funciona agora e o que ainda precisa ser construído."
                          : "Uma arquitetura local, com segurança por projeto e contingência verificável."}
                  </p>
                </div>
                <div className="header-actions">
                  {page === "console" ? (
                    script ? (
                      <>
                        <button
                          className="button"
                          onClick={() => setViewingId(script.id)}
                        >
                          <Icon name="eye" size={16} />
                          Visualizar
                        </button>
                        <button
                          className={`button ${locked ? "lock-active" : ""}`}
                          aria-pressed={locked}
                          title={
                            locked
                              ? "Destravar edição do roteiro ativo"
                              : "Travar edição do roteiro ativo durante a apresentação"
                          }
                          onClick={toggleLock}
                        >
                          <Icon name={locked ? "lock" : "unlock"} size={15} />
                          {locked ? "Edição travada" : "Travar edição"}
                        </button>
                        <button
                          className="button"
                          disabled={locked}
                          title={
                            locked
                              ? "Destrave o roteiro ativo para editar"
                              : undefined
                          }
                          onClick={() => edit(script)}
                        >
                          <Icon name="document" size={16} />
                          Editar roteiro
                        </button>
                        <button
                          className="button"
                          onClick={openPresenterWindow}
                          title="Abrir janela sincronizada dedicada ao apresentador"
                        >
                          <Icon name="external" size={15} />
                          Janela apresentador
                        </button>
                        <button
                          className="button dark"
                          onClick={() => {
                            setRunning(false)
                            setPresenter(true)
                          }}
                        >
                          <Icon name="monitor" size={16} />
                          Modo apresentador <Icon name="arrow" size={14} />
                        </button>
                      </>
                    ) : (
                      <button className="button dark" onClick={create}>
                        <Icon name="plus" size={17} />
                        Novo roteiro
                      </button>
                    )
                  ) : page === "scripts" ? (
                    <button className="button dark" onClick={create}>
                      <Icon name="plus" size={17} />
                      Novo roteiro
                    </button>
                  ) : (
                    <button
                      className="button"
                      onClick={() => {
                        const text =
                          page === "requirements"
                            ? requirements
                                .map((r) => r.join(" | "))
                                .join("\n\n")
                            : architectureLayers
                                .map((r) => `${r[1]} ${r[2]}\n${r[3]}\n${r[4]}`)
                                .join("\n\n")
                        const url = URL.createObjectURL(
                          new Blob([text], {
                            type: "text/plain;charset=utf-8",
                          }),
                        )
                        const a = document.createElement("a")
                        a.href = url
                        a.download = `${page}.txt`
                        a.click()
                        setTimeout(() => URL.revokeObjectURL(url), 1000)
                        notify("Documento exportado.")
                      }}
                    >
                      <Icon name="document" size={16} />
                      Exportar documento
                    </button>
                  )}
                </div>
              </header>
              {page === "console" && !script && (
                <div className="empty-state panel">
                  <Icon name="document" size={32} />
                  <h2>Nenhum roteiro carregado</h2>
                  <p>
                    Crie um novo roteiro ou restaure os roteiros de
                    demonstração para operar o teleprompter.
                  </p>
                  <div className="empty-actions">
                    <button className="button dark" onClick={create}>
                      <Icon name="plus" size={16} />
                      Novo roteiro
                    </button>
                    <button
                      className="button"
                      onClick={() => {
                        const demos = getDemoScripts()
                        setScripts(demos)
                        chooseScript(demos[0].id)
                        broadcastState({
                          scripts: demos,
                          scriptId: demos[0].id,
                          blockIndex: 0,
                          running: false,
                          elapsed: 0,
                          anchorFrac: 0,
                        })
                        notify("Roteiros de demonstração restaurados.")
                      }}
                    >
                      Restaurar demonstração
                    </button>
                  </div>
                </div>
              )}
              {page === "console" && script && (
                <>
                  <div className="summary-grid">
                    <article className="summary-card">
                      <span className="summary-icon">
                        <Icon name="document" />
                      </span>
                      <div>
                        <small>ROTEIRO CARREGADO</small>
                        <strong>{script.title}</strong>
                        <p>
                          {script.blocks.length} blocos <span>·</span> {words}{" "}
                          palavras
                        </p>
                      </div>
                      <span className="badge success">Local</span>
                    </article>
                    <article className="summary-card">
                      <span className="summary-icon">
                        <Icon name="speed" />
                      </span>
                      <div>
                        <small>MODO DE OPERAÇÃO</small>
                        <strong>Controle manual</strong>
                        <p>Teclado e wheel disponíveis</p>
                      </div>
                      <span className="tiny-tag">ATIVO</span>
                    </article>
                    <article
                      className={`summary-card ${
                        hasMicAlert ? "summary-card-alert" : ""
                      }`}
                    >
                      <span
                        className={`summary-icon ${
                          hasMicAlert
                            ? "alert-icon"
                            : micMonitoring
                              ? ""
                              : "muted-icon"
                        }`}
                      >
                        <Icon name={hasMicAlert ? "alert" : "mic"} />
                      </span>
                      <div>
                        <small>ÁUDIO & VOICE TRACKING</small>
                        <strong
                          className={
                            hasMicAlert
                              ? "alert-text"
                              : voiceTrackingMode !== "idle" || micMonitoring
                                ? ""
                                : "muted-text"
                          }
                        >
                          {hasMicAlert
                            ? micStatusLabel[micStatus]
                            : voiceTrackingMode !== "idle"
                              ? activeVoiceInfo.label
                              : micMonitoring
                                ? `Microfone · ${micLevel}%`
                                : "Não conectado"}
                        </strong>
                        <p>
                          {hasMicAlert
                            ? "Verifique o microfone imediatamente"
                            : voiceContextNote
                              ? voiceContextNote
                              : sttStatus === "listening"
                                ? `STT acompanhando ${sttMatchedLabel || "o roteiro"}`
                                : sttStatusLabel[sttStatus]}
                        </p>
                      </div>
                      <span
                        className={`dot ${
                          hasMicAlert
                            ? "red"
                            : voiceTrackingMode !== "idle"
                              ? activeVoiceInfo.dot
                              : micMonitoring
                                ? "lime"
                                : "gray"
                        }`}
                      />
                    </article>
                  </div>
                  <div className="console-grid">
                    <section className="rundown panel">
                      <div className="panel-header">
                        <div>
                          <h2>Espelho do programa</h2>
                          <p>Sequência e saltos rápidos</p>
                        </div>
                        <span className="count">
                          {String(script.blocks.length).padStart(2, "0")}
                        </span>
                      </div>
                      <div className="script-selector">
                        <label htmlFor="script-selection">
                          EDIÇÃO SELECIONADA
                        </label>
                        <select
                          id="script-selection"
                          value={script.id}
                          onChange={(e) => chooseScript(e.target.value)}
                        >
                          {scripts.map((s) => (
                            <option value={s.id} key={s.id}>
                              {s.title}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="block-jump-box">
                        <Icon name="search" size={12} />
                        <input
                          type="search"
                          aria-label="Salto rápido por ID, marcador ou título"
                          placeholder="Saltar p/ ID, marcador ou título..."
                          value={blockJumpQuery}
                          onChange={(e) => setBlockJumpQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              const q = blockJumpQuery.trim().toLowerCase()
                              if (!q) return
                              const foundIndex = script.blocks.findIndex((b) =>
                                `${b.code} ${b.marker ?? ""} ${b.title} ${b.type}`
                                  .toLowerCase()
                                  .includes(q),
                              )
                              if (foundIndex >= 0) {
                                e.preventDefault()
                                selectBlock(foundIndex)
                                notify(
                                  `Salto rápido: [${script.blocks[foundIndex].code}] ${script.blocks[foundIndex].title}`,
                                )
                              }
                            }
                          }}
                        />
                      </div>
                      <div className="block-list">
                        {(() => {
                          const q = blockJumpQuery.trim().toLowerCase()
                          const entries = script.blocks
                            .map((b, index) => ({ b, index }))
                            .filter(
                              ({ b }) =>
                                !q ||
                                `${b.code} ${b.marker ?? ""} ${b.title} ${b.type}`
                                  .toLowerCase()
                                  .includes(q),
                            )
                          if (entries.length === 0) {
                            return (
                              <div className="block-jump-empty">
                                <p>Nenhum bloco encontrado para “{blockJumpQuery}”.</p>
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => setBlockJumpQuery("")}
                                >
                                  Limpar filtro
                                </button>
                              </div>
                            )
                          }
                          return entries.map(({ b, index }) => (
                            <button
                              key={b.id}
                              className={`block-item ${
                                index === blockIndex ? "selected" : ""
                              }`}
                              onClick={() => selectBlock(index)}
                            >
                              <span className="block-number">
                                {index === blockIndex ? (
                                  <Icon name="play" size={12} />
                                ) : (
                                  String(index + 1).padStart(2, "0")
                                )}
                              </span>
                              <div>
                                <div className="block-item-tags">
                                  <span className="block-code-pill">
                                    {b.code}
                                  </span>
                                  {b.marker && (
                                    <span className="block-marker-pill">
                                      {b.marker}
                                    </span>
                                  )}
                                </div>
                                <strong>{b.title}</strong>
                                <span>
                                  {b.type} <i />{" "}
                                  {timeLabel(
                                    Math.max(
                                      5,
                                      (b.text.trim()
                                        ? b.text.trim().split(/\s+/).length
                                        : 0) / 2.5,
                                    ),
                                  )}{" "}
                                  <i />
                                  <span
                                    className="tone-mini"
                                    style={
                                      {
                                        "--tone": TONES[b.tone].color,
                                      } as CSSProperties
                                    }
                                  >
                                    {TONES[b.tone].icon} {TONES[b.tone].label}
                                  </span>
                                </span>
                              </div>
                              {index === blockIndex && (
                                <span className="block-active" />
                              )}
                            </button>
                          ))
                        })()}
                      </div>
                      <div className="rundown-footer">
                        <Icon name="lock" size={14} />
                        <span>Roteiro salvo neste navegador</span>
                      </div>
                    </section>
                    <div className="center-console">
                      {hasMicAlert && (
                        <div className="audio-alert-banner" role="alert">
                          <span className="audio-alert-icon">
                            <Icon name="alert" size={16} />
                          </span>
                          <div className="audio-alert-copy">
                            <strong>Alerta de Áudio ({micStatusLabel[micStatus]})</strong>
                            <span>{micAlertMessage}</span>
                          </div>
                          <button
                            type="button"
                            className="button audio-alert-btn"
                            onClick={() => {
                              void startMicMonitoring()
                            }}
                          >
                            Reconectar áudio
                          </button>
                        </div>
                      )}
                      <div className="preview-heading">
                        <h2>
                          Monitor de leitura <span>PRÉVIA DO APRESENTADOR</span>
                        </h2>
                        <span className="badge neutral">
                          <span
                            className={`dot ${
                              running
                                ? "lime"
                                : voiceTrackingMode !== "idle"
                                  ? activeVoiceInfo.dot
                                  : "gray"
                            }`}
                          />
                          {running
                            ? "EM LEITURA"
                            : voiceTrackingMode !== "idle"
                              ? activeVoiceInfo.shortTag
                              : "EM ESPERA"}
                        </span>
                      </div>
                      {voiceTrackingMode !== "idle" && (
                        <div
                          className={`voice-ai-status-bar ${activeVoiceInfo.cls}`}
                          role="status"
                          aria-live="polite"
                        >
                          <span className={`dot ${activeVoiceInfo.dot}`} />
                          <strong>{activeVoiceInfo.label}</strong>
                          {voiceContextNote && (
                            <span className="voice-ai-note">
                              {voiceContextNote}
                            </span>
                          )}
                        </div>
                      )}
                      {teleprompter}
                      <div className="transport panel">
                        <div className="transport-main">
                          <div className="transport-buttons">
                            <button
                              title="Voltar ao início do bloco"
                              className="button icon-button"
                              onClick={reset}
                            >
                              <span className="reset-symbol">↺</span>
                            </button>
                            <button
                              className="button primary play-control"
                              onClick={toggleRunning}
                            >
                              <Icon
                                name={running ? "pause" : "play"}
                                size={17}
                              />
                              {running ? "Pausar" : "Iniciar leitura"}
                              <kbd>Space</kbd>
                            </button>
                          </div>
                          <span className="timer">
                            {timeLabel(elapsed)}
                            <small> TEMPO DE LEITURA</small>
                          </span>
                        </div>
                        <div className="transport-settings">
                          <div className="speed-slider">
                            <label htmlFor="scroll-speed">
                              Velocidade{" "}
                              <strong>
                                {speed}
                                <small> px/s</small>
                              </strong>
                            </label>
                            <input
                              id="scroll-speed"
                              type="range"
                              min="10"
                              max="90"
                              value={speed}
                              onChange={(e) =>
                                updateSpeed(Number(e.target.value))
                              }
                            />
                          </div>
                          <div className="transport-separator" />
                          <div className="font-buttons">
                            <span>Texto</span>
                            <button
                              aria-label="Diminuir texto"
                              disabled={fontSize <= 24}
                              onClick={() =>
                                updateFontSize((v) => Math.max(24, v - 2))
                              }
                            >
                              A−
                            </button>
                            <button
                              aria-label="Aumentar texto"
                              disabled={fontSize >= 52}
                              onClick={() =>
                                updateFontSize((v) => Math.min(52, v + 2))
                              }
                            >
                              A+
                            </button>
                          </div>
                          <div className="transport-separator" />
                          <button
                            title="Espelhar horizontalmente (H)"
                            aria-pressed={mirrorX}
                            className={`small-control ${
                              mirrorX ? "is-active" : ""
                            }`}
                            onClick={() => updateMirrorX((v) => !v)}
                          >
                            <Icon name="mirror" size={16} />H
                          </button>
                          <button
                            title="Espelhar verticalmente (V)"
                            aria-pressed={mirrorY}
                            className={`small-control ${
                              mirrorY ? "is-active" : ""
                            }`}
                            onClick={() => updateMirrorY((v) => !v)}
                          >
                            <span className="vertical-mirror">
                              <Icon name="mirror" size={16} />
                            </span>
                            V
                          </button>
                        </div>
                      <div className="transport-display">
                        <div className="font-buttons">
                          <span>Espaço</span>
                          <button
                            aria-label="Diminuir espaçamento entre linhas"
                            disabled={lineSpacing <= 1.2}
                            onClick={() =>
                              updateLineSpacing((v) => v - 0.1)
                            }
                          >
                            ↕−
                          </button>
                          <button
                            aria-label="Aumentar espaçamento entre linhas"
                            disabled={lineSpacing >= 2.2}
                            onClick={() =>
                              updateLineSpacing((v) => v + 0.1)
                            }
                          >
                            ↕+
                          </button>
                        </div>
                        <div className="display-group">
                          <span>Contraste</span>
                          <div className="seg" role="group" aria-label="Contraste">
                            {(
                              [
                                ["normal", "Normal"],
                                ["branco", "Branco"],
                                ["amarelo", "Amarelo"],
                              ] as const
                            ).map(([value, label]) => (
                              <button
                                key={value}
                                aria-pressed={contrast === value}
                                onClick={() => updateContrast(value)}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="display-group">
                          <span>Marcador</span>
                          <button
                            className={`small-control ${guideOn ? "is-active" : ""}`}
                            aria-pressed={guideOn}
                            onClick={() => updateGuideOn((v) => !v)}
                          >
                            {guideOn ? "Ligado" : "Desligado"}
                          </button>
                          <input
                            type="range"
                            min="20"
                            max="65"
                            aria-label="Posição do marcador"
                            title="Posição vertical do marcador"
                            value={guidePos}
                            disabled={!guideOn}
                            onChange={(e) =>
                              updateGuidePos(Number(e.target.value))
                            }
                          />
                        </div>
                        <div className="display-group">
                          <span>Opacidade</span>
                          <input
                            type="range"
                            min="15"
                            max="100"
                            aria-label="Opacidade do marcador"
                            title="Opacidade do marcador"
                            value={guideOpacity}
                            disabled={!guideOn}
                            onChange={(e) =>
                              updateGuideOpacity(Number(e.target.value))
                            }
                          />
                        </div>
                        <div className="display-group">
                          <span>Alertas de tom</span>
                          <select
                            aria-label="Alertas de tom"
                            value={alertMode}
                            onChange={(e) =>
                              updateAlertMode(e.target.value as AlertMode)
                            }
                          >
                            <option value="completo">Completo</option>
                            <option value="cor">Só cor</option>
                            <option value="off">Desligado</option>
                          </select>
                        </div>
                      </div>
                      </div>
                      <div className="keyboard-hint">
                        <span>
                          <kbd>Space</kbd> iniciar / pausar
                        </span>
                        <span>
                          <kbd>+</kbd>
                          <kbd>−</kbd> texto
                        </span>
                        <span>
                          <kbd>[</kbd>
                          <kbd>]</kbd> espaço
                        </span>
                        <span>
                          <kbd>H</kbd>
                          <kbd>V</kbd> espelho
                        </span>
                        <span>
                          <kbd>C</kbd> contraste
                        </span>
                        <span>
                          <kbd>G</kbd> marcador
                        </span>
                        <span>
                          <kbd>↑</kbd>
                          <kbd>↓</kbd> rolar
                        </span>
                        <span>
                          <kbd>Shift</kbd>+<kbd>↑↓</kbd> vel.
                        </span>
                        <span>
                          <kbd>←</kbd>
                          <kbd>→</kbd> trocar bloco
                        </span>
                      </div>
                    </div>
                    <aside className="operation-rail">
                      <section
                        className={`panel tracking-panel ${
                          hasMicAlert ? "is-alert" : ""
                        }`}
                      >
                        <div className="panel-header">
                          <h2>
                            <Icon name="activity" size={17} />
                            Voice tracking
                          </h2>
                          <span
                            className={`planned-label ${
                              hasMicAlert
                                ? "is-alert"
                                : voiceTrackingMode !== "idle"
                                  ? activeVoiceInfo.cls
                                  : micMonitoring
                                    ? "is-ready"
                                    : ""
                            }`}
                          >
                            {hasMicAlert
                              ? "ALERTA ÁUDIO"
                              : activeVoiceInfo.shortTag}
                          </span>
                        </div>
                        <div className="tracking-visual">
                          <div
                            className="orbit orbit-one"
                            style={{
                              transform: `scale(${1 + micLevel / 320})`,
                            }}
                          />
                          <div
                            className="orbit orbit-two"
                            style={{
                              transform: `scale(${1 + micLevel / 220})`,
                            }}
                          />
                          <div
                            className={`mic-center ${
                              hasMicAlert
                                ? "is-alert"
                                : voiceTrackingMode !== "idle"
                                  ? activeVoiceInfo.cls
                                  : micMonitoring
                                    ? "is-live"
                                    : ""
                            }`}
                          >
                            <Icon name={hasMicAlert ? "alert" : "mic"} size={24} />
                          </div>
                        </div>
                        <div className="mic-meter-box">
                          <div className="mic-meter-head">
                            <span>{micDeviceLabel}</span>
                            <strong>{micMonitoring ? `${micLevel}%` : "OFF"}</strong>
                          </div>
                          <div
                            className="mic-meter-track"
                            aria-label="Nível de áudio do microfone"
                          >
                            <i
                              className={hasMicAlert ? "is-alert" : ""}
                              style={{ width: `${micMonitoring ? micLevel : 0}%` }}
                            />
                          </div>
                        </div>
                        {voiceTrackingMode !== "idle" && (
                          <div
                            className={`voice-mode-card ${activeVoiceInfo.cls}`}
                            role="status"
                          >
                            <span className={`dot ${activeVoiceInfo.dot}`} />
                            <div>
                              <strong>{activeVoiceInfo.label}</strong>
                              {voiceContextNote && (
                                <small>{voiceContextNote}</small>
                              )}
                            </div>
                          </div>
                        )}
                        <h3>
                          {hasMicAlert
                            ? micStatusLabel[micStatus]
                            : voiceTrackingMode !== "idle"
                              ? activeVoiceInfo.label
                              : sttStatus === "paused-manual"
                                ? "Pausado por ação manual."
                                : micMonitoring
                                  ? "Microfone monitorado."
                                  : "Pronto para captura de voz."}
                        </h3>
                        <p>
                          {hasMicAlert
                            ? micAlertMessage
                            : sttNote
                              ? sttNote
                              : voiceTrackingMode === "improv"
                                ? "Aguardando retorno ao texto base para retomada automática (RF13) ou salto para outro bloco (RF14)."
                                : voiceTrackingMode === "context-shift"
                                  ? "Contexto identificado em outro bloco lógico. Sincronizado com a Eye-Line."
                                  : voiceFollowing
                                    ? locked
                                      ? "Edição travada: avançando rolagem até a Eye-Line sem alterar o roteiro."
                                      : "Rolagem sincronizada com as palavras faladas (pt-BR)."
                                    : "Ative o microfone para monitoramento contínuo de sinal (RF16) e acompanhamento pt-BR (RF11–RF15)."}
                        </p>
                        {(sttTranscript || sttMatchedLabel) && (
                          <div className="stt-live-box">
                            {sttMatchedLabel && (
                              <strong>{sttMatchedLabel}</strong>
                            )}
                            {sttTranscript && <span>“{sttTranscript}”</span>}
                          </div>
                        )}
                        <div className="tracking-stats">
                          <div>
                            <span>Estado IA</span>
                            <strong>{activeVoiceInfo.label}</strong>
                          </div>
                          <div>
                            <span>Microfone</span>
                            <strong>{micStatusLabel[micStatus]}</strong>
                          </div>
                          <div>
                            <span>Motor STT</span>
                            <strong>{sttStatusLabel[sttStatus]}</strong>
                          </div>
                          <div>
                            <span>Confiança</span>
                            <strong>
                              {sttConfidence !== null ? `${sttConfidence}%` : "—"}
                            </strong>
                          </div>
                          <div>
                            <span>Latência</span>
                            <strong>
                              {sttLatencyMs !== null ? `${sttLatencyMs} ms` : "—"}
                            </strong>
                          </div>
                        </div>
                        <div className="tracking-actions">
                          {voiceTrackingMode !== "idle" ? (
                            <button
                              type="button"
                              className="button full-width"
                              onClick={() => stopSpeechRecognition("paused-manual")}
                            >
                              Pausar rolagem por voz{" "}
                              <Icon name="pause" size={14} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="button dark full-width"
                              onClick={() => {
                                void startVoiceTracking()
                              }}
                            >
                              {sttStatus === "paused-manual"
                                ? "Retomar voz (pt-BR)"
                                : "Ativar microfone e STT"}
                              <Icon name="mic" size={14} />
                            </button>
                          )}
                          {!micMonitoring ? (
                            <button
                              type="button"
                              className="button full-width"
                              onClick={() => {
                                void startMicMonitoring()
                              }}
                            >
                              Só monitorar microfone{" "}
                              <Icon name="activity" size={14} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="button full-width"
                              onClick={() => {
                                stopSpeechRecognition("idle")
                                stopMicMonitoring(true)
                              }}
                            >
                              Desligar microfone{" "}
                              <Icon name="arrow" size={14} />
                            </button>
                          )}
                        </div>
                        <button
                          className="button full-width"
                          onClick={() => changePage("architecture")}
                        >
                          Conhecer a arquitetura <Icon name="arrow" size={14} />
                        </button>
                      </section>
                      <section className="manual-note">
                        <span className="note-icon">
                          <Icon name="shield" size={18} />
                        </span>
                        <div>
                          <strong>Você tem a prioridade.</strong>
                          <p>
                            Ao usar as setas ou a wheel, a rolagem automática
                            pausa. A retomada é sempre sua.
                          </p>
                        </div>
                      </section>
                    </aside>
                  </div>
                  <section className="preflight panel">
                    <div className="preflight-title">
                      <span className="summary-icon">
                        <Icon name="requirements" size={20} />
                      </span>
                      <div>
                        <h2>Antes de começar</h2>
                        <p>Checklist de preparação · confirmação manual</p>
                      </div>
                      <span className="check-progress">
                        {checks.filter(Boolean).length}/4
                      </span>
                    </div>
                    <div className="preflight-items">
                      {[
                        "Roteiro revisado",
                        "Espelhamento conferido",
                        "Leitura testada",
                        "Contingência preparada",
                      ].map((label, index) => (
                        <label
                          key={label}
                          className={checks[index] ? "checked" : ""}
                        >
                          <input
                            type="checkbox"
                            checked={checks[index]}
                            onChange={() =>
                              setChecks((v) =>
                                v.map((c, i) => (i === index ? !c : c)),
                              )
                            }
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </section>
                  <div className="honesty-note">
                    <Icon name="architecture" size={15} />
                    <p>
                      <strong>Protótipo funcional.</strong> Rolagem, edição,
                      tons e alertas de transição, zoom, alto contraste,
                      marcador e espelhamento disponíveis. STT local, pedal
                      físico, redundância e saídas independentes ainda não
                      implementados.
                    </p>
                    <span>TRANSPARÊNCIA POR PROJETO</span>
                  </div>
                </>
              )}
              {page === "scripts" && (
                <>
                  <div className="list-toolbar">
                    <div className="tab-pill">
                      Todos os roteiros <span>{scripts.length}</span>
                    </div>
                    <input
                      className="search-input"
                      type="search"
                      aria-label="Buscar roteiros"
                      placeholder="Buscar por nome ou apresentador..."
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <div className="script-cards">
                    {scripts
                      .filter((s) =>
                        `${s.title} ${s.presenter}`
                          .toLowerCase()
                          .includes(query.toLowerCase()),
                      )
                      .map((s) => {
                        const isLockedActive = locked && s.id === script?.id
                        return (
                          <article className="script-card panel" key={s.id}>
                            <div className="script-card-top">
                              <span className="summary-icon">
                                <Icon name="document" size={23} />
                              </span>
                              <div className="script-card-badges">
                                {isLockedActive && (
                                  <span className="badge warning">
                                    <Icon name="lock" size={11} /> Travado
                                  </span>
                                )}
                                <span
                                  className={`badge ${
                                    s.id === script?.id ? "success" : "neutral"
                                  }`}
                                >
                                  {s.id === script?.id ? "Carregado" : "Local"}
                                </span>
                              </div>
                            </div>
                            <h2>{s.title}</h2>
                            <p>{s.presenter || "Apresentador não definido"}</p>
                            <div className="script-card-meta">
                              <span>{s.blocks.length} blocos</span>
                              <span>{s.updated}</span>
                            </div>
                            <div className="script-card-actions">
                              <button
                                className="button dark"
                                onClick={() => {
                                  chooseScript(s.id)
                                  changePage("console")
                                }}
                              >
                                Abrir no console
                                <Icon name="arrow" size={14} />
                              </button>
                              <button
                                className="button"
                                onClick={() => setViewingId(s.id)}
                              >
                                <Icon name="eye" size={15} />
                                Visualizar
                              </button>
                              <button
                                className="button"
                                disabled={isLockedActive}
                                title={
                                  isLockedActive
                                    ? "Destrave o roteiro ativo no console para editar"
                                    : undefined
                                }
                                onClick={() => edit(s)}
                              >
                                Editar
                              </button>
                              <button
                                title="Duplicar roteiro"
                                className="button icon-button"
                                onClick={() => {
                                  const copy = cloneScriptWithFreshIds(s)
                                  const next = [...scripts, copy]
                                  setScripts(next)
                                  broadcastState({ scripts: next })
                                  notify("Cópia criada.")
                                }}
                              >
                                <Icon name="layers" size={16} />
                              </button>
                              <button
                                title={
                                  isLockedActive
                                    ? "Destrave o roteiro ativo no console para excluir"
                                    : "Excluir roteiro"
                                }
                                className="delete-button"
                                disabled={isLockedActive}
                                onClick={() => {
                                  if (!isLockedActive) setDeleteId(s.id)
                                }}
                              >
                                Excluir
                              </button>
                            </div>
                          </article>
                        )
                      })}
                  </div>
                  {scripts.length === 0 ? (
                    <div className="empty-state">
                      <Icon name="document" size={32} />
                      <h2>Nenhum roteiro salvo</h2>
                      <p>
                        Crie um novo roteiro ou restaure os roteiros de
                        demonstração.
                      </p>
                      <div className="empty-actions">
                        <button className="button dark" onClick={create}>
                          <Icon name="plus" size={16} />
                          Novo roteiro
                        </button>
                        <button
                          className="button"
                          onClick={() => {
                            const demos = getDemoScripts()
                            setScripts(demos)
                            chooseScript(demos[0].id)
                            broadcastState({
                              scripts: demos,
                              scriptId: demos[0].id,
                              blockIndex: 0,
                              running: false,
                              elapsed: 0,
                              anchorFrac: 0,
                            })
                            notify("Roteiros de demonstração restaurados.")
                          }}
                        >
                          Restaurar demonstração
                        </button>
                      </div>
                    </div>
                  ) : (
                    !scripts.some((s) =>
                      `${s.title} ${s.presenter}`
                        .toLowerCase()
                        .includes(query.toLowerCase()),
                    ) && (
                      <div className="empty-state">
                        <Icon name="document" size={32} />
                        <h2>Nenhum roteiro encontrado</h2>
                        <p>Tente outro nome ou crie uma nova edição.</p>
                      </div>
                    )
                  )}
                  <div className="storage-note">
                    <Icon name="lock" size={17} />
                    <span>
                      Os roteiros ficam neste navegador. Exporte uma cópia para
                      backup; limpar os dados do navegador remove o conteúdo
                      salvo.
                    </span>
                    {script && (
                      <button
                        className="text-button"
                        onClick={() => exportScript(script)}
                      >
                        Exportar roteiro carregado{" "}
                        <Icon name="arrow" size={13} />
                      </button>
                    )}
                  </div>
                </>
              )}
              {page === "requirements" && (
                <>
                  <div className="document-banner">
                    <span className="summary-icon">
                      <Icon name="requirements" size={23} />
                    </span>
                    <div>
                      <h2>Uma especificação, sem falsas garantias.</h2>
                      <p>
                        “Disponível” descreve esta aplicação. “Parcial” e
                        “Planejado” identificam as lacunas até uma solução
                        industrial.
                      </p>
                    </div>
                    <span className="badge neutral">RF01–RF14</span>
                  </div>
                  <section className="panel requirements-panel">
                    <div className="requirements-head">
                      <span>REQUISITO</span>
                      <span>COMPORTAMENTO ESPERADO</span>
                      <span>ESTADO ATUAL</span>
                    </div>
                    {requirements.map(([id, title, spec, status, detail]) => (
                      <article className="requirement-row" key={id}>
                        <div>
                          <span className="rf-id">{id}</span>
                          <h3>{title}</h3>
                        </div>
                        <p>{spec}</p>
                        <div>
                          <span
                            className={`badge ${
                              status === "Disponível"
                                ? "success"
                                : status === "Parcial"
                                  ? "warning"
                                  : "neutral"
                            }`}
                          >
                            {status}
                          </span>
                          <p>{detail}</p>
                        </div>
                      </article>
                    ))}
                  </section>
                </>
              )}
              {page === "architecture" && (
                <>
                  <div className="document-tabs">
                    <button
                      className={activeDoc === "pipeline" ? "selected" : ""}
                      onClick={() => setActiveDoc("pipeline")}
                    >
                      Arquitetura local
                    </button>
                    <button
                      className={activeDoc === "contingency" ? "selected" : ""}
                      onClick={() => setActiveDoc("contingency")}
                    >
                      Contingência & validação
                    </button>
                    <button
                      className={activeDoc === "ergonomics" ? "selected" : ""}
                      onClick={() => setActiveDoc("ergonomics")}
                    >
                      Operação & ergonomia
                    </button>
                  </div>
                  {activeDoc === "pipeline" ? (
                    <>
                      <div className="architecture-intro">
                        <div>
                          <span className="eyebrow">ARQUITETURA PROPOSTA</span>
                          <h2>
                            Local por princípio.
                            <br />
                            Previsível por engenharia.
                          </h2>
                          <p>
                            A IA estima a posição. Um controlador determinístico
                            decide o movimento. O operador mantém a autoridade.
                          </p>
                        </div>
                        <div className="architecture-callout">
                          <Icon name="lock" size={22} />
                          <strong>Sem dependência de WAN</strong>
                          <p>
                            Modelos, fontes, licenças e assets precisam estar
                            disponíveis localmente. Validar também a
                            inicialização sem internet.
                          </p>
                        </div>
                      </div>
                      <div className="pipeline">
                        {architectureLayers.map(
                          ([icon, number, title, description, status]) => (
                            <article
                              className="panel pipeline-step"
                              key={number}
                            >
                              <span className="pipeline-number">{number}</span>
                              <span className="summary-icon">
                                <Icon name={icon} size={20} />
                              </span>
                              <div>
                                <h3>{title}</h3>
                                <p>{description}</p>
                              </div>
                              <span className="badge neutral">{status}</span>
                            </article>
                          ),
                        )}
                      </div>
                    </>
                  ) : activeDoc === "contingency" ? (
                    <>
                      <div className="document-banner">
                        <Icon name="shield" size={29} />
                        <div>
                          <h2>Continuidade não é uma promessa. É um ensaio.</h2>
                          <p>
                            “Zero erro” é uma intenção operacional. Homologação
                            exige medir falhas, recuperação e riscos residuais.
                          </p>
                        </div>
                      </div>
                      <div className="contingency-grid">
                        {[
                          [
                            "01",
                            "Falha de áudio ou IA",
                            "Descartar hipóteses vencidas, reter movimento e disponibilizar manual. Não continuar indefinidamente por inércia.",
                          ],
                          [
                            "02",
                            "Falha do editor",
                            "Renderizador e entrada manual em processos independentes. O texto publicado deve permanecer disponível.",
                          ],
                          [
                            "03",
                            "Falha da estação",
                            "Estação B com roteiro e âncora carregados. Comutação física de vídeo e controle, com tempo de troca medido.",
                          ],
                          [
                            "04",
                            "Falha de infraestrutura",
                            "UPS dimensionada, áudio e cabos alternativos, dispositivos reserva e procedimento treinado com a direção.",
                          ],
                        ].map(([n, title, text]) => (
                          <article className="panel contingency-card" key={n}>
                            <span className="pipeline-number">{n}</span>
                            <h3>{title}</h3>
                            <p>{text}</p>
                            <span className="planned-label">
                              A HOMOLOGAR EM ESTÚDIO
                            </span>
                          </article>
                        ))}
                      </div>
                      <section className="panel acceptance">
                        <h2>Critérios de aceite propostos</h2>
                        <p>
                          Metas iniciais para medição — não resultados
                          demonstrados.
                        </p>
                        {[
                          ["Comando manual → imagem", "p99 ≤ 100 ms"],
                          ["Áudio → posição útil", "p95 ≤ 500 ms"],
                          [
                            "Operação sem WAN",
                            "Inicialização + turno completo",
                          ],
                          [
                            "Falhas induzidas",
                            "Áudio, processo, GPU, rede e estação",
                          ],
                          [
                            "Saltos indevidos",
                            "Nenhum observado no corpus de aceite",
                          ],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <span>{label}</span>
                            <strong>{value}</strong>
                          </div>
                        ))}
                      </section>
                    </>
                  ) : (
                    <>
                      <div className="document-banner">
                        <Icon name="workflow" size={29} />
                        <div>
                          <h2>
                            Menos esforço contínuo. Mais consciência
                            situacional.
                          </h2>
                          <p>
                            O operador não sai da cadeia de segurança:
                            supervisiona, intervém e decide quando reativar a
                            IA.
                          </p>
                        </div>
                      </div>
                      <section className="panel comparison">
                        <div className="comparison-row comparison-head">
                          <strong>DIMENSÃO</strong>
                          <span>ANTES</span>
                          <span>DEPOIS · OPERAÇÃO PROPOSTA</span>
                        </div>
                        {[
                          [
                            "Postura",
                            "Controle contínuo, alcance e movimentos repetitivos.",
                            "Posto sentado, monitor regulável e wheel com apoio de antebraço.",
                          ],
                          [
                            "Ritmo",
                            "Apresentador adapta a fala à rolagem.",
                            "Automação acompanha variações dentro dos limites homologados.",
                          ],
                          [
                            "Improviso",
                            "Operador precisa encontrar o ponto de retomada.",
                            "Estado de desvio explícito, âncora preservada e reentrada conservadora.",
                          ],
                          [
                            "Autoridade",
                            "Controle de velocidade permanente.",
                            "Manual prioritário; IA só retoma após confirmação.",
                          ],
                          [
                            "Alertas",
                            "Estados dependentes apenas de cor.",
                            "Texto, ícone e motivo da degradação; informação sem ambiguidade.",
                          ],
                          [
                            "Contingência",
                            "Troca improvisada no incidente.",
                            "Equipamento reserva preparado e procedimentos ensaiados.",
                          ],
                        ].map(([topic, before, after]) => (
                          <div className="comparison-row" key={topic}>
                            <strong>{topic}</strong>
                            <p>{before}</p>
                            <p>{after}</p>
                          </div>
                        ))}
                      </section>
                    </>
                  )}
                </>
              )}
              <footer>
                <span>
                  <span className="footer-mark">autopilot</span> Feito para
                  acompanhar. Não para interromper.
                </span>
                <span>
                  LOCAL FIRST <i /> HUMAN IN CONTROL
                </span>
              </footer>
            </div>
          </main>
        </>
      )}
      {toast && (
        <div role="status" className="toast">
          <Icon name="check" size={17} />
          {toast}
          <button aria-label="Fechar notificação" onClick={() => setToast("")}>
            ×
          </button>
        </div>
      )}
      {saveError && (
        <div className="save-warning" role="alert">
          Não foi possível salvar localmente. Exporte o roteiro antes de fechar.
        </div>
      )}
      {editor && (
        <div className="modal-backdrop">
          <section
            className="modal editor-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="editor-title"
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">REDAÇÃO LOCAL</span>
                <h2 id="editor-title">
                  {scripts.some((s) => s.id === editor.id)
                    ? "Editar roteiro"
                    : "Novo roteiro"}
                </h2>
              </div>
              <button
                className="close-button"
                aria-label="Fechar editor"
                onClick={() => setEditor(null)}
              >
                ×
              </button>
            </div>
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault()
                if (locked && script && editor.id === script.id) {
                  setEditorError(
                    "O roteiro ativo está travado para apresentação. Destrave antes de salvar.",
                  )
                  return
                }
                if (!editor.title.trim()) {
                  setEditorError("Informe o nome da edição antes de salvar.")
                  return
                }
                const normalizedCodes = editor.blocks.map((b) =>
                  sanitizeBlockCode(b.code),
                )
                if (normalizedCodes.some((c) => !c)) {
                  setEditorError(
                    "Todos os blocos precisam de um identificador único válido.",
                  )
                  return
                }
                if (new Set(normalizedCodes).size !== normalizedCodes.length) {
                  setEditorError(
                    "Os identificadores únicos dos blocos não podem se repetir.",
                  )
                  return
                }
                const hasIncompleteBlock = editor.blocks.some((b) => {
                  const plain = htmlToPlainText(
                    b.richText || plainTextToHtml(b.text),
                  )
                  return !b.title.trim() || !plain.trim()
                })
                if (hasIncompleteBlock) {
                  setEditorError(
                    "Preencha o título e o texto de todos os blocos antes de salvar.",
                  )
                  return
                }

                const saved = normalizeScript({
                  ...editor,
                  title: editor.title.trim(),
                  presenter: editor.presenter.trim(),
                  updated:
                    "Editado em " + new Date().toLocaleDateString("pt-BR"),
                })
                const nextScripts = scripts.some((s) => s.id === saved.id)
                  ? scripts.map((s) => (s.id === saved.id ? saved : s))
                  : [...scripts, saved]
                setScripts(nextScripts)
                broadcastState({ scripts: nextScripts })
                chooseScript(saved.id)
                reset()
                setEditorError("")
                setEditor(null)
                notify("Roteiro salvo. A leitura permanece pausada.")
              }}
            >
              <div className="editor-body">
                {editorError && (
                  <div className="editor-error" role="alert">
                    {editorError}
                  </div>
                )}
                <div className="form-grid">
                  <label>
                    Nome da edição
                    <input
                      required
                      maxLength={90}
                      value={editor.title}
                      placeholder="Ex.: Jornal da Noite"
                      onChange={(e) => {
                        setEditorError("")
                        setEditor({ ...editor, title: e.target.value })
                      }}
                    />
                  </label>
                  <label>
                    Apresentador
                    <input
                      maxLength={90}
                      value={editor.presenter}
                      placeholder="Nome do apresentador"
                      onChange={(e) =>
                        setEditor({ ...editor, presenter: e.target.value })
                      }
                    />
                  </label>
                </div>
                <div className="editor-block-title">
                  <h3>Blocos e segmentação do roteiro</h3>
                  <span>
                    {editor.blocks.length}{" "}
                    {editor.blocks.length === 1
                      ? "bloco independente"
                      : "blocos independentes"}
                  </span>
                </div>
                {editor.blocks.map((b, index) => (
                  <div className="editor-block" key={b.id}>
                    <div className="editor-block-heading">
                      <div className="editor-block-id-group">
                        <span className="rf-id">
                          BLOCO {String(index + 1).padStart(2, "0")}
                        </span>
                        <span
                          className="editor-uuid-pill"
                          title={`Identificador interno: ${b.id}`}
                        >
                          {b.code || "SEM ID"}
                        </span>
                      </div>
                      <div className="editor-block-actions">
                        <button
                          type="button"
                          title="Mover bloco para cima"
                          className="editor-mini-btn"
                          disabled={index === 0}
                          onClick={() => {
                            const nextBlocks = [...editor.blocks]
                            const [moved] = nextBlocks.splice(index, 1)
                            nextBlocks.splice(index - 1, 0, moved)
                            setEditor({ ...editor, blocks: nextBlocks })
                          }}
                        >
                          <Icon name="arrowUp" size={13} />
                        </button>
                        <button
                          type="button"
                          title="Mover bloco para baixo"
                          className="editor-mini-btn"
                          disabled={index === editor.blocks.length - 1}
                          onClick={() => {
                            const nextBlocks = [...editor.blocks]
                            const [moved] = nextBlocks.splice(index, 1)
                            nextBlocks.splice(index + 1, 0, moved)
                            setEditor({ ...editor, blocks: nextBlocks })
                          }}
                        >
                          <Icon name="arrowDown" size={13} />
                        </button>
                        <button
                          type="button"
                          title="Inserir novo bloco logo abaixo"
                          className="editor-mini-btn"
                          onClick={() => {
                            const nextCode = generateNextBlockCode(
                              editor.blocks,
                            )
                            const inserted: Block = {
                              id: crypto.randomUUID(),
                              code: nextCode,
                              marker: `Segmento ${editor.blocks.length + 1}`,
                              title: `Bloco ${editor.blocks.length + 1}`,
                              type: b.type,
                              tone: b.tone,
                              text: "",
                              richText: "",
                            }
                            const nextBlocks = [...editor.blocks]
                            nextBlocks.splice(index + 1, 0, inserted)
                            setEditor({ ...editor, blocks: nextBlocks })
                          }}
                        >
                          <Icon name="plus" size={12} /> Abaixo
                        </button>
                        {editor.blocks.length > 1 && (
                          <button
                            type="button"
                            className="delete-button"
                            onClick={() =>
                              setEditor({
                                ...editor,
                                blocks: editor.blocks.filter(
                                  (v) => v.id !== b.id,
                                ),
                              })
                            }
                          >
                            Remover
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="form-grid">
                      <label>
                        Identificador único (salto rápido)
                        <input
                          required
                          maxLength={20}
                          className="mono-input"
                          value={b.code}
                          placeholder="Ex.: BL-01, ABERTURA"
                          onChange={(e) => {
                            setEditorError("")
                            setEditor({
                              ...editor,
                              blocks: editor.blocks.map((v) =>
                                v.id === b.id
                                  ? {
                                      ...v,
                                      code: e.target.value.toUpperCase(),
                                    }
                                  : v,
                              ),
                            })
                          }}
                          onBlur={(e) => {
                            const clean = sanitizeBlockCode(e.target.value)
                            if (clean && clean !== b.code) {
                              setEditor({
                                ...editor,
                                blocks: editor.blocks.map((v) =>
                                  v.id === b.id ? { ...v, code: clean } : v,
                                ),
                              })
                            }
                          }}
                        />
                      </label>
                      <label>
                        Marcador / tópico (opcional)
                        <input
                          maxLength={32}
                          value={b.marker ?? ""}
                          placeholder="Ex.: Notícia 01, Economia, Pauta"
                          onChange={(e) =>
                            setEditor({
                              ...editor,
                              blocks: editor.blocks.map((v) =>
                                v.id === b.id
                                  ? { ...v, marker: e.target.value }
                                  : v,
                              ),
                            })
                          }
                        />
                      </label>
                    </div>
                    <div className="form-grid">
                      <label>
                        Título
                        <input
                          required
                          value={b.title}
                          onChange={(e) => {
                            setEditorError("")
                            setEditor({
                              ...editor,
                              blocks: editor.blocks.map((v) =>
                                v.id === b.id
                                  ? { ...v, title: e.target.value }
                                  : v,
                              ),
                            })
                          }}
                        />
                      </label>
                      <label>
                        Tipo
                        <select
                          value={b.type}
                          onChange={(e) =>
                            setEditor({
                              ...editor,
                              blocks: editor.blocks.map((v) =>
                                v.id === b.id
                                  ? { ...v, type: e.target.value }
                                  : v,
                              ),
                            })
                          }
                        >
                          {[
                            "CABEÇA",
                            "LINK AO VIVO",
                            "SERVIÇO",
                            "NOTA",
                            "PLANTÃO",
                            "OFF",
                          ].map((type) => (
                            <option key={type}>{type}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="form-grid">
                      <label>
                        Tom emocional
                        <select
                          value={b.tone}
                          onChange={(e) =>
                            setEditor({
                              ...editor,
                              blocks: editor.blocks.map((v) =>
                                v.id === b.id
                                  ? { ...v, tone: e.target.value as Tone }
                                  : v,
                              ),
                            })
                          }
                        >
                          {toneOrder.map((t) => (
                            <option key={t} value={t}>
                              {TONES[t].icon} {TONES[t].label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Dica de interpretação (opcional)
                        <input
                          maxLength={60}
                          value={b.toneHint ?? ""}
                          placeholder={TONES[b.tone].hint}
                          onChange={(e) =>
                            setEditor({
                              ...editor,
                              blocks: editor.blocks.map((v) =>
                                v.id === b.id
                                  ? { ...v, toneHint: e.target.value }
                                  : v,
                              ),
                            })
                          }
                        />
                      </label>
                    </div>
                    <div className="rich-field-label">
                      <span>Texto para leitura (editor rico)</span>
                      <RichTextEditor
                        blockId={b.id}
                        value={b.richText ?? plainTextToHtml(b.text)}
                        placeholder="Escreva ou cole o texto. Use negrito, itálico, cores e marca-texto para orientar a leitura."
                        onNotify={notify}
                        onChange={(richHtml, plainText) => {
                          setEditorError("")
                          setEditor((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  blocks: prev.blocks.map((v) =>
                                    v.id === b.id
                                      ? {
                                          ...v,
                                          richText: richHtml,
                                          text: plainText,
                                        }
                                      : v,
                                  ),
                                }
                              : null,
                          )
                        }}
                        onSplitAtCursor={(beforeHtml, afterHtml) => {
                          setEditor((prev) => {
                            if (!prev) return null
                            const nextCode = generateNextBlockCode(prev.blocks)
                            const idx = prev.blocks.findIndex(
                              (v) => v.id === b.id,
                            )
                            if (idx < 0) return prev
                            const updatedCurrent: Block = {
                              ...prev.blocks[idx],
                              richText: beforeHtml,
                              text: htmlToPlainText(beforeHtml),
                            }
                            const newSegment: Block = {
                              id: crypto.randomUUID(),
                              code: nextCode,
                              marker: b.marker
                                ? `${b.marker} · 2`
                                : `Segmento ${prev.blocks.length + 1}`,
                              title: `${b.title.trim() || "Bloco"} · Cont.`,
                              type: b.type,
                              tone: b.tone,
                              toneHint: b.toneHint,
                              richText: afterHtml,
                              text: htmlToPlainText(afterHtml),
                            }
                            const nextBlocks = [...prev.blocks]
                            nextBlocks.splice(idx, 1, updatedCurrent, newSegment)
                            return { ...prev, blocks: nextBlocks }
                          })
                          notify("Bloco dividido na posição do cursor.")
                        }}
                        onSplitParagraphs={() => {
                          const parts = splitRichHtmlByParagraphs(
                            b.richText ?? plainTextToHtml(b.text),
                          )
                          if (parts.length <= 1) return
                          setEditor((prev) => {
                            if (!prev) return null
                            const idx = prev.blocks.findIndex(
                              (v) => v.id === b.id,
                            )
                            if (idx < 0) return prev
                            const pool = [...prev.blocks]
                            const segments: Block[] = parts.map(
                              (partHtml, partIdx) => {
                                if (partIdx === 0) {
                                  return {
                                    ...prev.blocks[idx],
                                    richText: partHtml,
                                    text: htmlToPlainText(partHtml),
                                  }
                                }
                                const nextCode = generateNextBlockCode(pool)
                                const seg: Block = {
                                  id: crypto.randomUUID(),
                                  code: nextCode,
                                  marker: b.marker
                                    ? `${b.marker} · ${partIdx + 1}`
                                    : `Parágrafo ${partIdx + 1}`,
                                  title: `${b.title.trim() || "Bloco"} (${partIdx + 1})`,
                                  type: b.type,
                                  tone: b.tone,
                                  toneHint: b.toneHint,
                                  richText: partHtml,
                                  text: htmlToPlainText(partHtml),
                                }
                                pool.push(seg)
                                return seg
                              },
                            )
                            const nextBlocks = [...prev.blocks]
                            nextBlocks.splice(idx, 1, ...segments)
                            return { ...prev, blocks: nextBlocks }
                          })
                          notify(
                            `Bloco segmentado em ${parts.length} blocos independentes.`,
                          )
                        }}
                      />
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  className="button full-width add-block"
                  onClick={() =>
                    setEditor({
                      ...editor,
                      blocks: [
                        ...editor.blocks,
                        {
                          id: crypto.randomUUID(),
                          code: generateNextBlockCode(editor.blocks),
                          marker: `Segmento ${editor.blocks.length + 1}`,
                          title: `Bloco ${editor.blocks.length + 1}`,
                          type: "CABEÇA",
                          tone: "serio",
                          text: "",
                          richText: "",
                        },
                      ],
                    })
                  }
                >
                  <Icon name="plus" size={16} />
                  Adicionar bloco
                </button>
              </div>
              <div className="modal-footer">
                <span>
                  <Icon name="lock" size={13} /> Salvamento neste navegador
                </span>
                <button
                  type="button"
                  className="button"
                  onClick={() => setEditor(null)}
                >
                  Cancelar
                </button>
                <button className="button dark" type="submit">
                  Salvar roteiro
                  <Icon name="check" size={16} />
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {viewingId &&
        (() => {
          const targetScript = scripts.find((s) => s.id === viewingId)
          if (!targetScript) return null
          return (
            <ScriptViewerModal
              script={targetScript}
              locked={locked && targetScript.id === script?.id}
              onClose={() => setViewingId(null)}
              onEdit={(s) => edit(s)}
              onOpenInConsole={(id, targetBlockIndex = 0) => {
                setViewingId(null)
                chooseScript(id, targetBlockIndex)
                changePage("console")
              }}
            />
          )
        })()}
      {settings && (
        <div className="modal-backdrop">
          <section
            className="modal settings-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
          >
            <div className="modal-header">
              <h2 id="settings-title">Preferências de leitura</h2>
              <button
                className="close-button"
                aria-label="Fechar preferências"
                onClick={() => setSettings(false)}
              >
                ×
              </button>
            </div>
            <div className="settings-body">
              <label>
                Tamanho do texto <strong>{fontSize}px</strong>
                <input
                  type="range"
                  min="24"
                  max="52"
                  value={fontSize}
                  onChange={(e) => updateFontSize(Number(e.target.value))}
                />
              </label>
              <label>
                Velocidade de rolagem <strong>{speed}px/s</strong>
                <input
                  type="range"
                  min="10"
                  max="90"
                  value={speed}
                  onChange={(e) => updateSpeed(Number(e.target.value))}
                />
              </label>
              <label>
                Espaçamento entre linhas <strong>{lineSpacing.toFixed(2)}</strong>
                <input
                  type="range"
                  min="1.2"
                  max="2.2"
                  step="0.05"
                  value={lineSpacing}
                  onChange={(e) => updateLineSpacing(Number(e.target.value))}
                />
              </label>
              <label>
                Contraste
                <select
                  value={contrast}
                  onChange={(e) => updateContrast(e.target.value as Contrast)}
                >
                  <option value="normal">Normal</option>
                  <option value="branco">Alto contraste · texto branco</option>
                  <option value="amarelo">Alto contraste · texto amarelo</option>
                </select>
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={guideOn}
                  onChange={(e) => updateGuideOn(e.target.checked)}
                />
                Marcador visual (linha de guia)
              </label>
              <label>
                Posição do marcador <strong>{guidePos}%</strong>
                <input
                  type="range"
                  min="20"
                  max="65"
                  value={guidePos}
                  disabled={!guideOn}
                  onChange={(e) => updateGuidePos(Number(e.target.value))}
                />
              </label>
              <label>
                Opacidade do marcador <strong>{guideOpacity}%</strong>
                <input
                  type="range"
                  min="15"
                  max="100"
                  value={guideOpacity}
                  disabled={!guideOn}
                  onChange={(e) => updateGuideOpacity(Number(e.target.value))}
                />
              </label>
              <label>
                Alertas de mudança de tom
                <select
                  value={alertMode}
                  onChange={(e) => updateAlertMode(e.target.value as AlertMode)}
                >
                  <option value="completo">Completo (aviso e dica)</option>
                  <option value="cor">Só cor</option>
                  <option value="off">Desligado</option>
                </select>
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={mirrorX}
                  onChange={(e) => updateMirrorX(e.target.checked)}
                />
                Espelhamento horizontal
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={mirrorY}
                  onChange={(e) => updateMirrorY(e.target.checked)}
                />
                Espelhamento vertical
              </label>
              <p className="settings-caption">
                Ajustes aplicados à sessão atual e sincronizados com a saída do
                apresentador. Confira a orientação no vidro antes de iniciar.
              </p>
            </div>
            <div className="modal-footer">
              <button
                className="button"
                onClick={() => {
                  updateFontSize(defaultPrefs.fontSize)
                  updateSpeed(defaultPrefs.speed)
                  updateLineSpacing(defaultPrefs.lineSpacing)
                  updateContrast(defaultPrefs.contrast)
                  updateGuideOn(defaultPrefs.guideOn)
                  updateGuidePos(defaultPrefs.guidePos)
                  updateGuideOpacity(defaultPrefs.guideOpacity)
                  updateAlertMode(defaultPrefs.alertMode)
                  updateMirrorX(false)
                  updateMirrorY(false)
                }}
              >
                Restaurar padrão
              </button>
              <button
                className="button dark"
                onClick={() => setSettings(false)}
              >
                Concluir
              </button>
            </div>
          </section>
        </div>
      )}
      {deleteId && (
        <div className="modal-backdrop">
          <section
            className="modal settings-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-title"
          >
            <div className="modal-header">
              <h2 id="delete-title">Excluir este roteiro?</h2>
              <button
                className="close-button"
                aria-label="Cancelar exclusão"
                onClick={() => setDeleteId(null)}
              >
                ×
              </button>
            </div>
            <div className="settings-body">
              <p>
                “{scripts.find((s) => s.id === deleteId)?.title}” será removido
                deste navegador. Essa ação não pode ser desfeita.
              </p>
            </div>
            <div className="modal-footer">
              <button className="button" onClick={() => setDeleteId(null)}>
                Cancelar
              </button>
              <button
                className="button danger"
                onClick={() => {
                  if (locked && deleteId === script?.id) {
                    setDeleteId(null)
                    notify("Destrave o roteiro ativo antes de excluir.")
                    return
                  }
                  const next = scripts.filter((s) => s.id !== deleteId)
                  const nextId =
                    scriptId === deleteId || !next.some((s) => s.id === scriptId)
                      ? (next[0]?.id ?? "")
                      : scriptId
                  setScripts(next)
                  if (nextId !== scriptId) {
                    chooseScript(nextId)
                  }
                  broadcastState({ scripts: next, scriptId: nextId })
                  setDeleteId(null)
                  notify("Roteiro excluído.")
                }}
              >
                Excluir roteiro
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
