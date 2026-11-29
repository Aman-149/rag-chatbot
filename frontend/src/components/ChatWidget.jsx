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
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [history, setHistory] = useState([])
  const [expandedHistoryId, setExpandedHistoryId] = useState(null)
  const [copiedIndex, setCopiedIndex] = useState(null)
  const messagesEndRef = useRef(null)
  const abortControllerRef = useRef(null)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const handleCopy = (text, idx) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedIndex(idx)
      setTimeout(() => setCopiedIndex((prev) => (prev === idx ? null : prev)), 1500)
    })
  }

  const stopGeneration = () => {
    abortControllerRef.current?.abort()
  }

  const sendMessage = async () => {
    const q = input.trim()
    if (!q || loading) return
    setInput('')
    setMessages((prev) => [...prev, { role: 'user', content: q }])
    setLoading(true)
    setMessages((prev) => [...prev, { role: 'assistant', content: '', typing: true }])

    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      const baseURL = import.meta.env.VITE_API_URL || ''
      const doStreamFetch = (token) =>
        fetch(baseURL + '/api/chat/stream/', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: token ? 'Bearer ' + token : '',
          },
          body: JSON.stringify({ question: q }),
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
        if (obj.chunk) {
          full += obj.chunk
          setMessages((prev) => {
            const n = prev.slice()
            const last = n[n.length - 1]
            if (last && last.role === 'assistant') {
              n[n.length - 1] = { ...last, content: full, typing: false }
            } else {
              n.push({ role: 'assistant', content: full, typing: false })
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
            content: needsDocs ? 'Your knowledge base is empty. Upload a document first to start asking questions.' : errText,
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

  const loadHistory = () => {
    setHistoryOpen(true)
    api
      .get('/api/chat/history/')
      .then((r) => setHistory(r.data))
      .catch(() => setHistory([]))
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
              {messages.length > 0 && !historyOpen && (
                <button
                  type="button"
                  className={styles.headerBtn}
                  onClick={() => setMessages([])}
                  disabled={loading}
                  title="Clear current chat"
                >
                  New
                </button>
              )}
              <button
                type="button"
                className={styles.headerBtn}
                onClick={() => (historyOpen ? setHistoryOpen(false) : loadHistory())}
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

          {historyOpen ? (
            <div className={styles.historyPanel}>
              <button type="button" className={styles.backBtn} onClick={() => setHistoryOpen(false)}>
                ← Back to chat
              </button>
              <ul className={styles.historyList}>
                {history.map((h) => {
                  const isItemExpanded = expandedHistoryId === h.id
                  return (
                    <li
                      key={h.id}
                      className={styles.historyItem}
                      onClick={() => setExpandedHistoryId(isItemExpanded ? null : h.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setExpandedHistoryId(isItemExpanded ? null : h.id)
                        }
                      }}
                    >
                      <p className={styles.historyQ}>{h.question}</p>
                      {isItemExpanded ? (
                        <div className={`${styles.historyAFull} ${styles.markdown}`}>
                          <ReactMarkdown>{h.response}</ReactMarkdown>
                        </div>
                      ) : (
                        <p className={styles.historyA}>
                          {h.response.length > 140 ? `${h.response.slice(0, 140)}…` : h.response}
                        </p>
                      )}
                      <time>{new Date(h.timestamp).toLocaleString()}</time>
                    </li>
                  )
                })}
                {history.length === 0 && <li className={styles.muted}>No past chats yet.</li>}
              </ul>
            </div>
          ) : (
            <>
              <div className={styles.messages}>
                {messages.length === 0 && (
                  <div className={styles.emptyChat}>
                    <p className={styles.muted}>Ask a question about your uploaded documents.</p>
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
