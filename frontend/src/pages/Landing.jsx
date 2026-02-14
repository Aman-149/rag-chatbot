import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import styles from './Landing.module.css'

export default function Landing() {
  const { user, logout } = useAuth()

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.logo}>RAG Chat</div>
        <nav className={styles.nav}>
          <Link to="/admin">Knowledge Base</Link>
          <span className={styles.user}>{user?.email}</span>
          <button type="button" onClick={logout} className={styles.btnSecondary}>
            Log out
          </button>
        </nav>
      </header>

      <main className={styles.hero}>
        <h1 className={styles.title}>
          Ask anything from your documents
        </h1>
        <p className={styles.subtitle}>
          Upload PDFs and texts, then chat with an AI that answers using your content.
          Use the chat bubble in the corner to start.
        </p>
        <Link to="/admin" className={styles.cta}>
          Manage documents
        </Link>
      </main>

      <section className={styles.features}>
        <div className={styles.card}>
          <h3>RAG-powered</h3>
          <p>Answers are grounded in your uploaded documents, not generic knowledge.</p>
        </div>
        <div className={styles.card}>
          <h3>Simple upload</h3>
          <p>Add PDF or text files; we chunk and index them for fast retrieval.</p>
        </div>
        <div className={styles.card}>
          <h3>Chat history</h3>
          <p>All conversations are saved so you can revisit past answers.</p>
        </div>
      </section>

      <footer className={styles.footer}>
        <p>RAG Chatbot — Production-ready document Q&A</p>
      </footer>
    </div>
  )
}
