import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import styles from './Navbar.module.css'

export default function Navbar() {
  const { user, logout } = useAuth()
  const { pathname } = useLocation()
  const initial = (user?.username || user?.email || 'U')[0].toUpperCase()

  return (
    <header className={styles.header}>
      <Link to="/" className={styles.brand}>
        <span className={styles.logoMark} aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
          </svg>
        </span>
        <span>RAG Studio</span>
      </Link>

      <nav className={styles.nav}>
        <Link to="/" className={`${styles.navLink} ${pathname === '/' ? styles.navLinkActive : ''}`}>
          Workspace
        </Link>
        <Link to="/admin" className={`${styles.navLink} ${pathname === '/admin' ? styles.navLinkActive : ''}`}>
          Knowledge Base
        </Link>
      </nav>

      <div className={styles.userArea}>
        <div className={styles.userPill} title={user?.email || user?.username}>
          <span className={styles.avatar}>{initial}</span>
          <span className={styles.userText}>{user?.email || user?.username}</span>
        </div>
        <button type="button" onClick={logout} className={styles.logoutBtn}>
          Log out
        </button>
      </div>
    </header>
  )
}
