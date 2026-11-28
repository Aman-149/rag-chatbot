"""
RAG service layer: text extraction, chunking, embeddings, FAISS.
Uses LangChain and Google Gemini.
"""
import fcntl
import os
import shutil
from contextlib import contextmanager
from pathlib import Path
from typing import List, Optional

from django.conf import settings

# LangChain and embeddings
try:
    from langchain.text_splitter import RecursiveCharacterTextSplitter
    from langchain_community.vectorstores import FAISS
    from langchain_google_genai import GoogleGenerativeAIEmbeddings
    from langchain_core.documents import Document as LCDocument
    LANGCHAIN_AVAILABLE = True
except ImportError:
    LANGCHAIN_AVAILABLE = False
    RecursiveCharacterTextSplitter = None
    FAISS = None
    GoogleGenerativeAIEmbeddings = None
    LCDocument = None

# PDF/text extraction
try:
    import pypdf
    PYPDF_AVAILABLE = True
except ImportError:
    pypdf = None
    PYPDF_AVAILABLE = False


def get_embeddings():
    """Return Google Gemini embeddings."""
    if not LANGCHAIN_AVAILABLE or not GoogleGenerativeAIEmbeddings:
        raise RuntimeError("LangChain/Google GenAI not installed. pip install langchain langchain-google-genai.")
    api_key = getattr(settings, "GEMINI_API_KEY", None) or os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise ValueError("GEMINI_API_KEY not set")
    return GoogleGenerativeAIEmbeddings(
        model=getattr(settings, "GEMINI_EMBEDDING_MODEL", "models/gemini-embedding-001"),
        google_api_key=api_key,
    )


def extract_text_from_file(file_path: str, filename: str) -> str:
    """Extract text from PDF or .txt file."""
    ext = os.path.splitext(filename)[1].lower()
    with open(file_path, "rb") as f:
        if ext == ".pdf":
            if not PYPDF_AVAILABLE:
                raise ValueError("PDF support requires pypdf: pip install pypdf")
            reader = pypdf.PdfReader(f)
            return "\n".join(page.extract_text() or "" for page in reader.pages)
        if ext in (".txt", ".text", ".md"):
            return f.read().decode("utf-8", errors="replace")
    raise ValueError(f"Unsupported file type: {ext}")


def chunk_text(
    text: str,
    chunk_size: Optional[int] = None,
    chunk_overlap: Optional[int] = None,
) -> List[str]:
    """Split text into chunks for embedding."""
    chunk_size = chunk_size or getattr(settings, "DOCUMENT_CHUNK_SIZE", 1000)
    chunk_overlap = chunk_overlap or getattr(settings, "DOCUMENT_CHUNK_OVERLAP", 200)
    if not LANGCHAIN_AVAILABLE or not RecursiveCharacterTextSplitter:
        # Fallback: simple split
        chunks = []
        start = 0
        while start < len(text):
            end = min(start + chunk_size, len(text))
            chunks.append(text[start:end])
            start = end - chunk_overlap
            if start >= len(text):
                break
        return chunks
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        length_function=len,
    )
    return splitter.split_text(text)


def get_base_faiss_path() -> Path:
    path = Path(getattr(settings, "FAISS_INDEX_PATH", "") or str(Path(settings.BASE_DIR) / "data" / "faiss_index"))
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_faiss_index_path(user_id: int) -> Path:
    return get_base_faiss_path() / f"user_{user_id}"


@contextmanager
def _user_faiss_lock(user_id: int):
    """Acquire an exclusive file lock for a user's FAISS index."""
    lock_path = get_base_faiss_path() / f".user_{user_id}.lock"
    with open(lock_path, "a+") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def load_faiss_index(user_id: int):
    """Load existing per-user FAISS index from disk if present."""
    index_path = get_faiss_index_path(user_id)
    index_file = index_path / "index.faiss"
    pkl_file = index_path / "index.pkl"
    if not index_file.exists() or not pkl_file.exists():
        return None
    embeddings = get_embeddings()
    return FAISS.load_local(str(index_path), embeddings, allow_dangerous_deserialization=True)


def save_faiss_index(vectorstore, user_id: int) -> None:
    """Persist per-user FAISS index to disk."""
    index_path = get_faiss_index_path(user_id)
    index_path.mkdir(parents=True, exist_ok=True)
    vectorstore.save_local(str(index_path))


def add_documents_to_faiss(
    user_id: int,
    texts: List[str],
    metadatas: Optional[List[dict]] = None,
    ids: Optional[List[str]] = None,
) -> None:
    """Add document chunks to the user's FAISS index (merge with existing if any)."""
    if not LANGCHAIN_AVAILABLE or not FAISS or not LCDocument:
        raise RuntimeError("LangChain/FAISS not available")
    embeddings = get_embeddings()
    docs = [LCDocument(page_content=t, metadata=metadatas[i] if metadatas else {}) for i, t in enumerate(texts)]
    with _user_faiss_lock(user_id):
        existing = load_faiss_index(user_id)
        if existing:
            existing.add_documents(docs, ids=ids)
            save_faiss_index(existing, user_id)
        else:
            new_store = FAISS.from_documents(docs, embeddings, ids=ids)
            save_faiss_index(new_store, user_id)


def remove_document_chunks_from_faiss(user_id: int, document_id: int) -> None:
    """Delete chunks belonging to document_id from the user's FAISS index without re-embedding."""
    with _user_faiss_lock(user_id):
        existing = load_faiss_index(user_id)
        if not existing:
            return
        docstore = existing.docstore
        index_to_id = existing.index_to_docstore_id
        ids_to_delete = []
        for doc_id in index_to_id.values():
            doc = docstore.search(doc_id)
            if doc and getattr(doc, "metadata", None) and doc.metadata.get("document_id") == document_id:
                ids_to_delete.append(doc_id)
        if not ids_to_delete:
            return
        existing.delete(ids_to_delete)
        index_path = get_faiss_index_path(user_id)
        if not existing.index_to_docstore_id:
            shutil.rmtree(index_path, ignore_errors=True)
            return
        save_faiss_index(existing, user_id)


def process_uploaded_document(
    file_path: str,
    original_filename: str,
    document_id: int,
    user_id: int,
) -> None:
    """Extract text, chunk, embed, and add to the user's FAISS index."""
    text = extract_text_from_file(file_path, original_filename)
    if not text.strip():
        raise ValueError("No text extracted from document")
    chunks = chunk_text(text)
    metadatas = [
        {
            "user_id": user_id,
            "document_id": document_id,
            "filename": original_filename,
            "chunk_index": i,
        }
        for i in range(len(chunks))
    ]
    ids = [f"{document_id}:{i}" for i in range(len(chunks))]
    add_documents_to_faiss(user_id, chunks, metadatas, ids=ids)
