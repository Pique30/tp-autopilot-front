import {
  initialScripts,
  toneOrder,
  type Block,
  type Script,
  type Tone,
} from "./data"
import {
  htmlToPlainText,
  plainTextToHtml,
  sanitizeRichHtml,
} from "./richText"

const SCRIPTS_STORAGE_KEY = "tp-autopilot-scripts-v3"
const LEGACY_SCRIPTS_STORAGE_KEY = "tp-autopilot-scripts-v2"

function inferTone(type: string, tone: unknown): Tone {
  if (typeof tone === "string" && toneOrder.includes(tone as Tone)) {
    return tone as Tone
  }
  if (type === "PLANTÃO") return "urgente"
  if (type === "SERVIÇO") return "servico"
  return "serio"
}

export function sanitizeBlockCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20)
}

export function generateNextBlockCode(
  blocks: ReadonlyArray<Pick<Block, "code">>,
  prefix = "BL",
): string {
  const used = new Set(blocks.map((b) => b.code.toUpperCase()))
  let index = blocks.length + 1
  while (used.has(`${prefix}-${String(index).padStart(2, "0")}`)) {
    index += 1
  }
  return `${prefix}-${String(index).padStart(2, "0")}`
}

export function normalizeScript(script: Script): Script {
  const seenIds = new Set<string>()
  const seenCodes = new Set<string>()

  const blocks: Block[] = script.blocks.map((rawBlock, index) => {
    const id =
      typeof rawBlock.id === "string" &&
      rawBlock.id.trim() &&
      !seenIds.has(rawBlock.id)
        ? rawBlock.id
        : crypto.randomUUID()
    seenIds.add(id)

    const baseCode =
      typeof rawBlock.code === "string" && sanitizeBlockCode(rawBlock.code)
        ? sanitizeBlockCode(rawBlock.code)
        : `BL-${String(index + 1).padStart(2, "0")}`
    let code = baseCode
    let suffix = 2
    while (seenCodes.has(code)) {
      code = `${baseCode.slice(0, 16)}-${suffix}`
      suffix += 1
    }
    seenCodes.add(code)

    const rawRich =
      typeof rawBlock.richText === "string" && rawBlock.richText.trim()
        ? sanitizeRichHtml(rawBlock.richText)
        : plainTextToHtml(typeof rawBlock.text === "string" ? rawBlock.text : "")
    const plain = rawRich
      ? htmlToPlainText(rawRich)
      : typeof rawBlock.text === "string"
        ? rawBlock.text
        : ""

    return {
      ...rawBlock,
      id,
      code,
      marker:
        typeof rawBlock.marker === "string" && rawBlock.marker.trim()
          ? rawBlock.marker.trim()
          : undefined,
      tone: inferTone(rawBlock.type, rawBlock.tone),
      text: plain,
      richText: rawRich || plainTextToHtml(plain),
    }
  })

  return {
    ...script,
    blocks,
  }
}

function isValidRawScript(item: unknown): item is Script {
  if (!item || typeof item !== "object") return false
  const s = item as Record<string, unknown>
  return (
    typeof s.id === "string" &&
    typeof s.title === "string" &&
    typeof s.presenter === "string" &&
    Array.isArray(s.blocks) &&
    s.blocks.length > 0 &&
    s.blocks.every(
      (b: unknown) =>
        b !== null &&
        typeof b === "object" &&
        typeof (b as Record<string, unknown>).id === "string" &&
        typeof (b as Record<string, unknown>).title === "string" &&
        typeof (b as Record<string, unknown>).type === "string" &&
        typeof (b as Record<string, unknown>).text === "string",
    )
  )
}

export function loadScripts(): Script[] {
  try {
    const rawV3 = localStorage.getItem(SCRIPTS_STORAGE_KEY)
    if (rawV3 !== null) {
      const parsed: unknown = JSON.parse(rawV3)
      if (Array.isArray(parsed) && parsed.every(isValidRawScript)) {
        return parsed.map(normalizeScript)
      }
    }

    const rawV2 = localStorage.getItem(LEGACY_SCRIPTS_STORAGE_KEY)
    if (rawV2 !== null) {
      const parsed: unknown = JSON.parse(rawV2)
      if (
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        parsed.every(isValidRawScript)
      ) {
        return parsed.map(normalizeScript)
      }
    }
  } catch {
    /* Armazenamento indisponível não impede a operação local. */
  }
  return initialScripts.map(normalizeScript)
}

export function saveScripts(scripts: Script[]): boolean {
  try {
    localStorage.setItem(SCRIPTS_STORAGE_KEY, JSON.stringify(scripts))
    return true
  } catch {
    return false
  }
}

export function cloneScriptWithFreshIds(source: Script): Script {
  const copy = structuredClone(source)
  copy.id = crypto.randomUUID()
  copy.title = `${source.title} · Cópia`
  copy.updated = "Duplicado agora"
  copy.blocks = copy.blocks.map((b) => ({
    ...b,
    id: crypto.randomUUID(),
  }))
  return normalizeScript(copy)
}

export function getDemoScripts(): Script[] {
  return initialScripts.map(normalizeScript)
}
