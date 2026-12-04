import type { Script } from "./data"
import { htmlToPlainText, plainTextToHtml } from "./richText"

export type MicStatus =
  | "idle"
  | "requesting"
  | "active"
  | "denied"
  | "disconnected"
  | "muted"
  | "no-signal"
  | "unsupported"
  | "error"

export type SttStatus =
  | "idle"
  | "listening"
  | "paused-manual"
  | "unsupported"
  | "error"

export interface SpeechRecognitionAlternativeLike {
  transcript: string
  confidence: number
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean
  length: number
  [index: number]: SpeechRecognitionAlternativeLike
}

export interface SpeechRecognitionResultEventLike extends Event {
  resultIndex: number
  results: {
    length: number
    [index: number]: SpeechRecognitionResultLike
  }
}

export interface SpeechRecognitionErrorEventLike extends Event {
  error: string
  message?: string
}

export interface SpeechRecognitionLike extends EventTarget {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onstart: ((this: SpeechRecognitionLike, ev: Event) => unknown) | null
  onend: ((this: SpeechRecognitionLike, ev: Event) => unknown) | null
  onerror:
    | ((this: SpeechRecognitionLike, ev: SpeechRecognitionErrorEventLike) => unknown)
    | null
  onresult:
    | ((this: SpeechRecognitionLike, ev: SpeechRecognitionResultEventLike) => unknown)
    | null
  start: () => void
  stop: () => void
  abort: () => void
}

export type SpeechRecognitionCtorLike = new () => SpeechRecognitionLike

export function getSpeechRecognitionCtor(): SpeechRecognitionCtorLike | null {
  if (typeof window === "undefined") return null
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtorLike
    webkitSpeechRecognition?: SpeechRecognitionCtorLike
  }
  return win.SpeechRecognition || win.webkitSpeechRecognition || null
}

export type WordDomToken = {
  raw: string
  word: string
  node: Text
  startOffset: number
  endOffset: number
}

const PT_NUMBER_MAP: Record<string, string> = {
  zero: "0",
  um: "1",
  uma: "1",
  dois: "2",
  duas: "2",
  tres: "3",
  quatro: "4",
  cinco: "5",
  seis: "6",
  sete: "7",
  oito: "8",
  nove: "9",
  dez: "10",
  onze: "11",
  doze: "12",
  treze: "13",
  quatorze: "14",
  catorze: "14",
  quinze: "15",
  dezesseis: "16",
  dezessete: "17",
  dezoito: "18",
  dezenove: "19",
  vinte: "20",
  trinta: "30",
  quarenta: "40",
  cinquenta: "50",
  sessenta: "60",
  setenta: "70",
  oitenta: "80",
  noventa: "90",
  cem: "100",
  cento: "100",
}

const SINGLE_WORD_STOPWORDS = new Set([
  "para",
  "como",
  "esta",
  "este",
  "essa",
  "esse",
  "isso",
  "mais",
  "muito",
  "pelo",
  "pela",
  "pelos",
  "pelas",
  "uma",
  "umas",
  "uns",
  "nao",
  "sim",
  "que",
  "dos",
  "das",
  "nos",
  "nas",
  "por",
  "sua",
  "seu",
  "seus",
  "suas",
  "entre",
  "sobre",
  "aqui",
  "onde",
  "toda",
  "todo",
  "todos",
  "todas",
  "tambem",
  "ainda",
  "agora",
  "entao",
  "voce",
])

/** Normaliza palavra em português removendo acentos, pontuação e equivalências numéricas. */
export function normalizeSpeechWord(raw: string): string {
  const clean = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
  return PT_NUMBER_MAP[clean] ?? clean
}

export function tokenizeSpeechTranscript(transcript: string): string[] {
  if (!transcript.trim()) return []
  return transcript
    .trim()
    .split(/[\s\-–—/]+/)
    .map(normalizeSpeechWord)
    .filter(Boolean)
}

/**
 * Similaridade lexical simples (0..1) com tolerância a pequenas variações morfológicas
 * ou ruídos comuns de STT em português (plurais, finais verbais, 1-2 trocas de letras).
 */
export function wordSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const minLen = Math.min(a.length, b.length)
  const maxLen = Math.max(a.length, b.length)
  if (minLen < 3 || maxLen - minLen > 2) return 0

  // Levenshtein limitado para tolerar ruído leve de transcrição em palavras médias/longas
  if (maxLen >= 4) {
    const dp = new Array<number>(b.length + 1)
    for (let j = 0; j <= b.length; j++) dp[j] = j
    for (let i = 1; i <= a.length; i++) {
      let prev = dp[0]
      dp[0] = i
      for (let j = 1; j <= b.length; j++) {
        const temp = dp[j]
        const cost = a[i - 1] === b[j - 1] ? 0 : 1
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
        prev = temp
      }
    }
    const dist = dp[b.length]
    if (dist === 1 && maxLen >= 4) return 0.86
    if (dist === 2 && maxLen >= 7) return 0.74
  }
  return 0
}

/**
 * Extrai os tokens de palavras faladas apenas dos parágrafos <p> renderizados
 * dentro de `.reading-text` (ignorando cabeçalhos não falados, dicas e divisores).
 */
export function extractParagraphWordTokens(
  readingTextContainer: HTMLElement,
): WordDomToken[] {
  const tokens: WordDomToken[] = []
  const paragraphs = readingTextContainer.querySelectorAll("p")

  paragraphs.forEach((paragraph) => {
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    let current = walker.nextNode()
    while (current) {
      const textNode = current as Text
      const value = textNode.nodeValue ?? ""
      const wordRegex = /[^\s\-–—/]+/g
      let match: RegExpExecArray | null
      while ((match = wordRegex.exec(value)) !== null) {
        const raw = match[0]
        const word = normalizeSpeechWord(raw)
        if (!word) continue
        tokens.push({
          raw,
          word,
          node: textNode,
          startOffset: match.index,
          endOffset: match.index + raw.length,
        })
      }
      current = walker.nextNode()
    }
  })

  return tokens
}

/**
 * Retorna a coordenada Y lógica (não espelhada) do centro da palavra
 * relativa ao topo do container `.reading-text`.
 */
export function getWordRelativeCenterY(
  readingTextContainer: HTMLElement,
  token: WordDomToken,
): number | null {
  try {
    const range = document.createRange()
    range.setStart(token.node, token.startOffset)
    range.setEnd(token.node, token.endOffset)
    const wordRect = range.getBoundingClientRect()
    const containerRect = readingTextContainer.getBoundingClientRect()
    range.detach?.()

    if (!containerRect.height && !readingTextContainer.offsetHeight) return null
    const wordCenter = wordRect.top + wordRect.height / 2
    if (readingTextContainer.classList.contains("mirror-y")) {
      return Math.max(0, containerRect.bottom - wordCenter)
    }
    return Math.max(0, wordCenter - containerRect.top)
  } catch {
    return null
  }
}

/** Estima o índice de palavra mais próximo da posição atual sob a Eye-Line. */
export function estimateCursorFromAnchorFrac(
  readingTextContainer: HTMLElement,
  tokens: WordDomToken[],
  anchorFrac: number | null,
): number {
  if (tokens.length === 0 || anchorFrac === null || anchorFrac <= 0) return 0
  const height = readingTextContainer.offsetHeight
  if (!height) return 0
  const targetY = Math.max(0, Math.min(height, anchorFrac * height))

  let bestIndex = 0
  let bestDist = Infinity
  for (let i = 0; i < tokens.length; i++) {
    const y = getWordRelativeCenterY(readingTextContainer, tokens[i])
    if (y === null) continue
    const dist = Math.abs(y - targetY)
    if (dist < bestDist) {
      bestDist = dist
      bestIndex = i
    }
    if (y > targetY + 40 && i > 0) break
  }
  return bestIndex
}

export type WordMatchResult = {
  index: number
  matchedWords: number
  confidence: number
}

export type LocalWindowEvaluation = {
  match: WordMatchResult | null
  adherenceRatio: number
  spokenCount: number
}

/**
 * Avalia aderência da transcrição recente frente à janela local do roteiro (RF11/RF12/RF13).
 * Tolera pequenos ruídos de STT usando wordSimilarity e calcula razão de aderência.
 */
export function evaluateLocalWindow(
  tokens: WordDomToken[],
  cursor: number,
  transcript: string,
  speechConfidence = 0.85,
  lookBack = 5,
  lookAhead = 45,
): LocalWindowEvaluation {
  if (tokens.length === 0) {
    return { match: null, adherenceRatio: 0, spokenCount: 0 }
  }
  const spoken = tokenizeSpeechTranscript(transcript)
  if (spoken.length === 0) {
    return { match: null, adherenceRatio: 0, spokenCount: 0 }
  }

  const recent = spoken.slice(-10)
  const start = Math.max(0, cursor - lookBack)
  const end = Math.min(tokens.length - 1, cursor + lookAhead)

  // Mede aderência lexical na janela local (quantas palavras recentes batem com o trecho)
  const checkSlice = recent.slice(-8)
  let hitWeight = 0
  let totalWeight = 0
  for (const w of checkSlice) {
    const wWeight = w.length >= 4 ? 1.25 : 0.7
    totalWeight += wWeight
    let bestSim = 0
    for (let t = start; t <= end; t++) {
      const sim = wordSimilarity(tokens[t].word, w)
      if (sim > bestSim) bestSim = sim
      if (bestSim >= 0.99) break
    }
    if (bestSim >= 0.74) {
      hitWeight += wWeight * bestSim
    }
  }
  const adherenceRatio =
    totalWeight > 0 ? Math.min(1, hitWeight / totalWeight) : 0

  const findSeqInRange = (
    rangeStart: number,
    rangeEnd: number,
    requireDistinctive: boolean,
  ): WordMatchResult | null => {
    if (recent.length < 2 || rangeEnd <= rangeStart) return null
    let bestSeq: WordMatchResult | null = null
    for (let sIdx = recent.length - 1; sIdx >= 1; sIdx--) {
      const wPrev = recent[sIdx - 1]
      const wCurr = recent[sIdx]
      for (let t = rangeEnd; t >= rangeStart + 1; t--) {
        const simCurr = wordSimilarity(tokens[t].word, wCurr)
        if (simCurr < 0.76) continue
        const simPrevExact = wordSimilarity(tokens[t - 1].word, wPrev)
        const simPrevSkip =
          t >= 2 && simPrevExact < 0.76
            ? wordSimilarity(tokens[t - 2].word, wPrev)
            : 0
        const simPrev = Math.max(simPrevExact, simPrevSkip * 0.92)
        if (simPrev < 0.76) continue

        const hasTrigram =
          sIdx >= 2 &&
          t >= 2 &&
          wordSimilarity(tokens[t - 2].word, recent[sIdx - 2]) >= 0.76
        const matchedWords = hasTrigram ? 3 : 2
        if (
          requireDistinctive &&
          matchedWords < 3 &&
          !(wPrev.length >= 4 && wCurr.length >= 4)
        ) {
          continue
        }
        const distPenalty = Math.max(0, t - cursor) * 0.005
        const conf = Math.min(
          0.99,
          Math.max(
            0.65,
            speechConfidence * (hasTrigram ? 1 : 0.93) * ((simCurr + simPrev) / 2) -
              distPenalty,
          ),
        )
        if (
          !bestSeq ||
          matchedWords > bestSeq.matchedWords ||
          (matchedWords === bestSeq.matchedWords && t > bestSeq.index)
        ) {
          bestSeq = {
            index: t,
            matchedWords,
            confidence: conf,
          }
        }
      }
      if (bestSeq) return bestSeq
    }
    return null
  }

  // 1) Busca sequência ordenada de 2 ou 3 palavras na janela local
  const localSeq = findSeqInRange(start, end, false)
  if (localSeq) {
    return {
      match: localSeq,
      adherenceRatio: Math.max(adherenceRatio, 0.58),
      spokenCount: recent.length,
    }
  }

  // 2) Recuperação dentro do mesmo bloco caso o locutor tenha pulado um parágrafo inteiro
  if (end < tokens.length - 1 && recent.length >= 2) {
    const recoverySeq = findSeqInRange(
      Math.max(0, end - 1),
      tokens.length - 1,
      true,
    )
    if (recoverySeq) {
      return {
        match: recoverySeq,
        adherenceRatio: Math.max(adherenceRatio, 0.62),
        spokenCount: recent.length,
      }
    }
  }

  // 3) Fallback: palavra única imediata ou substantivo/verbo significativo próximo ao cursor
  const tailWords = recent.slice(-2).reverse()
  for (const w of tailWords) {
    const isContentWord = w.length >= 5 && !SINGLE_WORD_STOPWORDS.has(w)
    const span = isContentWord ? 12 : SINGLE_WORD_STOPWORDS.has(w) ? 2 : 6
    const localEnd = Math.min(tokens.length - 1, cursor + span)
    for (let t = Math.max(0, cursor - 1); t <= localEnd; t++) {
      const sim = wordSimilarity(tokens[t].word, w)
      if (sim >= (w.length >= 5 ? 0.84 : 0.99)) {
        return {
          match: {
            index: t,
            matchedWords: 1,
            confidence: Math.min(0.92, Math.max(0.55, speechConfidence * 0.82 * sim)),
          },
          adherenceRatio,
          spokenCount: recent.length,
        }
      }
    }
  }

  return {
    match: null,
    adherenceRatio,
    spokenCount: recent.length,
  }
}

export function findBestWordMatch(
  tokens: WordDomToken[],
  cursor: number,
  transcript: string,
  speechConfidence = 0.85,
): WordMatchResult | null {
  return evaluateLocalWindow(tokens, cursor, transcript, speechConfidence).match
}

export type BlockSpeechIndex = {
  blockIndex: number
  id: string
  code: string
  marker?: string
  title: string
  words: string[]
}

/** Constrói índice lexical normalizado para todos os blocos do roteiro ativo (RF14). */
export function buildScriptSpeechIndex(script: Script | null): BlockSpeechIndex[] {
  if (!script) return []
  return script.blocks.map((b, blockIndex) => {
    const plain = htmlToPlainText(b.richText || plainTextToHtml(b.text))
    return {
      blockIndex,
      id: b.id,
      code: b.code,
      marker: b.marker,
      title: b.title,
      words: tokenizeSpeechTranscript(plain),
    }
  })
}

export type ContextShiftCandidate = {
  blockIndex: number
  code: string
  marker?: string
  title: string
  wordOffset: number
  contiguousRun: number
  matchedWords: number
  score: number
}

/**
 * Procura correspondência clara em OUTROS blocos lógicos do roteiro (RF14),
 * priorizando o início dos blocos ou sequências contínuas de >= 3 palavras.
 */
export function findContextShiftMatch(
  blocksIndex: BlockSpeechIndex[],
  currentBlockIndex: number,
  transcript: string,
): ContextShiftCandidate | null {
  const spoken = tokenizeSpeechTranscript(transcript).slice(-12)
  if (spoken.length < 3) return null

  let best: ContextShiftCandidate | null = null

  for (const blk of blocksIndex) {
    if (blk.blockIndex === currentBlockIndex || blk.words.length < 3) continue

    let blkBestScore = 0
    let blkBestOffset = 0
    let blkBestRun = 0
    let blkBestMatched = 0

    // Percorre possíveis posições de alinhamento no bloco candidato
    for (let tStart = 0; tStart < blk.words.length - 2; tStart++) {
      // Testa janela iniciando próximo às últimas falas
      for (let sStart = Math.max(0, spoken.length - 8); sStart <= spoken.length - 3; sStart++) {
        if (wordSimilarity(blk.words[tStart], spoken[sStart]) < 0.8) continue

        let matched = 1
        let maxContig = 1
        let curContig = 1
        let sPos = sStart + 1
        let tPos = tStart + 1
        let misses = 0
        let weighted = spoken[sStart].length >= 5 ? 1.3 : 1

        while (sPos < spoken.length && tPos < blk.words.length && misses <= 2) {
          const directSim = wordSimilarity(blk.words[tPos], spoken[sPos])
          if (directSim >= 0.78) {
            matched += 1
            curContig += 1
            if (curContig > maxContig) maxContig = curContig
            weighted += (spoken[sPos].length >= 5 ? 1.35 : 1) * directSim
            sPos += 1
            tPos += 1
            misses = 0
            continue
          }
          // Tolerância a 1 palavra inserida pelo STT ou pulada no texto
          const skipBlockSim =
            tPos + 1 < blk.words.length
              ? wordSimilarity(blk.words[tPos + 1], spoken[sPos])
              : 0
          if (skipBlockSim >= 0.82) {
            matched += 1
            curContig = 1
            weighted += (spoken[sPos].length >= 5 ? 1.2 : 0.9) * skipBlockSim
            tPos += 2
            sPos += 1
            misses += 1
            continue
          }
          curContig = 0
          sPos += 1
          misses += 1
        }

        // Critério forte para evitar saltos por coincidir palavras curtas isoladas
        const strongContiguous = maxContig >= 3 && weighted >= 3.0
        const openingBoost = tStart <= 18 ? 0.65 : 0
        const strongLoose = matched >= 4 && weighted >= 4.4

        if (strongContiguous || strongLoose) {
          const score = weighted + maxContig * 0.8 + openingBoost
          if (score > blkBestScore) {
            blkBestScore = score
            blkBestOffset = Math.min(blk.words.length - 1, Math.max(0, tPos - 1))
            blkBestRun = maxContig
            blkBestMatched = matched
          }
        }
      }
    }

    if (
      blkBestScore > 0 &&
      (!best || blkBestScore > best.score)
    ) {
      best = {
        blockIndex: blk.blockIndex,
        code: blk.code,
        marker: blk.marker,
        title: blk.title,
        wordOffset: blkBestOffset,
        contiguousRun: blkBestRun,
        matchedWords: blkBestMatched,
        score: blkBestScore,
      }
    }
  }

  return best
}

/** Calcula RMS normalizado (0..100) a partir dos samples float do AnalyserNode. */
export function computeMicRmsPercent(samples: Float32Array): {
  level: number
  rms: number
  peak: number
} {
  let sumSq = 0
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i])
    sumSq += v * v
    if (v > peak) peak = v
  }
  const rms = Math.sqrt(sumSq / Math.max(1, samples.length))
  // Ganho logarítmico suave para fala normal (~0.015..0.25 RMS) preencher bem 15..95%
  const scaled = rms <= 0.0015 ? 0 : Math.min(100, Math.round(Math.pow(rms * 6.5, 0.58) * 100))
  return { level: scaled, rms, peak }
}
