# API Endpoint Documentation

Base URL: `http://localhost:8000` (or your backend origin).

All endpoints under `/api/` except auth register/login require **JWT authentication**:  
`Authorization: Bearer <access_token>`.

---

## Health

| Method | Endpoint       | Auth | Description   |
|--------|----------------|------|---------------|
| GET    | `/api/health/` | No   | Returns "ok". |

---

## Authentication

| Method | Endpoint                    | Auth | Description |
|--------|-----------------------------|------|-------------|
| POST   | `/api/auth/register/`       | No   | Register.   |
| POST   | `/api/auth/login/`          | No   | Login.      |
| POST   | `/api/auth/token/refresh/`  | No   | Refresh JWT.|
| GET    | `/api/auth/me/`             | Yes  | Current user. |

### Register

**Request:** `POST /api/auth/register/`

```json
{
  "username": "jane",
  "email": "jane@example.com",
  "password": "securepass123",
  "password_confirm": "securepass123"
}
```

**Response:** `201`

```json
{
  "user": { "id": 1, "username": "jane", "email": "jane@example.com" },
  "access": "<access_token>",
  "refresh": "<refresh_token>"
}
```

### Login

**Request:** `POST /api/auth/login/`

```json
{
  "username": "jane",
  "password": "securepass123"
}
```

**Response:** `200`

```json
{
  "user": { "id": 1, "username": "jane", "email": "jane@example.com" },
  "access": "<access_token>",
  "refresh": "<refresh_token>"
}
```

### Refresh token

**Request:** `POST /api/auth/token/refresh/`

```json
{ "refresh": "<refresh_token>" }
```

**Response:** `200`

```json
{ "access": "<new_access_token>" }
```

### Me

**Request:** `GET /api/auth/me/`  
**Headers:** `Authorization: Bearer <access_token>`

**Response:** `200`

```json
{ "id": 1, "username": "jane", "email": "jane@example.com" }
```

---

## Documents (Knowledge Base)

| Method | Endpoint                  | Auth | Description      |
|--------|---------------------------|------|------------------|
| GET    | `/api/documents/`         | Yes  | List my docs.    |
| POST   | `/api/documents/`         | Yes  | Upload document. |
| DELETE | `/api/documents/<id>/`    | Yes  | Delete document. |

### List documents

**Request:** `GET /api/documents/`

**Response:** `200`

```json
[
  {
    "id": 1,
    "file": "/media/documents/1/sample.pdf",
    "original_filename": "sample.pdf",
    "uploaded_by": 1,
    "created_at": "2025-02-14T12:00:00Z"
  }
]
```

### Upload document

**Request:** `POST /api/documents/`  
**Content-Type:** `multipart/form-data`  
**Body:** form field `file` (PDF, .txt, or .md).

**Response:** `201`

```json
{
  "id": 1,
  "file": "/media/documents/1/sample.pdf",
  "original_filename": "sample.pdf",
  "uploaded_by": 1,
  "created_at": "2025-02-14T12:00:00Z"
}
```

**Errors:** `400` — no file, unsupported type, or processing failure (e.g. no text extracted).

### Delete document

**Request:** `DELETE /api/documents/<id>/`  
**Response:** `204` (no body). Removes file, metadata, and its chunks from FAISS.

---

## Chat

| Method | Endpoint             | Auth | Description           |
|--------|----------------------|------|-----------------------|
| POST   | `/api/chat/`         | Yes  | RAG response (JSON).  |
| POST   | `/api/chat/stream/`  | Yes  | RAG response (stream).|
| GET    | `/api/chat/history/` | Yes  | List my chat history. |

### Chat (non-streaming)

**Request:** `POST /api/chat/`

```json
{ "question": "What is the refund policy?" }
```

**Response:** `201`

```json
{
  "id": 42,
  "question": "What is the refund policy?",
  "response": "According to the document, refunds are allowed within 30 days...",
  "timestamp": "2025-02-14T12:00:00Z"
}
```

**Errors:** `400` if question missing or no documents in knowledge base; `500` on RAG/LLM errors.

### Chat (streaming)

**Request:** `POST /api/chat/stream/`  
**Body:** same as above, `{ "question": "..." }`.

**Response:** `200`  
**Content-Type:** `application/x-ndjson`  
Body is newline-delimited JSON; each line is an object:

- `{"chunk": "partial text"}` — append to the answer.
- `{"error": "message"}` — error during stream.

The server saves the full response to `ChatHistory` after the stream completes.

### Chat history

**Request:** `GET /api/chat/history/`

**Response:** `200`

```json
[
  {
    "id": 42,
    "user": 1,
    "question": "What is the refund policy?",
    "response": "According to the document...",
    "timestamp": "2025-02-14T12:00:00Z"
  }
]
```

List is ordered by `timestamp` descending; typically limited (e.g. last 100).
