import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../services/api'
import styles from './Admin.module.css'

const ALLOWED_EXTS = ['.pdf', '.txt', '.md', '.text']

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function getFileExt(name = '') {
  const idx = name.lastIndexOf('.')
  return idx >= 0 ? name.slice(idx + 1).toUpperCase() : 'FILE'
}

export default function Admin() {
  const { user, logout } = useAuth()
  const [documents, setDocuments] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [uploadStatus, setUploadStatus] = useState('')
  const [error, setError] = useState('')
  const [selectedFiles, setSelectedFiles] = useState([])
  const [dragActive, setDragActive] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const fileInputRef = useRef(null)

  const fetchDocs = () => {
    api
      .get('/api/documents/')
      .then((r) => setDocuments(r.data))
      .catch(() => setError('Failed to load documents.'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    fetchDocs()
  }, [])

  const addFiles = (fileList) => {
    const incoming = Array.from(fileList || [])
    if (incoming.length === 0) return

    const valid = []
    const rejected = []
    for (const f of incoming) {
      const lower = f.name.toLowerCase()
      if (ALLOWED_EXTS.some((ext) => lower.endsWith(ext))) {
        valid.push(f)
      } else {
        rejected.push(f.name)
      }
    }

    if (rejected.length > 0) {
      setError(`Unsupported file type: ${rejected.join(', ')}. Allowed: ${ALLOWED_EXTS.join(', ')}`)
    } else {
      setError('')
    }

    if (valid.length > 0) {
      setSelectedFiles((prev) => {
        const existingKeys = new Set(prev.map((f) => `${f.name}-${f.size}`))
        const deduped = valid.filter((f) => !existingKeys.has(`${f.name}-${f.size}`))
        return [...prev, ...deduped]
      })
    }
  }

  const removeSelectedFile = (index) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index))
  }

  const handleDragOver = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(true)
  }

  const handleDragLeave = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(false)
  }

  const handleDrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(false)
    if (e.dataTransfer?.files?.length) {
      addFiles(e.dataTransfer.files)
    }
  }

  const handleUpload = async (e) => {
    e.preventDefault()
    if (selectedFiles.length === 0 || uploading) return
    setError('')
    setUploading(true)

    const failed = []
    for (let i = 0; i < selectedFiles.length; i++) {
      const f = selectedFiles[i]
      setUploadStatus(`Indexing ${i + 1} of ${selectedFiles.length}: ${f.name}…`)
      const form = new FormData()
      form.append('file', f)
      try {
        await api.post('/api/documents/', form, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
      } catch (err) {
        const msg = err.response?.data?.error || 'Upload failed'
        failed.push(`${f.name} (${msg})`)
      }
    }

    setUploading(false)
    setUploadStatus('')
    setSelectedFiles([])
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (failed.length > 0) {
      setError(`Some files failed: ${failed.join('; ')}`)
    }
    fetchDocs()
  }

  const handleDelete = async (id) => {
    setDeletingId(id)
    setError('')
    try {
      await api.delete(`/api/documents/${id}/`)
      setConfirmDeleteId(null)
      fetchDocs()
    } catch {
      setError('Delete failed. Please try again.')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.logo}>RAG Chat</div>
        <nav className={styles.nav}>
          <Link to="/">Home</Link>
          <span className={styles.user}>{user?.email}</span>
          <button type="button" onClick={logout} className={styles.btnSecondary}>
            Log out
          </button>
        </nav>
      </header>

      <main className={styles.main}>
        <div className={styles.titleRow}>
          <div>
            <h1>Knowledge base</h1>
            <p className={styles.subtitle}>
              Upload PDF, TXT, or Markdown files. They are chunked and indexed for the chatbot.
            </p>
          </div>
          <span className={styles.countBadge}>
            {documents.length} {documents.length === 1 ? 'document' : 'documents'}
          </span>
        </div>

        <form onSubmit={handleUpload} className={styles.uploadSection}>
          <div
            className={`${styles.dropzone} ${dragActive ? styles.dropzoneActive : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => !uploading && fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
                e.preventDefault()
                fileInputRef.current?.click()
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.txt,.md,.text"
              multiple
              className={styles.hiddenInput}
              onChange={(e) => addFiles(e.target.files)}
            />
            <svg
              className={styles.uploadIcon}
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <p className={styles.dropText}>
              <strong>Click to browse</strong> or drag and drop files here
            </p>
            <p className={styles.dropHint}>Supports .pdf, .txt, .md (max 10 MB per file)</p>
          </div>

          {selectedFiles.length > 0 && (
            <div className={styles.queue}>
              <ul className={styles.queueList}>
                {selectedFiles.map((f, idx) => (
                  <li key={`${f.name}-${f.size}-${idx}`} className={styles.queueItem}>
                    <span className={styles.extBadge}>{getFileExt(f.name)}</span>
                    <span className={styles.queueName}>{f.name}</span>
                    <span className={styles.queueSize}>{formatBytes(f.size)}</span>
                    {!uploading && (
                      <button
                        type="button"
                        className={styles.removeBtn}
                        onClick={() => removeSelectedFile(idx)}
                        aria-label={`Remove ${f.name}`}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <div className={styles.queueActions}>
                {uploadStatus && <span className={styles.uploadStatus}>{uploadStatus}</span>}
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={uploading}
                  onClick={() => {
                    setSelectedFiles([])
                    if (fileInputRef.current) fileInputRef.current.value = ''
                  }}
                >
                  Clear
                </button>
                <button type="submit" className={styles.uploadBtn} disabled={uploading}>
                  {uploading
                    ? 'Indexing…'
                    : `Upload ${selectedFiles.length} ${selectedFiles.length === 1 ? 'file' : 'files'}`}
                </button>
              </div>
            </div>
          )}
        </form>

        {error && <div className={styles.error}>{error}</div>}

        <section className={styles.list}>
          <h2>Uploaded documents</h2>
          {loading ? (
            <p className={styles.muted}>Loading…</p>
          ) : documents.length === 0 ? (
            <div className={styles.emptyState}>
              <p className={styles.muted}>No documents yet. Upload a file above to get started.</p>
            </div>
          ) : (
            <ul>
              {documents.map((doc) => {
                const name = doc.original_filename || doc.file
                const isConfirming = confirmDeleteId === doc.id
                const isDeleting = deletingId === doc.id
                return (
                  <li key={doc.id} className={styles.docRow}>
                    <span className={styles.extBadge}>{getFileExt(name)}</span>
                    <span className={styles.docName}>{name}</span>
                    <span className={styles.docDate}>
                      {new Date(doc.created_at).toLocaleDateString()}
                    </span>
                    {isConfirming ? (
                      <div className={styles.confirmGroup}>
                        <button
                          type="button"
                          onClick={() => handleDelete(doc.id)}
                          disabled={isDeleting}
                          className={styles.confirmDeleteBtn}
                        >
                          {isDeleting ? 'Deleting…' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={isDeleting}
                          className={styles.cancelBtn}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(doc.id)}
                        className={styles.deleteBtn}
                      >
                        Delete
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  )
}
