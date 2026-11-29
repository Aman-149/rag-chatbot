"""RAG: retrieve from FAISS, build context with history & sources, call LLM."""
import os
from typing import Generator, Iterable, List, Optional, Tuple

from django.conf import settings
from documents.services import load_faiss_index

try:
    from langchain_google_genai import ChatGoogleGenerativeAI
    from langchain_core.prompts import ChatPromptTemplate
    from langchain_core.output_parsers import StrOutputParser
    LANGCHAIN_AVAILABLE = True
except ImportError:
    LANGCHAIN_AVAILABLE = False


def get_llm(streaming=False):
    api_key = getattr(settings, "GEMINI_API_KEY", None) or os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise ValueError("GEMINI_API_KEY not set")
    return ChatGoogleGenerativeAI(
        model=getattr(settings, "GEMINI_CHAT_MODEL", "gemini-2.5-flash"),
        google_api_key=api_key,
        temperature=0.3,
    )


def format_docs(docs) -> str:
    if not docs:
        return "(No matching excerpts found in the selected documents.)"
    parts = []
    for d in docs:
        meta = getattr(d, "metadata", {}) or {}
        filename = meta.get("filename") or "document"
        parts.append(f"[{filename}]\n{d.page_content}")
    return "\n\n".join(parts)


def format_sources(docs) -> List[dict]:
    """Extract deduplicated source citation metadata from retrieved chunks."""
    sources = []
    seen = set()
    for d in docs:
        meta = getattr(d, "metadata", {}) or {}
        doc_id = meta.get("document_id")
        chunk_idx = meta.get("chunk_index")
        key = (doc_id, chunk_idx)
        if key in seen:
            continue
        seen.add(key)
        text = (getattr(d, "page_content", "") or "").strip()
        snippet = text[:200] + ("…" if len(text) > 200 else "")
        sources.append(
            {
                "document_id": doc_id,
                "filename": meta.get("filename") or "Document",
                "chunk_index": chunk_idx,
                "snippet": snippet,
            }
        )
    return sources


def format_chat_history(chat_history: Optional[Iterable[Tuple[str, str]]], max_turns: int = 6) -> str:
    """Format recent (question, response) turns for prompt context."""
    if not chat_history:
        return "None"
    turns = list(chat_history)[-max_turns:]
    if not turns:
        return "None"
    lines = []
    for q, a in turns:
        lines.append(f"User: {q}\nAssistant: {a}")
    return "\n\n".join(lines)


def _build_retrieval_query(
    question: str,
    chat_history: Optional[Iterable[Tuple[str, str]]] = None,
) -> str:
    """Combine the latest user turn with the current question for follow-up retrieval."""
    if not chat_history:
        return question
    turns = list(chat_history)
    if not turns:
        return question
    last_q, _ = turns[-1]
    if len(question) < 80 and last_q:
        return f"{last_q} {question}"
    return question


def retrieve_docs(
    user_id: int,
    question: str,
    chat_history: Optional[Iterable[Tuple[str, str]]] = None,
    document_ids: Optional[List[int]] = None,
    k: int = 5,
):
    """Load user's FAISS index and retrieve relevant chunks, optionally scoped to document_ids."""
    if not LANGCHAIN_AVAILABLE:
        raise RuntimeError("LangChain not installed")
    vectorstore = load_faiss_index(user_id)
    if not vectorstore:
        raise ValueError("No documents in knowledge base. Upload documents first.")

    query = _build_retrieval_query(question, chat_history)
    if document_ids:
        allowed = set(document_ids)
        return vectorstore.similarity_search(
            query,
            k=k,
            fetch_k=max(25, k * 6),
            filter=lambda meta: meta.get("document_id") in allowed,
        )
    return vectorstore.similarity_search(query, k=k)


def _build_prompt_and_llm(streaming: bool = False):
    llm = get_llm(streaming=streaming)
    template = """Answer the question based only on the following context and conversation history. If the context does not contain relevant information, say so. Be concise and accurate.

Conversation history:
{history}

Context:
{context}

Question: {question}

Answer:"""
    prompt = ChatPromptTemplate.from_template(template)
    return prompt | llm | StrOutputParser()


def rag_query(
    question: str,
    user_id: int,
    chat_history: Optional[Iterable[Tuple[str, str]]] = None,
    document_ids: Optional[List[int]] = None,
) -> Tuple[str, List[dict]]:
    """Non-streaming RAG query. Returns (answer_text, sources)."""
    docs = retrieve_docs(
        user_id=user_id,
        question=question,
        chat_history=chat_history,
        document_ids=document_ids,
    )
    chain = _build_prompt_and_llm(streaming=False)
    answer = chain.invoke(
        {
            "history": format_chat_history(chat_history),
            "context": format_docs(docs),
            "question": question,
        }
    )
    return answer, format_sources(docs)


def rag_query_stream(
    question: str,
    user_id: int,
    chat_history: Optional[Iterable[Tuple[str, str]]] = None,
    document_ids: Optional[List[int]] = None,
) -> Generator[Tuple[str, object], None, None]:
    """Streaming RAG query. Yields ('chunk', str) events followed by ('sources', list[dict])."""
    docs = retrieve_docs(
        user_id=user_id,
        question=question,
        chat_history=chat_history,
        document_ids=document_ids,
    )
    sources = format_sources(docs)
    chain = _build_prompt_and_llm(streaming=True)
    for chunk in chain.stream(
        {
            "history": format_chat_history(chat_history),
            "context": format_docs(docs),
            "question": question,
        }
    ):
        yield ("chunk", chunk)
    yield ("sources", sources)
