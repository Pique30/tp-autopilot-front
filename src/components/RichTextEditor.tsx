import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
} from "react"
import Icon from "../Icon"
import {
  HIGHLIGHT_COLORS,
  TEXT_COLORS,
  htmlToPlainText,
  plainTextToHtml,
  sanitizeRichHtml,
  splitEditorAtCursor,
  splitRichHtmlByParagraphs,
  type HighlightColorKey,
  type TextColorKey,
} from "../richText"

type RichTextEditorProps = {
  blockId: string
  value: string
  placeholder?: string
  invalid?: boolean
  onChange: (richHtml: string, plainText: string) => void
  onSplitAtCursor: (beforeHtml: string, afterHtml: string) => void
  onSplitParagraphs: () => void
  onNotify?: (message: string) => void
}

type ActiveFormats = {
  bold: boolean
  italic: boolean
  color: TextColorKey
  highlight: HighlightColorKey
}

const DEFAULT_FORMATS: ActiveFormats = {
  bold: false,
  italic: false,
  color: "default",
  highlight: "none",
}

function findAncestor(
  node: Node | null,
  boundary: HTMLElement,
  predicate: (el: HTMLElement) => boolean,
): HTMLElement | null {
  let current: Node | null = node
  while (current && current !== boundary) {
    if (current.nodeType === Node.ELEMENT_NODE) {
      const el = current as HTMLElement
      if (predicate(el)) return el
    }
    current = current.parentNode
  }
  return null
}

function unwrapMatchingInNode(
  root: Node,
  predicate: (el: HTMLElement) => boolean,
): void {
  const children = Array.from(root.childNodes)
  for (const child of children) {
    unwrapMatchingInNode(child, predicate)
    if (child.nodeType === Node.ELEMENT_NODE && predicate(child as HTMLElement)) {
      const parent = child.parentNode
      if (!parent) continue
      while (child.firstChild) {
        parent.insertBefore(child.firstChild, child)
      }
      parent.removeChild(child)
    }
  }
}

function wrapInlineNodes(
  fragment: DocumentFragment,
  createWrapper: () => HTMLElement,
): Node[] {
  const inserted: Node[] = []
  const hasBlock = Array.from(fragment.childNodes).some(
    (n) =>
      n.nodeType === Node.ELEMENT_NODE &&
      ["P", "DIV", "LI"].includes((n as HTMLElement).tagName.toUpperCase()),
  )

  if (!hasBlock) {
    const wrapper = createWrapper()
    while (fragment.firstChild) {
      wrapper.appendChild(fragment.firstChild)
    }
    if (wrapper.childNodes.length > 0) {
      fragment.appendChild(wrapper)
      inserted.push(wrapper)
    }
    return inserted
  }

  const children = Array.from(fragment.childNodes)
  for (const child of children) {
    if (
      child.nodeType === Node.ELEMENT_NODE &&
      ["P", "DIV", "LI"].includes((child as HTMLElement).tagName.toUpperCase())
    ) {
      const blockEl = child as HTMLElement
      if (!blockEl.textContent?.trim()) continue
      const wrapper = createWrapper()
      while (blockEl.firstChild) {
        wrapper.appendChild(blockEl.firstChild)
      }
      blockEl.appendChild(wrapper)
      inserted.push(wrapper)
    } else if (child.textContent?.trim() || child.nodeType === Node.ELEMENT_NODE) {
      const wrapper = createWrapper()
      fragment.insertBefore(wrapper, child)
      wrapper.appendChild(child)
      inserted.push(wrapper)
    }
  }
  return inserted
}

export default function RichTextEditor({
  blockId,
  value,
  placeholder = "Escreva o texto do bloco...",
  invalid = false,
  onChange,
  onSplitAtCursor,
  onSplitParagraphs,
  onNotify,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null)
  const lastSyncedHtml = useRef<string>("")
  const [formats, setFormats] = useState<ActiveFormats>(DEFAULT_FORMATS)
  const [openMenu, setOpenMenu] = useState<"color" | "highlight" | null>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)

  // Inicializa ou sincroniza quando o valor muda externamente (ex.: divisão de blocos).
  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    if (value !== lastSyncedHtml.current) {
      el.innerHTML = value
      lastSyncedHtml.current = value
    }
  }, [value, blockId])

  useEffect(() => {
    if (!openMenu) return
    const handleOutside = (e: MouseEvent) => {
      if (
        toolbarRef.current &&
        e.target instanceof Node &&
        !toolbarRef.current.contains(e.target)
      ) {
        setOpenMenu(null)
      }
    }
    document.addEventListener("mousedown", handleOutside)
    return () => document.removeEventListener("mousedown", handleOutside)
  }, [openMenu])

  const syncFromDom = useCallback(() => {
    const el = editorRef.current
    if (!el) return
    const sanitized = sanitizeRichHtml(el.innerHTML)
    lastSyncedHtml.current = sanitized
    onChange(sanitized, htmlToPlainText(sanitized))
  }, [onChange])

  const refreshFormats = useCallback(() => {
    const el = editorRef.current
    if (!el) return
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
      setFormats(DEFAULT_FORMATS)
      return
    }
    const anchor = sel.anchorNode
    const bold = Boolean(
      findAncestor(
        anchor,
        el,
        (node) => node.tagName === "STRONG" || node.tagName === "B",
      ),
    )
    const italic = Boolean(
      findAncestor(
        anchor,
        el,
        (node) => node.tagName === "EM" || node.tagName === "I",
      ),
    )
    const colorEl = findAncestor(
      anchor,
      el,
      (node) => node.tagName === "SPAN" && Boolean(node.dataset.color),
    )
    const hlEl = findAncestor(
      anchor,
      el,
      (node) => node.tagName === "MARK" && Boolean(node.dataset.highlight),
    )
    setFormats({
      bold,
      italic,
      color: (colorEl?.dataset.color as TextColorKey) || "default",
      highlight: (hlEl?.dataset.highlight as HighlightColorKey) || "none",
    })
  }, [])

  useEffect(() => {
    const onSelectionChange = () => refreshFormats()
    document.addEventListener("selectionchange", onSelectionChange)
    return () => document.removeEventListener("selectionchange", onSelectionChange)
  }, [refreshFormats])

  const ensureSelectionInside = (): Selection | null => {
    const el = editorRef.current
    if (!el) return null
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !el.contains(sel.getRangeAt(0).startContainer)) {
      el.focus()
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      sel?.removeAllRanges()
      sel?.addRange(range)
    }
    return window.getSelection()
  }

  const toggleCommand = (command: "bold" | "italic") => {
    const el = editorRef.current
    if (!el) return
    el.focus()
    document.execCommand(command, false)
    syncFromDom()
    refreshFormats()
  }

  const applyInlineStyle = (
    kind: "color" | "highlight",
    styleValue: string,
  ) => {
    const el = editorRef.current
    if (!el) return
    const sel = ensureSelectionInside()
    if (!sel || sel.rangeCount === 0) return

    const range = sel.getRangeAt(0)
    const isTarget = (node: HTMLElement) =>
      kind === "color"
        ? node.tagName === "SPAN" && Boolean(node.dataset.color)
        : node.tagName === "MARK" && Boolean(node.dataset.highlight)
    const isReset =
      (kind === "color" && styleValue === "default") ||
      (kind === "highlight" && styleValue === "none")
    const createWrapper = () => {
      if (kind === "color") {
        const span = document.createElement("span")
        span.dataset.color = styleValue
        return span
      }
      const mark = document.createElement("mark")
      mark.dataset.highlight = styleValue
      return mark
    }

    if (range.collapsed) {
      const ancestor = findAncestor(range.startContainer, el, isTarget)
      if (ancestor && isReset) {
        const parent = ancestor.parentNode
        if (parent) {
          const textMarker = document.createTextNode("")
          parent.insertBefore(textMarker, ancestor)
          while (ancestor.firstChild) {
            parent.insertBefore(ancestor.firstChild, ancestor)
          }
          parent.removeChild(ancestor)
          const nextRange = document.createRange()
          nextRange.selectNodeContents(parent)
          nextRange.collapse(false)
          sel.removeAllRanges()
          sel.addRange(nextRange)
          syncFromDom()
          refreshFormats()
        }
        return
      }
      if (!isReset) {
        const wrapper = createWrapper()
        const zw = document.createTextNode("\u200B")
        wrapper.appendChild(zw)
        if (ancestor) {
          // Divide o ancestral para não aninhar cores/marca-texto
          const afterRange = document.createRange()
          afterRange.selectNodeContents(ancestor)
          afterRange.setStart(range.startContainer, range.startOffset)
          const afterFrag = afterRange.extractContents()
          const parent = ancestor.parentNode
          if (parent) {
            parent.insertBefore(wrapper, ancestor.nextSibling)
            if (afterFrag.textContent?.length) {
              const tail = ancestor.cloneNode(false) as HTMLElement
              tail.appendChild(afterFrag)
              parent.insertBefore(tail, wrapper.nextSibling)
            }
            if (!ancestor.textContent?.length) {
              parent.removeChild(ancestor)
            }
          }
        } else {
          range.insertNode(wrapper)
        }
        const nextRange = document.createRange()
        nextRange.setStart(zw, 1)
        nextRange.collapse(true)
        sel.removeAllRanges()
        sel.addRange(nextRange)
        syncFromDom()
        refreshFormats()
      }
      return
    }

    // Seleção não colapsada
    const ancestor = findAncestor(range.commonAncestorContainer, el, isTarget)
    if (ancestor) {
      const beforeRange = document.createRange()
      beforeRange.selectNodeContents(ancestor)
      beforeRange.setEnd(range.startContainer, range.startOffset)

      const afterRange = document.createRange()
      afterRange.selectNodeContents(ancestor)
      afterRange.setStart(range.endContainer, range.endOffset)

      const afterFrag = afterRange.extractContents()
      const midFrag = range.extractContents()
      const beforeFrag = beforeRange.extractContents()

      unwrapMatchingInNode(midFrag, isTarget)
      const parent = ancestor.parentNode
      if (!parent) return

      const nodesToSelect: Node[] = []
      if (beforeFrag.textContent?.length || beforeFrag.querySelector("*")) {
        const head = ancestor.cloneNode(false) as HTMLElement
        head.appendChild(beforeFrag)
        parent.insertBefore(head, ancestor)
      }

      if (isReset) {
        const midChildren = Array.from(midFrag.childNodes)
        for (const node of midChildren) {
          parent.insertBefore(node, ancestor)
          nodesToSelect.push(node)
        }
      } else {
        const wrapped = wrapInlineNodes(midFrag, createWrapper)
        while (midFrag.firstChild) {
          const child = midFrag.firstChild
          parent.insertBefore(child, ancestor)
        }
        nodesToSelect.push(...wrapped)
      }

      if (afterFrag.textContent?.length || afterFrag.querySelector("*")) {
        const tail = ancestor.cloneNode(false) as HTMLElement
        tail.appendChild(afterFrag)
        parent.insertBefore(tail, ancestor)
      }
      parent.removeChild(ancestor)

      if (nodesToSelect.length > 0) {
        const nextRange = document.createRange()
        nextRange.setStartBefore(nodesToSelect[0])
        nextRange.setEndAfter(nodesToSelect[nodesToSelect.length - 1])
        sel.removeAllRanges()
        sel.addRange(nextRange)
      }
    } else {
      const fragment = range.extractContents()
      unwrapMatchingInNode(fragment, isTarget)
      const nodesToSelect = isReset
        ? Array.from(fragment.childNodes)
        : wrapInlineNodes(fragment, createWrapper)

      const markerNodes = Array.from(fragment.childNodes)
      range.insertNode(fragment)
      const targets = nodesToSelect.length > 0 ? nodesToSelect : markerNodes
      if (targets.length > 0) {
        const nextRange = document.createRange()
        nextRange.setStartBefore(targets[0])
        nextRange.setEndAfter(targets[targets.length - 1])
        sel.removeAllRanges()
        sel.addRange(nextRange)
      }
    }

    syncFromDom()
    refreshFormats()
  }

  const clearFormatting = () => {
    const el = editorRef.current
    if (!el) return
    const sel = ensureSelectionInside()
    if (!sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)

    if (range.collapsed) {
      const anyFormat = findAncestor(
        range.startContainer,
        el,
        (n) =>
          ["STRONG", "B", "EM", "I", "MARK"].includes(n.tagName) ||
          (n.tagName === "SPAN" && Boolean(n.dataset.color)),
      )
      if (!anyFormat) return
      const parent = anyFormat.parentNode
      if (parent) {
        while (anyFormat.firstChild) {
          parent.insertBefore(anyFormat.firstChild, anyFormat)
        }
        parent.removeChild(anyFormat)
      }
    } else {
      document.execCommand("removeFormat", false)
      const updatedSel = window.getSelection()
      if (updatedSel && updatedSel.rangeCount > 0) {
        const updatedRange = updatedSel.getRangeAt(0)
        const fragment = updatedRange.extractContents()
        unwrapMatchingInNode(
          fragment,
          (n) =>
            ["STRONG", "B", "EM", "I", "MARK"].includes(n.tagName) ||
            (n.tagName === "SPAN" && Boolean(n.dataset.color)),
        )
        updatedRange.insertNode(fragment)
      }
    }

    syncFromDom()
    refreshFormats()
  }

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = editorRef.current
    if (!el) return
    const html = e.clipboardData.getData("text/html")
    const plain = e.clipboardData.getData("text/plain")
    const clean = html ? sanitizeRichHtml(html) : plainTextToHtml(plain)
    if (!clean) return

    if (!htmlToPlainText(el.innerHTML).trim()) {
      el.innerHTML = clean
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    } else {
      document.execCommand("insertHTML", false, clean)
    }
    syncFromDom()
    refreshFormats()
  }

  const handleSplitClick = () => {
    const el = editorRef.current
    if (!el) return
    const result = splitEditorAtCursor(el)
    if (!result) {
      onNotify?.(
        "Posicione o cursor no meio do texto deste bloco para dividir em dois.",
      )
      return
    }
    onSplitAtCursor(result[0], result[1])
  }

  const paragraphCount = splitRichHtmlByParagraphs(value).length
  const isEmpty = !htmlToPlainText(value).trim()

  return (
    <div className={`rich-editor ${invalid ? "is-invalid" : ""}`}>
      <div
        className="rich-toolbar"
        ref={toolbarRef}
        role="toolbar"
        aria-label="Formatação do bloco"
      >
        <div className="rich-toolbar-group">
          <button
            type="button"
            title="Negrito (Ctrl+B)"
            aria-pressed={formats.bold}
            className={`rich-tool-btn ${formats.bold ? "is-active" : ""}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggleCommand("bold")}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            title="Itálico (Ctrl+I)"
            aria-pressed={formats.italic}
            className={`rich-tool-btn ${formats.italic ? "is-active" : ""}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggleCommand("italic")}
          >
            <em>I</em>
          </button>
        </div>

        <div className="rich-toolbar-sep" />

        <div className="rich-toolbar-group rich-popover-anchor">
          <button
            type="button"
            title="Cor da fonte"
            aria-expanded={openMenu === "color"}
            className={`rich-tool-btn rich-tool-label ${
              formats.color !== "default" ? "is-active" : ""
            }`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              setOpenMenu((v) => (v === "color" ? null : "color"))
            }
          >
            <span className="color-indicator-letter">
              A
              <i
                style={{
                  backgroundColor:
                    TEXT_COLORS.find((c) => c.key === formats.color)
                      ?.editorHex || "#202923",
                }}
              />
            </span>
            <span>Cor</span>
          </button>
          {openMenu === "color" && (
            <div
              className="rich-popover"
              role="menu"
              aria-label="Cores de fonte"
            >
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={formats.color === c.key}
                  className={`rich-swatch-item ${
                    formats.color === c.key ? "is-selected" : ""
                  }`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    applyInlineStyle("color", c.key)
                    setOpenMenu(null)
                  }}
                >
                  <span
                    className="rich-swatch-dot"
                    style={{ backgroundColor: c.editorHex }}
                  />
                  <span>{c.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rich-toolbar-group rich-popover-anchor">
          <button
            type="button"
            title="Marca-texto / destaque"
            aria-expanded={openMenu === "highlight"}
            className={`rich-tool-btn rich-tool-label ${
              formats.highlight !== "none" ? "is-active" : ""
            }`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              setOpenMenu((v) => (v === "highlight" ? null : "highlight"))
            }
          >
            <span
              className="hl-indicator-box"
              style={{
                backgroundColor:
                  formats.highlight === "none"
                    ? "#fef08a"
                    : HIGHLIGHT_COLORS.find((h) => h.key === formats.highlight)
                        ?.editorBg,
              }}
            >
              M
            </span>
            <span>Destaque</span>
          </button>
          {openMenu === "highlight" && (
            <div
              className="rich-popover"
              role="menu"
              aria-label="Cores de marca-texto"
            >
              {HIGHLIGHT_COLORS.map((h) => (
                <button
                  key={h.key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={formats.highlight === h.key}
                  className={`rich-swatch-item ${
                    formats.highlight === h.key ? "is-selected" : ""
                  }`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    applyInlineStyle("highlight", h.key)
                    setOpenMenu(null)
                  }}
                >
                  <span
                    className={`rich-swatch-dot ${
                      h.key === "none" ? "is-none" : ""
                    }`}
                    style={{ backgroundColor: h.editorBg }}
                  />
                  <span>{h.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          title="Limpar formatação"
          className="rich-tool-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={clearFormatting}
        >
          <Icon name="eraser" size={13} />
        </button>

        <div className="rich-toolbar-actions">
          <button
            type="button"
            title="Dividir este bloco em dois a partir da posição do cursor"
            className="rich-split-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleSplitClick}
          >
            <Icon name="split" size={12} />
            Dividir no cursor
          </button>
          {paragraphCount > 1 && (
            <button
              type="button"
              title={`Segmentar os ${paragraphCount} parágrafos em blocos independentes`}
              className="rich-split-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onSplitParagraphs}
            >
              Segmentar ({paragraphCount}¶)
            </button>
          )}
        </div>
      </div>

      <div className="rich-editor-surface">
        {isEmpty && (
          <div className="rich-placeholder" aria-hidden="true">
            {placeholder}
          </div>
        )}
        <div
          ref={editorRef}
          className="rich-editor-content"
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Texto para leitura"
          onInput={syncFromDom}
          onBlur={syncFromDom}
          onPaste={handlePaste}
          onKeyUp={refreshFormats}
          onMouseUp={refreshFormats}
        />
      </div>
    </div>
  )
}
