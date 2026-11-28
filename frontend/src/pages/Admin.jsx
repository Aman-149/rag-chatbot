import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../services/api'
import styles from './Admin.module.css'

export default function Admin() {
  const { user, logout } = useAuth()
  const [documents, setDocuments] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [file, setFile] = useState(null)
  const fileInputRef = useRef(null)

  const fetchDocs = () => {
    api.get('/api/documents/').then((r) => setDocuments(r.data)).catch(() => setError('Failed to load')).finally(() => setLoading(false))
  }

  useEffect(() => { fetchDocs() }, [])

  const handleUpload = (e) => {
    e.preventDefault()
    if (!file) return
    setError('')
    setUploading(true)
    const form = new FormData()
    form.append('file', file)
    api.post('/api/documents/', form, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then(() => {
        setFile(null)
        if (fileInputRef.current) fileInputRef.current.value = ''
        fetchDocs()
      })
      .catch((err) => setError(err.response?.data?.error || 'Upload failed'))
      .finally(() => setUploading(false))
  }

  const handleDelete = (id) => {
    if (!confirm('Delete this document?')) return
    api.delete('/api/documents/' + id + '/').then(() => fetchDocs()).catch(() => setError('Delete failed'))
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.logo}>RAG Chat</div>
        <nav className={styles.nav}>
          <Link to="/">Home</Link>
          <span className={styles.user}>{user?.email}</span>
          <button type="button" onClick={logout} className={styles.btnSecondary}>Log out</button>
        </nav>
      </header>
      <main className={styles.main}>
        <h1>Knowledge base</h1>
        <p className={styles.subtitle}>Upload PDF or text. They will be indexed for the chatbot.</p>
        <form onSubmit={handleUpload} className={styles.uploadForm}>
          <input ref={fileInputRef} type="file" accept=".pdf,.txt,.md" onChange={(e) => setFile(e.target.files && e.target.files[0])} />
          <button type="submit" disabled={!file || uploading}>{uploading ? 'Uploading…' : 'Upload'}</button>
        </form>
        {error && <div className={styles.error}>{error}</div>}
        <section className={styles.list}>
          <h2>Uploaded documents</h2>
          {loading ? <p className={styles.muted}>Loading…</p> : documents.length === 0 ? <p className={styles.muted}>No documents yet.</p> : (
            <ul>
              {documents.map((doc) => (
                <li key={doc.id} className={styles.docRow}>
                  <span className={styles.docName}>{doc.original_filename || doc.file}</span>
                  <span className={styles.docDate}>{new Date(doc.created_at).toLocaleDateString()}</span>
                  <button type="button" onClick={() => handleDelete(doc.id)} className={styles.deleteBtn}>Delete</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  )
}
