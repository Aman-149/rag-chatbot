import { useState, useRef, useEffect } from 'react'
import api, { refreshAccessToken } from '../services/api'
import styles from './ChatWidget.module.css'

export default function ChatWidget() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [history, setHistory] = useState([])
  const messagesEndRef = useRef(null)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const sendMessage = async () => {
    const q = input.trim()
    if (!q || loading) return
    setInput('')
    setMessages((prev) => [...prev, { role: 'user', content: q }])
    setLoading(true)
    setMessages((prev) => [...prev, { role: 'assistant', content: '', typing: true }])

    try {
      const baseURL = import.meta.env.VITE_API_URL || ''
      const doStreamFetch = (token) =>
        fetch(baseURL + '/api/chat/stream/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: token ? 'Bearer ' + token : '' },
          body: JSON.stringify({ question: q }),
        })

      let res = await doStreamFetch(localStorage.getItem('access'))
      if (res.status === 401) {
        const newToken = await refreshAccessToken()
        res = await doStreamFetch(newToken)
      }
      if (!res.ok) throw new Error('Request failed')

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
            if (last && last.role === 'assistant') n[n.length - 1] = { ...last, content: full, typing: false }
            else n.push({ role: 'assistant', content: full, typing: false })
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
      setMessages((prev) => {
        const n = prev.slice()
        const last = n[n.length - 1]
        const msg = 'Sorry, something went wrong. ' + (err.message || '')
        if (last && last.typing) n[n.length - 1] = { role: 'assistant', content: msg, typing: false }
        else n.push({ role: 'assistant', content: msg, typing: false })
        return n
      })
    } finally {
      setLoading(false)
    }
  }

  const loadHistory = () => {
    setHistoryOpen(true)
    api.get('/api/chat/history/').then((r) => setHistory(r.data)).catch(() => setHistory([]))
  }

  return (
    <>
      <button type="button" className={styles.bubble} onClick={() => setOpen(!open)} aria-label="Toggle chat">
        <span className={styles.bubbleIcon}>{open ? 'X' : 'Chat'}</span>
      </button>
      {open && (
        <div className={styles.panel}>
          <div className={styles.header}>
            <h3>Document Q&A</h3>
            <button type="button" className={styles.historyBtn} onClick={loadHistory}>History</button>
          </div>
          {historyOpen ? (
            <div className={styles.historyPanel}>
              <button type="button" className={styles.backBtn} onClick={() => setHistoryOpen(false)}>Back</button>
              <ul className={styles.historyList}>
                {history.map((h) => (
                  <li key={h.id} className={styles.historyItem}>
                    <p className={styles.historyQ}>{h.question}</p>
                    <p className={styles.historyA}>{h.response.slice(0, 120)}...</p>
                    <time>{new Date(h.timestamp).toLocaleString()}</time>
                  </li>
                ))}
                {history.length === 0 && <li className={styles.muted}>No past chats</li>}
              </ul>
            </div>
          ) : (
            <>
              <div className={styles.messages}>
                {messages.length === 0 && <p className={styles.muted}>Ask a question about your documents.</p>}
                {messages.map((m, i) => (
                  <div key={i} className={m.role === 'user' ? styles.msgUser : styles.msgBot}>
                    {m.typing ? <span className={styles.typing}>Thinking...</span> : m.content}
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>
              <form className={styles.form} onSubmit={(e) => { e.preventDefault(); sendMessage(); }}>
                <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask something..." disabled={loading} />
                <button type="submit" disabled={loading}>Send</button>
              </form>
            </>
          )}
        </div>
      )}
    </>
  )
}
