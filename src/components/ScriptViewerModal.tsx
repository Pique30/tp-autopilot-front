import { useRef, useState, type CSSProperties } from "react"
import Icon from "../Icon"
import { TONES, type Script } from "../data"
import { getParagraphInnerHtmlList } from "../richText"

type ScriptViewerModalProps = {
  script: Script
  locked?: boolean
  onClose: () => void
  onEdit: (script: Script) => void
  onOpenInConsole: (scriptId: string, blockIndex?: number) => void
}

function formatDuration(seconds: number): string {
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(seconds % 60)
    .toString()
    .padStart(2, "0")}`
}

export default function ScriptViewerModal({
  script,
  locked = false,
  onClose,
  onEdit,
  onOpenInConsole,
}: ScriptViewerModalProps) {
  const [activeBlockId, setActiveBlockId] = useState(
    script.blocks[0]?.id ?? "",
  )
  const [jumpQuery, setJumpQuery] = useState("")
  const blockRefs = useRef<Record<string, HTMLElement | null>>({})

  const totalWords = script.blocks.reduce(
    (sum, b) =>
      sum + (b.text.trim() ? b.text.trim().split(/\s+/).length : 0),
    0,
  )

  const filteredJumpBlocks = script.blocks.filter((b) => {
    if (!jumpQuery.trim()) return true
    const q = jumpQuery.toLowerCase()
    return (
      b.code.toLowerCase().includes(q) ||
      (b.marker ?? "").toLowerCase().includes(q) ||
      b.title.toLowerCase().includes(q) ||
      b.type.toLowerCase().includes(q)
    )
  })

  const jumpToBlock = (blockId: string) => {
    setActiveBlockId(blockId)
    blockRefs.current[blockId]?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    })
  }

  return (
    <div className="modal-backdrop">
      <section
        className="modal viewer-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="viewer-title"
      >
        <div className="modal-header">
          <div>
            <span className="eyebrow">VISUALIZAÇÃO DE ROTEIRO</span>
            <h2 id="viewer-title">{script.title}</h2>
            <p className="viewer-subtitle">
              {script.presenter || "Apresentador não definido"} ·{" "}
              {script.blocks.length}{" "}
              {script.blocks.length === 1 ? "bloco" : "blocos"} · {totalWords}{" "}
              {totalWords === 1 ? "palavra" : "palavras"} · {script.updated}
            </p>
          </div>
          <button
            className="close-button"
            aria-label="Fechar visualização"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="viewer-jump-bar">
          <div className="viewer-jump-top">
            <span className="viewer-jump-label">
              SALTOS RÁPIDOS POR BLOCO
            </span>
            <div className="viewer-jump-search">
              <Icon name="search" size={13} />
              <input
                type="search"
                aria-label="Filtrar blocos por ID, marcador ou título"
                placeholder="Filtrar ID, marcador ou título..."
                value={jumpQuery}
                onChange={(e) => setJumpQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filteredJumpBlocks[0]) {
                    e.preventDefault()
                    jumpToBlock(filteredJumpBlocks[0].id)
                  }
                }}
              />
            </div>
          </div>
          <div className="viewer-jump-chips">
            {filteredJumpBlocks.map((b) => (
              <button
                key={b.id}
                type="button"
                className={`jump-chip ${
                  activeBlockId === b.id ? "is-active" : ""
                }`}
                onClick={() => jumpToBlock(b.id)}
              >
                <span className="jump-chip-code">{b.code}</span>
                {b.marker && (
                  <span className="jump-chip-marker">{b.marker}</span>
                )}
                <span className="jump-chip-title">{b.title}</span>
              </button>
            ))}
            {filteredJumpBlocks.length === 0 && (
              <span className="viewer-jump-empty">
                Nenhum bloco corresponde ao filtro.
              </span>
            )}
          </div>
        </div>

        <div className="viewer-body">
          {script.blocks.map((b, index) => {
            const tone = TONES[b.tone]
            const paragraphs = getParagraphInnerHtmlList(b.richText, b.text)
            const estSeconds = Math.max(
              5,
              (b.text.trim() ? b.text.trim().split(/\s+/).length : 0) / 2.5,
            )

            return (
              <article
                key={b.id}
                ref={(el) => {
                  blockRefs.current[b.id] = el
                }}
                className={`viewer-block ${
                  activeBlockId === b.id ? "is-focused" : ""
                }`}
                style={{ "--tone": tone.color } as CSSProperties}
              >
                <div className="viewer-block-head">
                  <div className="viewer-block-badges">
                    <span className="block-seq">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="block-code-badge" title={`UUID: ${b.id}`}>
                      {b.code}
                    </span>
                    {b.marker && (
                      <span className="block-marker-badge">
                        <Icon name="tag" size={11} />
                        {b.marker}
                      </span>
                    )}
                    <span className="viewer-block-type">{b.type}</span>
                    <span
                      className="tone-chip"
                      style={{ "--tone": tone.color } as CSSProperties}
                    >
                      <span aria-hidden="true">{tone.icon}</span>
                      {tone.label}
                    </span>
                  </div>
                  <div className="viewer-block-actions">
                    <span className="viewer-block-eta">
                      ~{formatDuration(estSeconds)}
                    </span>
                    <button
                      type="button"
                      className="button viewer-console-btn"
                      onClick={() => onOpenInConsole(script.id, index)}
                    >
                      Ler este bloco
                      <Icon name="arrow" size={13} />
                    </button>
                  </div>
                </div>

                <h3>{b.title}</h3>
                {(b.toneHint?.trim() || tone.hint) && (
                  <p className="viewer-block-hint">
                    {b.toneHint?.trim() || tone.hint}
                  </p>
                )}

                <div className="viewer-rich-content">
                  {paragraphs.map((html, pIdx) => (
                    <p
                      key={`${b.id}-vp-${pIdx}`}
                      dangerouslySetInnerHTML={{ __html: html }}
                    />
                  ))}
                </div>
              </article>
            )
          })}
        </div>

        <div className="modal-footer">
          <span>
            <Icon name="lock" size={13} /> Visualização somente leitura
          </span>
          <button type="button" className="button" onClick={onClose}>
            Fechar
          </button>
          <button
            type="button"
            className="button"
            disabled={locked}
            title={
              locked
                ? "Edição travada para apresentação (destrave no console para editar)"
                : undefined
            }
            onClick={() => {
              onClose()
              onEdit(script)
            }}
          >
            {locked ? "Edição travada" : "Editar roteiro"}
          </button>
          <button
            type="button"
            className="button dark"
            onClick={() => onOpenInConsole(script.id)}
          >
            Abrir no console
            <Icon name="arrow" size={14} />
          </button>
        </div>
      </section>
    </div>
  )
}
