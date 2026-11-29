import { useState, useRef, useEffect } from 'react'
import { Link } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import api, { refreshAccessToken } from '../services/api'
import styles from './ChatWidget.module.css'

function IconChat() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  )
}

function IconClose() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  )
}

function IconExpand({ expanded }) {
  return expanded ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="4 14 10 14 10 20" />
      <polyline points="20 10 14 10 14 4" />
      <line x1="14" y1="10" x2="21" y2="3" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" y1="3" x2="14" y2="10" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  )
}

function IconCopy() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

export default function ChatWidget() {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [sessionId, setSessionId] = useState(null)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [sessions, setSessions] = useState([])
  const [documents, setDocuments] = useState([])
  const [selectedDocIds, setSelectedDocIds] = useState([])
  const [filterOpen, setFilterOpen] = useState(false)
  const [activeSnippet, setActiveSnippet] = useState(null)
  const [copiedIndex, setCopiedIndex] = useState(null)
  const messagesEndRef = useRef(null)
  const abortControllerRef = useRef(null)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    if (!open) return
    api
      .get('/api/documents/')
      .then((r) => setDocuments(r.data || []))
      .catch(() => setDocuments([]))
  }, [open])

  useEffect(() => {
    const handler = (e) => {
      const { prompt, sessionId: targetSessionId } = e.detail || {}
      setOpen(true)
      setHistoryOpen(false)
      if (targetSessionId) {
        openSession(targetSessionId)
      } else if (prompt) {
        setInput(prompt)
      }
    }
    window.addEventListener('open-rag-chat', handler)
    return () => window.removeEventListener('open-rag-chat', handler)
  }, [])

  const handleCopy = (text, idx) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedIndex(idx)
      setTimeout(() => setCopiedIndex((prev) => (prev === idx ? null : prev)), 1500)
    })
  }

  const toggleDocFilter = (docId) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    )
  }

  const startNewChat = () => {
    if (loading) return
    setSessionId(null)
    setMessages([])
    setActiveSnippet(null)
    setHistoryOpen(false)
  }

  const stopGeneration = () => {
    abortControllerRef.current?.abort()
  }

  const sendMessage = async () => {
    const q = input.trim()
    if (!q || loading) return
    setInput('')
    setActiveSnippet(null)
    setMessages((prev) => [...prev, { role: 'user', content: q }])
    setLoading(true)
    setMessages((prev) => [...prev, { role: 'assistant', content: '', typing: true, sources: [] }])

    const controller = new AbortController()
    abortControllerRef.current = controller

    const payload = { question: q }
    if (sessionId) payload.session_id = sessionId
    if (selectedDocIds.length > 0) payload.document_ids = selectedDocIds

    try {
      const baseURL = import.meta.env.VITE_API_URL || ''
      const doStreamFetch = (token) =>
        fetch(baseURL + '/api/chat/stream/', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: token ? 'Bearer ' + token : '',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        })

      let res = await doStreamFetch(localStorage.getItem('access'))
      if (res.status === 401) {
        const newToken = await refreshAccessToken()
        res = await doStreamFetch(newToken)
      }
      if (!res.ok) {
        let errMsg = 'Request failed'
        try {
          const errJson = await res.json()
          if (errJson?.error) errMsg = errJson.error
        } catch (_) {
          // ignore non-JSON error body
        }
        throw new Error(errMsg)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let full = ''
      let buffer = ''

      setMessages((prev) => {
        const next = prev.slice()
        const last = next[next.length - 1]
        if (last && last.typing) next[next.length - 1] = { ...last, content: '', typing: false }
        return next
      })

      const processLine = (line) => {
        const trimmed = line.trim()
        if (!trimmed) return
        let obj
        try {
          obj = JSON.parse(trimmed)
        } catch (_) {
          return
        }
        if (obj.error) throw new Error(obj.error)
        if (obj.session_id) {
          setSessionId(obj.session_id)
        }
        if (obj.chunk) {
          full += obj.chunk
          setMessages((prev) => {
            const n = prev.slice()
            const last = n[n.length - 1]
            if (last && last.role === 'assistant') {
              n[n.length - 1] = { ...last, content: full, typing: false }
            } else {
              n.push({ role: 'assistant', content: full, typing: false, sources: [] })
            }
            return n
          })
        }
        if (Array.isArray(obj.sources)) {
          setMessages((prev) => {
            const n = prev.slice()
            const last = n[n.length - 1]
            if (last && last.role === 'assistant') {
              n[n.length - 1] = { ...last, sources: obj.sources }
            }
            return n
          })
        }
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          buffer += decoder.decode()
          break
        }
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          processLine(line)
        }
      }
      if (buffer) {
        processLine(buffer)
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        setMessages((prev) => {
          const n = prev.slice()
          const last = n[n.length - 1]
          if (last && last.typing) {
            n[n.length - 1] = { role: 'assistant', content: '_Generation stopped._', typing: false }
          }
          return n
        })
      } else {
        const errText = err.message || 'Something went wrong.'
        const needsDocs =
          errText.toLowerCase().includes('no documents') ||
          errText.toLowerCase().includes('upload documents')
        setMessages((prev) => {
          const n = prev.slice()
          const last = n[n.length - 1]
          const errMsgObj = {
            role: 'assistant',
            content: needsDocs
              ? 'Your knowledge base is empty. Upload a document first to start asking questions.'
              : errText,
            typing: false,
            error: true,
            needsDocs,
          }
          if (last && last.typing) n[n.length - 1] = errMsgObj
          else n.push(errMsgObj)
          return n
        })
      }
    } finally {
      abortControllerRef.current = null
      setLoading(false)
    }
  }

  const loadSessions = () => {
    setHistoryOpen(true)
    api
      .get('/api/chat/sessions/')
      .then((r) => setSessions(r.data?.results ?? r.data ?? []))
      .catch(() => setSessions([]))
  }

  const openSession = (id) => {
    api
      .get(`/api/chat/sessions/${id}/`)
      .then((r) => {
        const turns = r.data?.messages || []
        const restored = []
        for (const t of turns) {
          restored.push({ role: 'user', content: t.question })
          restored.push({
            role: 'assistant',
            content: t.response,
            sources: t.sources || [],
          })
        }
        setSessionId(id)
        setMessages(restored)
        setActiveSnippet(null)
        setHistoryOpen(false)
      })
      .catch(() => {})
  }

  const deleteSession = (e, id) => {
    e.stopPropagation()
    api
      .delete(`/api/chat/sessions/${id}/`)
      .then(() => {
        setSessions((prev) => prev.filter((s) => s.id !== id))
        if (sessionId === id) {
          setSessionId(null)
          setMessages([])
        }
      })
      .catch(() => {})
  }

  return (
    <>
      <button
        type="button"
        className={styles.bubble}
        onClick={() => setOpen(!open)}
        aria-label={open ? 'Close chat' : 'Open chat'}
      >
        <span className={styles.bubbleIcon}>{open ? <IconClose /> : <IconChat />}</span>
      </button>

      {open && (
        <div className={`${styles.panel} ${expanded ? styles.panelExpanded : ''}`}>
          <div className={styles.header}>
            <h3>Document Q&amp;A</h3>
            <div className={styles.headerActions}>
              {!historyOpen && (
                <button
                  type="button"
                  className={styles.headerBtn}
                  onClick={startNewChat}
                  disabled={loading}
                  title="Start a new conversation"
                >
                  New
                </button>
              )}
              <button
                type="button"
                className={styles.headerBtn}
                onClick={() => (historyOpen ? setHistoryOpen(false) : loadSessions())}
              >
                {historyOpen ? 'Chat' : 'History'}
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setExpanded((e) => !e)}
                aria-label={expanded ? 'Collapse chat' : 'Expand chat'}
                title={expanded ? 'Collapse' : 'Expand'}
              >
                <IconExpand expanded={expanded} />
              </button>
            </div>
          </div>

          {!historyOpen && documents.length > 0 && (
            <div className={styles.filterBar}>
              <button
                type="button"
                className={styles.filterToggle}
                onClick={() => setFilterOpen((f) => !f)}
              >
                <span>
                  Scope:{' '}
                  <strong>
                    {selectedDocIds.length === 0
                      ? `All documents (${documents.length})`
                      : `${selectedDocIds.length} selected`}
                  </strong>
                </span>
                <span>{filterOpen ? '▲' : '▼'}</span>
              </button>
              {filterOpen && (
                <div className={styles.filterPills}>
                  <button
                    type="button"
                    className={`${styles.filterPill} ${selectedDocIds.length === 0 ? styles.filterPillActive : ''}`}
                    onClick={() => setSelectedDocIds([])}
                  >
                    All
                  </button>
                  {documents.map((d) => {
                    const active = selectedDocIds.includes(d.id)
                    return (
                      <button
                        key={d.id}
                        type="button"
                        className={`${styles.filterPill} ${active ? styles.filterPillActive : ''}`}
                        onClick={() => toggleDocFilter(d.id)}
                        title={d.original_filename || d.file}
                      >
                        {d.original_filename || d.file}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {historyOpen ? (
            <div className={styles.historyPanel}>
              <button type="button" className={styles.backBtn} onClick={() => setHistoryOpen(false)}>
                ← Back to chat
              </button>
              <ul className={styles.historyList}>
                {sessions.map((s) => (
                  <li
                    key={s.id}
                    className={`${styles.historyItem} ${sessionId === s.id ? styles.historyItemActive : ''}`}
                    onClick={() => openSession(s.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        openSession(s.id)
                      }
                    }}
                  >
                    <div className={styles.historyRow}>
                      <p className={styles.historyQ}>{s.title}</p>
                      <button
                        type="button"
                        className={styles.historyDelete}
                        onClick={(e) => deleteSession(e, s.id)}
                        aria-label="Delete session"
                        title="Delete session"
                      >
                        ✕
                      </button>
                    </div>
                    <div className={styles.historyMeta}>
                      <span>
                        {s.message_count} {s.message_count === 1 ? 'turn' : 'turns'}
                      </span>
                      <time>{new Date(s.updated_at).toLocaleString()}</time>
                    </div>
                  </li>
                ))}
                {sessions.length === 0 && <li className={styles.muted}>No past sessions yet.</li>}
              </ul>
            </div>
          ) : (
            <>
              <div className={styles.messages}>
                {messages.length === 0 && (
                  <div className={styles.emptyChat}>
                    <p className={styles.muted}>
                      Ask a question about your uploaded documents. Follow-up questions remember context.
                    </p>
                    <Link to="/admin" className={styles.emptyLink} onClick={() => setOpen(false)}>
                      Manage knowledge base →
                    </Link>
                  </div>
                )}
                {messages.map((m, i) => (
                  <div
                    key={i}
                    className={
                      m.role === 'user'
                        ? styles.msgUser
                        : `${styles.msgBot} ${m.error ? styles.msgError : ''}`
                    }
                  >
                    {m.typing ? (
                      <span className={styles.typing}>Thinking…</span>
                    ) : m.role === 'user' ? (
                      m.content
                    ) : (
                      <>
                        <div className={styles.markdown}>
                          <ReactMarkdown>{m.content}</ReactMarkdown>
                        </div>

                        {m.needsDocs && (
                          <Link
                            to="/admin"
                            className={styles.uploadCta}
                            onClick={() => setOpen(false)}
                          >
                            Upload documents →
                          </Link>
                        )}

                        {Array.isArray(m.sources) && m.sources.length > 0 && (
                          <div className={styles.sourcesBox}>
                            <span className={styles.sourcesLabel}>Sources:</span>
                            <div className={styles.sourceChips}>
                              {m.sources.map((src, sIdx) => {
                                const key = `${i}-${sIdx}`
                                const isActive = activeSnippet === key
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    className={`${styles.sourceChip} ${isActive ? styles.sourceChipActive : ''}`}
                                    onClick={() => setActiveSnippet(isActive ? null : key)}
                                  >
                                    {src.filename}
                                    {src.chunk_index !== null && src.chunk_index !== undefined
                                      ? ` #${src.chunk_index + 1}`
                                      : ''}
                                  </button>
                                )
                              })}
                            </div>
                            {activeSnippet && activeSnippet.startsWith(`${i}-`) && (
                              <div className={styles.snippetBox}>
                                {m.sources[Number(activeSnippet.split('-')[1])]?.snippet}
                              </div>
                            )}
                          </div>
                        )}

                        {!m.error && m.content && !loading && (
                          <button
                            type="button"
                            className={styles.copyBtn}
                            onClick={() => handleCopy(m.content, i)}
                            aria-label="Copy answer"
                          >
                            <IconCopy />
                            <span>{copiedIndex === i ? 'Copied' : 'Copy'}</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>

              <form
                className={styles.form}
                onSubmit={(e) => {
                  e.preventDefault()
                  sendMessage()
                }}
              >
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask something about your documents..."
                  disabled={loading}
                />
                {loading ? (
                  <button type="button" className={styles.stopBtn} onClick={stopGeneration}>
                    Stop
                  </button>
                ) : (
                  <button type="submit" disabled={!input.trim()}>
                    Send
                  </button>
                )}
              </form>
            </>
          )}
        </div>
      )}
    </>
  )
}
