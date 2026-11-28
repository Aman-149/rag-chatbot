"""RAG: retrieve from FAISS, build context, call LLM."""
import os
from typing import Generator

from django.conf import settings
from documents.services import load_faiss_index

try:
    from langchain_google_genai import ChatGoogleGenerativeAI
    from langchain_core.prompts import ChatPromptTemplate
    from langchain_core.output_parsers import StrOutputParser
    from langchain_core.runnables import RunnablePassthrough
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


def get_rag_chain(user_id: int, streaming: bool = False):
    if not LANGCHAIN_AVAILABLE:
        raise RuntimeError("LangChain not installed")
    vectorstore = load_faiss_index(user_id)
    if not vectorstore:
        raise ValueError("No documents in knowledge base. Upload documents first.")
    retriever = vectorstore.as_retriever(search_kwargs={"k": 5})
    llm = get_llm(streaming=streaming)
    template = """Answer the question based only on the following context. If the context does not contain relevant information, say so. Be concise and accurate.

Context:
{context}

Question: {question}

Answer:"""
    prompt = ChatPromptTemplate.from_template(template)

    def format_docs(docs):
        return "\n\n".join(d.page_content for d in docs)

    chain = (
        {"context": retriever | format_docs, "question": RunnablePassthrough()}
        | prompt
        | llm
        | StrOutputParser()
    )
    return chain


def rag_query(question: str, user_id: int):
    """Non-streaming RAG query. Returns full response string."""
    chain = get_rag_chain(user_id=user_id, streaming=False)
    return chain.invoke(question)


def rag_query_stream(question: str, user_id: int):
    """Streaming RAG query. Yields chunks."""
    chain = get_rag_chain(user_id=user_id, streaming=True)
    for chunk in chain.stream(question):
        yield chunk
