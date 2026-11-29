import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import Navbar from '../components/Navbar'
import { useAuth } from '../context/AuthContext'
import api, { refreshAccessToken } from '../services/api'
import styles from './Landing.module.css'

const STARTER_PROMPTS = [
  {
    title: 'Executive summary',
    prompt: 'Summarize the key points across my uploaded documents.',
  },
  {
    title: 'Action items & dates',
    prompt: 'What are the main action items, decisions, or deadlines mentioned?',
  },
  {
    title: 'Technical details',
    prompt: 'List any technical requirements, architecture details, or specifications.',
  },
  {
    title: 'Risks & open questions',
    prompt: 'Are there any risks, gaps, or open questions highlighted in the docs?',
  },
]

export default function Landing() {
  const { user } = useAuth()
  const [docs, setDocs] = useState([])
  const [sessions, setSessions] = useState([])
  const [loadingInit, setLoadingInit] = useState(true)

  const [sessionId, setSessionId] = useState(null)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [selectedDocIds, setSelectedDocIds] = useState([])
  const [activeSnippet, setActiveSnippet] = useState(null)
  const [copiedIndex, setCopiedIndex] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const messagesEndRef = useRef(null)
  const textareaRef = useRef(null)
  const abortControllerRef = useRef(null)

  const fetchSidebarData = () => {
    Promise.all([
      api.get('/api/documents/').then((r) => r.data || []).catch(() => []),
      api.get('/api/chat/sessions/').then((r) => r.data?.results ?? r.data ?? []).catch(() => []),
    ])
      .then(([docList, sessionList]) => {
        setDocs(docList)
        setSessions(sessionList)
      })
      .finally(() => setLoadingInit(false))
  }

  useEffect(() => {
    fetchSidebarData()
  }, [])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const handleTextareaChange = (e) => {
    setInput(e.target.value)
    const el = textareaRef.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`
    }
  }

  const toggleDocFilter = (docId) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    )
  }

  const startNewChat = () => {
    if (streaming) return
    setSessionId(null)
    setMessages([])
    setActiveSnippet(null)
    setSidebarOpen(false)
    textareaRef.current?.focus()
  }

  const openSession = (id) => {
    if (streaming) return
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
        setSidebarOpen(false)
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

  const handleCopy = (text, idx) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedIndex(idx)
      setTimeout(() => setCopiedIndex((prev) => (prev === idx ? null : prev)), 1500)
    })
  }

  const stopGeneration = () => {
    abortControllerRef.current?.abort()
  }

  const sendMessage = async (overrideText = null) => {
    const q = (overrideText ?? input).trim()
    if (!q || streaming) return

    if (!overrideText) {
      setInput('')
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
    }
    setActiveSnippet(null)
    setMessages((prev) => [...prev, { role: 'user', content: q }])
    setStreaming(true)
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
          // ignore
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
      fetchSidebarData()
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
              ? 'Your knowledge base is empty. Upload at least one document to start asking questions.'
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
      setStreaming(false)
    }
  }

  const displayName = user?.username || user?.email?.split('@')[0] || 'there'

  return (
    <div className={styles.shell}>
      <Navbar />

      <div className={styles.workspace}>
        {/* Left Sidebar */}
        <aside className={`${styles.sidebar} ${sidebarOpen ? styles.sidebarOpen : ''}`}>
          <button type="button" className={styles.newChatBtn} onClick={startNewChat} disabled={streaming}>
            <span>+ New chat</span>
          </button>

          <div className={styles.sidebarSection}>
            <div className={styles.sectionHeader}>
              <span>Knowledge Scope</span>
              <Link to="/admin" className={styles.sectionAction}>+ Add</Link>
            </div>
            {loadingInit ? (
              <div className={styles.skeletonLine} />
            ) : docs.length === 0 ? (
              <Link to="/admin" className={styles.emptyDocsHint}>
                No documents yet. Upload files →
              </Link>
            ) : (
              <div className={styles.scopeList}>
                <button
                  type="button"
                  className={`${styles.scopeItem} ${selectedDocIds.length === 0 ? styles.scopeItemActive : ''}`}
                  onClick={() => setSelectedDocIds([])}
                >
                  <span className={styles.scopeDot} />
                  <span>All documents ({docs.length})</span>
                </button>
                {docs.map((d) => {
                  const active = selectedDocIds.includes(d.id)
                  const name = d.original_filename || d.file
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className={`${styles.scopeItem} ${active ? styles.scopeItemActive : ''}`}
                      onClick={() => toggleDocFilter(d.id)}
                      title={name}
                    >
                      <span className={styles.scopeDot} />
                      <span className={styles.scopeName}>{name}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className={`${styles.sidebarSection} ${styles.sessionsSection}`}>
            <div className={styles.sectionHeader}>
              <span>Conversations</span>
              <span className={styles.countPill}>{sessions.length}</span>
            </div>
            {loadingInit ? (
              <>
                <div className={styles.skeletonLine} />
                <div className={styles.skeletonLine} />
              </>
            ) : sessions.length === 0 ? (
              <p className={styles.mutedSmall}>No saved chats yet.</p>
            ) : (
              <ul className={styles.sessionList}>
                {sessions.map((s) => (
                  <li key={s.id}>
                    <div
                      className={`${styles.sessionItem} ${sessionId === s.id ? styles.sessionItemActive : ''}`}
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
                      <span className={styles.sessionTitle}>{s.title}</span>
                      <button
                        type="button"
                        className={styles.sessionDelete}
                        onClick={(e) => deleteSession(e, s.id)}
                        aria-label="Delete conversation"
                      >
                        ✕
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        {/* Main Chat Stage */}
        <section className={styles.chatStage}>
          <div className={styles.stageTopBar}>
            <button
              type="button"
              className={styles.mobileSidebarBtn}
              onClick={() => setSidebarOpen((o) => !o)}
            >
              {sidebarOpen ? 'Close menu' : 'Chats & Docs'}
            </button>
            <div className={styles.scopeStatus}>
              <span className={styles.statusDot} />
              <span>
                {selectedDocIds.length === 0
                  ? `Searching ${docs.length} ${docs.length === 1 ? 'document' : 'documents'}`
                  : `Scoped to ${selectedDocIds.length} selected`}
              </span>
            </div>
            <span className={styles.modelTag}>Gemini 2.5 Flash</span>
          </div>

          <div className={styles.threadWrap}>
            {messages.length === 0 ? (
              <div className={styles.emptyStage}>
                <div className={styles.heroIcon} aria-hidden="true">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
                  </svg>
                </div>
                <h1 className={styles.greeting}>
                  Ask your documents, <span className={styles.gradientText}>{displayName}</span>
                </h1>
                <p className={styles.greetingSub}>
                  {docs.length === 0
                    ? 'Upload a PDF, Markdown, or text file to build your private knowledge base.'
                    : 'Every answer is grounded in your uploaded files with clickable source citations.'}
                </p>

                {docs.length === 0 ? (
                  <Link to="/admin" className={styles.uploadHeroBtn}>
                    Upload your first document →
                  </Link>
                ) : (
                  <div className={styles.starterGrid}>
                    {STARTER_PROMPTS.map((item) => (
                      <button
                        key={item.title}
                        type="button"
                        className={styles.starterCard}
                        onClick={() => sendMessage(item.prompt)}
                      >
                        <strong>{item.title}</strong>
                        <span>{item.prompt}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className={styles.thread}>
                {messages.map((m, i) => (
                  <div
                    key={i}
                    className={m.role === 'user' ? styles.turnUser : styles.turnAssistant}
                  >
                    {m.role === 'user' ? (
                      <div className={styles.userBubble}>{m.content}</div>
                    ) : (
                      <div className={`${styles.assistantRow} ${m.error ? styles.assistantError : ''}`}>
                        <div className={styles.botAvatar} aria-hidden="true">AI</div>
                        <div className={styles.assistantBody}>
                          {m.typing ? (
                            <span className={styles.typing}>Searching knowledge base…</span>
                          ) : (
                            <>
                              <div className={styles.markdown}>
                                <ReactMarkdown>{m.content}</ReactMarkdown>
                              </div>

                              {m.needsDocs && (
                                <Link to="/admin" className={styles.inlineUploadBtn}>
                                  Go to Knowledge Base →
                                </Link>
                              )}

                              {Array.isArray(m.sources) && m.sources.length > 0 && (
                                <div className={styles.sourcesBox}>
                                  <span className={styles.sourcesLabel}>Sources</span>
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

                              {!m.error && m.content && !streaming && (
                                <button
                                  type="button"
                                  className={styles.copyBtn}
                                  onClick={() => handleCopy(m.content, i)}
                                >
                                  {copiedIndex === i ? '✓ Copied' : 'Copy answer'}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          <div className={styles.composerWrap}>
            <form
              className={styles.composer}
              onSubmit={(e) => {
                e.preventDefault()
                sendMessage()
              }}
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={handleTextareaChange}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    sendMessage()
                  }
                }}
                placeholder="Ask a question about your documents… (Enter to send, Shift+Enter for new line)"
                disabled={streaming}
              />
              {streaming ? (
                <button type="button" className={styles.stopBtn} onClick={stopGeneration}>
                  Stop
                </button>
              ) : (
                <button type="submit" className={styles.sendBtn} disabled={!input.trim()}>
                  Send ↑
                </button>
              )}
            </form>
          </div>
        </section>
      </div>
    </div>
  )
}
