export type TextColorKey =
  | "default"
  | "green"
  | "blue"
  | "amber"
  | "red"
  | "purple"

export type HighlightColorKey = "none" | "yellow" | "lime" | "blue" | "coral"

export const TEXT_COLORS: ReadonlyArray<{
  key: TextColorKey
  label: string
  editorHex: string
  prompterHex: string
}> = [
  {
    key: "default",
    label: "Padrão",
    editorHex: "#202923",
    prompterHex: "#e6ebdf",
  },
  {
    key: "green",
    label: "Verde estúdio",
    editorHex: "#3f7322",
    prompterHex: "#c3ed87",
  },
  {
    key: "blue",
    label: "Azul",
    editorHex: "#1d64b8",
    prompterHex: "#6cb8ff",
  },
  {
    key: "amber",
    label: "Âmbar",
    editorHex: "#b85c00",
    prompterHex: "#ffb347",
  },
  {
    key: "red",
    label: "Vermelho",
    editorHex: "#c62828",
    prompterHex: "#ff6b63",
  },
  {
    key: "purple",
    label: "Roxo",
    editorHex: "#6b3fa0",
    prompterHex: "#c59bff",
  },
]

export const HIGHLIGHT_COLORS: ReadonlyArray<{
  key: HighlightColorKey
  label: string
  editorBg: string
  prompterBg: string
}> = [
  {
    key: "none",
    label: "Sem destaque",
    editorBg: "transparent",
    prompterBg: "transparent",
  },
  {
    key: "yellow",
    label: "Amarelo",
    editorBg: "#fef08a",
    prompterBg: "#fde047",
  },
  {
    key: "lime",
    label: "Verde lima",
    editorBg: "#d9f99d",
    prompterBg: "#b7ec6e",
  },
  {
    key: "blue",
    label: "Azul claro",
    editorBg: "#bae6fd",
    prompterBg: "#7dd3fc",
  },
  {
    key: "coral",
    label: "Coral",
    editorBg: "#fecdd3",
    prompterBg: "#fda4af",
  },
]

const VALID_TEXT_COLORS = new Set<string>(
  TEXT_COLORS.filter((c) => c.key !== "default").map((c) => c.key),
)

const VALID_HIGHLIGHTS = new Set<string>(
  HIGHLIGHT_COLORS.filter((h) => h.key !== "none").map((h) => h.key),
)

const ZERO_WIDTH = /\u200B/g

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** Converte texto plano (separado por quebras de linha) em parágrafos HTML seguros. */
export function plainTextToHtml(text: string): string {
  const paragraphs = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!paragraphs.length) return ""
  return paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("")
}

function appendSanitizedInline(
  source: Node,
  targetParent: Node,
  doc: Document,
  preserveZeroWidth: boolean,
): void {
  if (source.nodeType === Node.TEXT_NODE) {
    const raw = source.textContent ?? ""
    const text = preserveZeroWidth ? raw : raw.replace(ZERO_WIDTH, "")
    if (text) targetParent.appendChild(doc.createTextNode(text))
    return
  }
  if (source.nodeType !== Node.ELEMENT_NODE) return

  const el = source as HTMLElement
  const tag = el.tagName.toUpperCase()

  if (tag === "BR") {
    targetParent.appendChild(doc.createElement("br"))
    return
  }

  let wrapper: HTMLElement | null = null

  if (tag === "STRONG" || tag === "B") {
    wrapper = doc.createElement("strong")
  } else if (tag === "EM" || tag === "I") {
    wrapper = doc.createElement("em")
  } else if (tag === "SPAN") {
    const color = el.dataset.color
    if (color && VALID_TEXT_COLORS.has(color)) {
      const span = doc.createElement("span")
      span.dataset.color = color
      wrapper = span
    }
  } else if (tag === "MARK") {
    const hl = el.dataset.highlight || "yellow"
    if (VALID_HIGHLIGHTS.has(hl)) {
      const mark = doc.createElement("mark")
      mark.dataset.highlight = hl
      wrapper = mark
    }
  }

  const dest = wrapper ?? targetParent
  for (const child of Array.from(el.childNodes)) {
    appendSanitizedInline(child, dest, doc, preserveZeroWidth)
  }

  if (wrapper && wrapper.childNodes.length > 0) {
    targetParent.appendChild(wrapper)
  }
}

/**
 * Sanitiza HTML rico permitindo apenas parágrafos (`p`, `br`) e formatação inline
 * (`strong`, `em`, `span[data-color]`, `mark[data-highlight]`).
 */
export function sanitizeRichHtml(
  html: string,
  options?: { preserveZeroWidth?: boolean },
): string {
  const preserveZeroWidth = options?.preserveZeroWidth === true
  if (!html || !html.trim()) return ""

  const parser = new DOMParser()
  const parsed = parser.parseFromString(html, "text/html")
  const outDoc = document.implementation.createHTMLDocument("")
  const container = outDoc.createElement("div")

  let inlineParagraph: HTMLParagraphElement | null = null
  const flushInlineParagraph = () => {
    if (inlineParagraph && inlineParagraph.childNodes.length > 0) {
      container.appendChild(inlineParagraph)
    }
    inlineParagraph = null
  }

  const processNode = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = node.textContent ?? ""
      const text = preserveZeroWidth ? raw : raw.replace(ZERO_WIDTH, "")
      if (!text.trim() && !inlineParagraph) return
      if (!inlineParagraph) inlineParagraph = outDoc.createElement("p")
      inlineParagraph.appendChild(outDoc.createTextNode(text))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return

    const el = node as HTMLElement
    const tag = el.tagName.toUpperCase()
    const isBlock = tag === "P" || tag === "DIV" || tag === "LI" || /^H[1-6]$/.test(tag)

    if (isBlock) {
      flushInlineParagraph()
      const hasNestedBlock = Array.from(el.children).some((c) =>
        ["P", "DIV", "LI"].includes(c.tagName.toUpperCase()),
      )
      if (hasNestedBlock) {
        for (const child of Array.from(el.childNodes)) {
          processNode(child)
        }
        flushInlineParagraph()
        return
      }
      const p = outDoc.createElement("p")
      for (const child of Array.from(el.childNodes)) {
        appendSanitizedInline(child, p, outDoc, preserveZeroWidth)
      }
      if (p.textContent?.replace(ZERO_WIDTH, "").trim() || (preserveZeroWidth && p.textContent?.includes("\u200B"))) {
        container.appendChild(p)
      }
      return
    }

    if (!inlineParagraph) inlineParagraph = outDoc.createElement("p")
    appendSanitizedInline(el, inlineParagraph, outDoc, preserveZeroWidth)
  }

  for (const child of Array.from(parsed.body.childNodes)) {
    processNode(child)
  }
  flushInlineParagraph()

  return container.innerHTML
}

/** Extrai texto plano limpo a partir do HTML rico (para contagem de palavras, duração e exportação). */
export function htmlToPlainText(html: string): string {
  if (!html || !html.trim()) return ""
  const parser = new DOMParser()
  const doc = parser.parseFromString(html, "text/html")
  const blocks = Array.from(doc.body.querySelectorAll("p, div, li"))
  if (blocks.length > 0) {
    const lines = blocks
      .map((b) => (b.textContent ?? "").replace(ZERO_WIDTH, "").trim())
      .filter(Boolean)
    if (lines.length > 0) return lines.join("\n\n")
  }
  return (doc.body.textContent ?? "").replace(ZERO_WIDTH, "").trim()
}

/** Divide um bloco de HTML rico em uma lista de parágrafos HTML (innerHTML ou `<p>...</p>`). */
export function splitRichHtmlByParagraphs(html: string): string[] {
  const clean = sanitizeRichHtml(html)
  if (!clean) return []
  const parser = new DOMParser()
  const doc = parser.parseFromString(clean, "text/html")
  const paragraphs = Array.from(doc.body.children)
    .map((el) => el.outerHTML)
    .filter((item) => htmlToPlainText(item).trim().length > 0)
  if (paragraphs.length > 0) return paragraphs
  const fallback = htmlToPlainText(clean)
  return fallback ? [plainTextToHtml(fallback)] : []
}

/** Retorna os parágrafos internos (innerHTML de cada `<p>`) para renderização no teleprompter e visualizador. */
export function getParagraphInnerHtmlList(
  richText: string | undefined,
  plainText: string,
): string[] {
  const source = richText && richText.trim() ? sanitizeRichHtml(richText) : plainTextToHtml(plainText)
  if (!source) return []
  const parser = new DOMParser()
  const doc = parser.parseFromString(source, "text/html")
  const paragraphs = Array.from(doc.body.children)
    .filter((el) => (el.textContent ?? "").replace(ZERO_WIDTH, "").trim().length > 0)
    .map((el) => el.innerHTML)
  if (paragraphs.length > 0) return paragraphs
  return plainText
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(escapeHtml)
}

/**
 * Divide o conteúdo de um `contentEditable` exatamente na posição atual do cursor.
 * Retorna `[beforeHtml, afterHtml]` ou `null` se o cursor não estiver dentro do elemento
 * ou se uma das metades ficar vazia.
 */
export function splitEditorAtCursor(
  container: HTMLElement,
): [string, string] | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!container.contains(range.startContainer)) return null

  const beforeRange = document.createRange()
  beforeRange.selectNodeContents(container)
  beforeRange.setEnd(range.startContainer, range.startOffset)

  const afterRange = document.createRange()
  afterRange.selectNodeContents(container)
  afterRange.setStart(range.endContainer, range.endOffset)

  const beforeDiv = document.createElement("div")
  beforeDiv.appendChild(beforeRange.cloneContents())
  const afterDiv = document.createElement("div")
  afterDiv.appendChild(afterRange.cloneContents())

  const beforeHtml = sanitizeRichHtml(beforeDiv.innerHTML)
  const afterHtml = sanitizeRichHtml(afterDiv.innerHTML)

  if (!htmlToPlainText(beforeHtml).trim() || !htmlToPlainText(afterHtml).trim()) {
    return null
  }
  return [beforeHtml, afterHtml]
}
