# RAG Chatbot — Full-Stack Application

Production-ready landing page with an AI-powered RAG (Retrieval-Augmented Generation) chatbot. Users authenticate via JWT, upload documents (PDF/text), and chat with an LLM that answers from the knowledge base.

## Tech Stack

- **Backend:** Django, Django REST Framework, PostgreSQL, JWT (SimpleJWT), LangChain, OpenAI, FAISS
- **Frontend:** React (Vite), modern UI, floating chatbot widget

## Project Structure

```
RAG/
├── backend/
│   ├── config/           # Django settings, urls, wsgi
│   ├── users/            # Auth: register, login, JWT, profile
│   ├── documents/        # Upload, list, delete; RAG indexing (chunk, embed, FAISS)
│   ├── chat/             # RAG chat API, streaming, history
│   ├── manage.py
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── components/   # ChatWidget
│   │   ├── context/      # AuthContext
│   │   ├── pages/        # Landing, Login, Register, Admin
│   │   └── services/     # api (axios + JWT refresh)
│   ├── package.json
│   ├── vite.config.js
│   └── index.html
├── env.example            # Example env vars (backend + frontend)
├── API.md                 # API endpoint documentation
└── README.md
```

## Setup

### 1. Backend (Django)

```bash
cd backend
python -m venv venv
source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
# Edit .env: set DJANGO_SECRET_KEY, POSTGRES_*, OPENAI_API_KEY
```

**PostgreSQL:** Create database and user:

```sql
CREATE USER rag_user WITH PASSWORD 'rag_password';
CREATE DATABASE rag_db OWNER rag_user;
```

Run migrations:

```bash
python manage.py migrate
python manage.py createsuperuser  # optional, for Django admin
```

Create `data` and `media` dirs (FAISS and uploads):

```bash
mkdir -p data/faiss_index media
```

Run server:

```bash
python manage.py runserver
# or: gunicorn config.wsgi:application --bind 0.0.0.0:8000
```

### 2. Frontend (React)

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000. The dev server proxies `/api` and `/media` to the backend (see `vite.config.js`).

### 3. Environment Variables

- **Backend** (see `backend/.env.example`): `DJANGO_SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `POSTGRES_*`, `CORS_ORIGINS`, `OPENAI_API_KEY`, optional `OPENAI_CHAT_MODEL`, `FAISS_INDEX_PATH`, `DOCUMENT_CHUNK_SIZE`, `DOCUMENT_CHUNK_OVERLAP`.
- **Frontend:** `VITE_API_URL` — leave unset when using Vite proxy; set to backend URL (e.g. `http://localhost:8000`) when frontend is served from another origin.

## Features

- **Auth:** Register, login (username/password), JWT access + refresh; protected routes.
- **Landing:** Authenticated users see landing + floating chatbot.
- **Chatbot:** RAG over uploaded documents; streaming responses; typing indicator; chat history in DB and “History” in widget.
- **Admin (Knowledge Base):** Upload PDF/txt/md; list and delete; on upload: extract text → chunk → embed → FAISS; metadata in PostgreSQL.

## API Summary

See **API.md** for full endpoint documentation.

- `POST /api/auth/register/` — register
- `POST /api/auth/login/` — JWT (access, refresh, user)
- `GET /api/auth/me/` — current user (Bearer)
- `GET/POST /api/documents/` — list, upload
- `DELETE /api/documents/<id>/` — delete
- `POST /api/chat/` — RAG response (JSON)
- `POST /api/chat/stream/` — RAG streaming (NDJSON)
- `GET /api/chat/history/` — past chats

## Database Models

- **User:** id, email, username, password (Django AbstractUser).
- **Document:** id, file, uploaded_by, created_at, original_filename.
- **ChatHistory:** id, user, question, response, timestamp.

All relevant API endpoints require authentication (JWT) except register and login.
