"""
RAG service layer: text extraction, chunking, embeddings, FAISS.
Uses LangChain and OpenAI (or configurable LLM).
"""
import os
from pathlib import Path
from typing import List, Optional

from django.conf import settings

# LangChain and embeddings
try:
    from langchain.text_splitter import RecursiveCharacterTextSplitter
    from langchain_community.vectorstores import FAISS
    from langchain_openai import OpenAIEmbeddings
    from langchain_core.documents import Document as LCDocument
    LANGCHAIN_AVAILABLE = True
except ImportError:
    LANGCHAIN_AVAILABLE = False
    RecursiveCharacterTextSplitter = None
    FAISS = None
    OpenAIEmbeddings = None
    LCDocument = None

# PDF/text extraction
try:
    import pypdf
    PYPDF_AVAILABLE = True
except ImportError:
    pypdf = None
    PYPDF_AVAILABLE = False


def get_embeddings():
    """Return OpenAI embeddings (or configurable alternative)."""
    if not LANGCHAIN_AVAILABLE or not OpenAIEmbeddings:
        raise RuntimeError("LangChain/OpenAI not installed. pip install langchain langchain-openai.")
    api_key = getattr(settings, "OPENAI_API_KEY", None) or os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise ValueError("OPENAI_API_KEY not set")
    return OpenAIEmbeddings(api_key=api_key, model="text-embedding-3-small")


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


def get_faiss_index_path() -> Path:
    path = Path(getattr(settings, "FAISS_INDEX_PATH", "") or str(Path(settings.BASE_DIR) / "data" / "faiss_index"))
    path.mkdir(parents=True, exist_ok=True)
    return path


def load_faiss_index():
    """Load existing FAISS index from disk if present."""
    index_path = get_faiss_index_path()
    index_file = index_path / "index.faiss"
    pkl_file = index_path / "index.pkl"
    if not index_file.exists() or not pkl_file.exists():
        return None
    embeddings = get_embeddings()
    return FAISS.load_local(str(index_path), embeddings, allow_dangerous_deserialization=True)


def save_faiss_index(vectorstore) -> None:
    """Persist FAISS index to disk."""
    index_path = get_faiss_index_path()
    vectorstore.save_local(str(index_path))


def add_documents_to_faiss(
    texts: List[str],
    metadatas: Optional[List[dict]] = None,
) -> None:
    """Add document chunks to FAISS (merge with existing if any)."""
    if not LANGCHAIN_AVAILABLE or not FAISS or not LCDocument:
        raise RuntimeError("LangChain/FAISS not available")
    embeddings = get_embeddings()
    docs = [LCDocument(page_content=t, metadata=metadatas[i] if metadatas else {}) for i, t in enumerate(texts)]
    existing = load_faiss_index()
    if existing:
        existing.add_documents(docs)
        save_faiss_index(existing)
    else:
        new_store = FAISS.from_documents(docs, embeddings)
        save_faiss_index(new_store)


def remove_document_chunks_from_faiss(document_id: int) -> None:
    """
    FAISS does not support native delete. Rebuild index excluding chunks for this document_id.
    """
    existing = load_faiss_index()
    if not existing:
        return
    # Get all documents from docstore and filter by metadata
    docstore = existing.docstore
    index_to_id = existing.index_to_docstore_id
    kept_docs = []
    for idx, doc_id in index_to_id.items():
        doc = docstore.search(doc_id)
        if doc and doc.metadata.get("document_id") != document_id:
            kept_docs.append(doc)
    index_path = get_faiss_index_path()
    if not kept_docs:
        for f in index_path.glob("*"):
            f.unlink()
        return
    embeddings = get_embeddings()
    new_store = FAISS.from_documents(kept_docs, embeddings)
    save_faiss_index(new_store)


def process_uploaded_document(file_path: str, original_filename: str, document_id: int) -> None:
    """Extract text, chunk, embed, and add to FAISS. Store metadata in index via doc id."""
    text = extract_text_from_file(file_path, original_filename)
    if not text.strip():
        raise ValueError("No text extracted from document")
    chunks = chunk_text(text)
    metadatas = [{"document_id": document_id, "chunk_index": i} for i in range(len(chunks))]
    add_documents_to_faiss(chunks, metadatas)
