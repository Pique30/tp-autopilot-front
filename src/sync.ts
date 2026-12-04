import type { Script } from "./data"

export type Contrast = "normal" | "branco" | "amarelo"
export type AlertMode = "completo" | "cor" | "off"
export type VoiceTrackingMode =
  | "idle"
  | "synced"
  | "improv"
  | "context-shift"

export type SyncedState = {
  scripts: Script[]
  scriptId: string
  blockIndex: number
  running: boolean
  speed: number
  elapsed: number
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
  anchorFrac: number | null
  resetSeq: number
  voiceFollowing?: boolean
  voiceTrackingMode?: VoiceTrackingMode
  voiceContextNote?: string
}

export type SyncMessage =
  | {
      type: "STATE_UPDATE"
      senderId: string
      timestamp: number
      payload: Partial<SyncedState>
    }
  | {
      type: "SCROLL_SYNC"
      senderId: string
      timestamp: number
      scriptId: string
      blockIndex: number
      anchorFrac: number
      running: boolean
    }
  | {
      type: "REQUEST_STATE"
      senderId: string
      timestamp: number
    }
  | {
      type: "PRESENTER_HELLO"
      senderId: string
      timestamp: number
    }
  | {
      type: "PRESENTER_BYE"
      senderId: string
      timestamp: number
    }

const CHANNEL_NAME = "tp-autopilot-sync-v1"
const SNAPSHOT_KEY = "tp-autopilot-sync-snapshot-v1"
const FALLBACK_EVENT_KEY = "tp-autopilot-sync-event-v1"

export const WINDOW_TAB_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`

export function saveSyncSnapshot(state: SyncedState): void {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(state))
  } catch {
    /* Armazenamento indisponível não impede operação local. */
  }
}

export function loadSyncSnapshot(): Partial<SyncedState> | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === "object") {
      return parsed as Partial<SyncedState>
    }
  } catch {
    /* Ignora snapshot corrompido. */
  }
  return null
}

export function createSyncTransport(
  onMessage: (message: SyncMessage) => void,
): {
  send: (message: SyncMessage) => void
  close: () => void
  usingBroadcastChannel: boolean
} {
  let channel: BroadcastChannel | null = null
  const hasBroadcastChannel = typeof BroadcastChannel !== "undefined"

  if (hasBroadcastChannel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME)
      channel.onmessage = (event: MessageEvent<SyncMessage>) => {
        const data = event.data
        if (!data || data.senderId === WINDOW_TAB_ID) return
        onMessage(data)
      }
    } catch {
      channel = null
    }
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== FALLBACK_EVENT_KEY || !event.newValue) return
    try {
      const parsed = JSON.parse(event.newValue) as SyncMessage & {
        nonce?: number
      }
      if (!parsed || parsed.senderId === WINDOW_TAB_ID) return
      onMessage(parsed)
    } catch {
      /* Ignora evento inválido. */
    }
  }

  window.addEventListener("storage", handleStorage)

  const send = (message: SyncMessage) => {
    if (channel) {
      try {
        channel.postMessage(message)
        return
      } catch {
        /* Fallback para storage abaixo caso o canal falhe. */
      }
    }
    try {
      localStorage.setItem(
        FALLBACK_EVENT_KEY,
        JSON.stringify({ ...message, nonce: Math.random() }),
      )
    } catch {
      /* Ignora falha de escrita em storage privado/cheio. */
    }
  }

  const close = () => {
    window.removeEventListener("storage", handleStorage)
    if (channel) {
      try {
        channel.close()
      } catch {
        /* Ignora erro ao fechar canal. */
      }
    }
  }

  return {
    send,
    close,
    usingBroadcastChannel: channel !== null,
  }
}
