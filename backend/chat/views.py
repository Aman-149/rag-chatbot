"""Chat: RAG query (JSON and streaming), sessions, and history."""
import json
from django.http import StreamingHttpResponse
from rest_framework import status
from rest_framework.generics import ListAPIView, ListCreateAPIView, RetrieveDestroyAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .models import ChatHistory, ChatSession
from .rag_service import rag_query, rag_query_stream
from .serializers import (
    ChatHistorySerializer,
    ChatRequestSerializer,
    ChatSessionDetailSerializer,
    ChatSessionSerializer,
)


def _resolve_session(user, session_id, question: str):
    """Fetch an existing user session or create a new one titled from the question."""
    if session_id is not None:
        session = ChatSession.objects.filter(id=session_id, user=user).first()
        if not session:
            return None, Response({"error": "Chat session not found."}, status=status.HTTP_404_NOT_FOUND)
        return session, None
    title = (question[:60] + "…") if len(question) > 60 else question
    session = ChatSession.objects.create(user=user, title=title or "New chat")
    return session, None


def _get_session_turns(session: ChatSession):
    return list(
        session.messages.order_by("timestamp", "id").values_list("question", "response")
    )


def _save_turn(user, session: ChatSession, question: str, response_text: str, sources: list):
    record = ChatHistory.objects.create(
        user=user,
        session=session,
        question=question,
        response=response_text,
        sources=sources,
    )
    if session.title == "New chat" and question:
        session.title = (question[:60] + "…") if len(question) > 60 else question
    session.save(update_fields=["title", "updated_at"])
    return record


class ChatView(APIView):
    """POST: send question, get RAG response with sources. Save to session history."""
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "chat"

    def post(self, request):
        ser = ChatRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        question = ser.validated_data["question"].strip()
        if not question:
            return Response({"error": "Question is required."}, status=status.HTTP_400_BAD_REQUEST)

        session_id = ser.validated_data.get("session_id")
        document_ids = ser.validated_data.get("document_ids") or None

        session, err_res = _resolve_session(request.user, session_id, question)
        if err_res:
            return err_res

        history_turns = _get_session_turns(session)
        try:
            answer, sources = rag_query(
                question,
                request.user.id,
                chat_history=history_turns,
                document_ids=document_ids,
            )
        except ValueError as e:
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({"error": f"RAG error: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        record = _save_turn(request.user, session, question, answer, sources)
        return Response(
            {
                "id": record.id,
                "session_id": session.id,
                "question": question,
                "response": answer,
                "sources": sources,
                "timestamp": record.timestamp.isoformat(),
            },
            status=status.HTTP_201_CREATED,
        )


class ChatStreamView(APIView):
    """POST: streaming RAG response (NDJSON). Emits session_id, chunks, and sources."""
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "chat"

    def post(self, request):
        ser = ChatRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        question = ser.validated_data["question"].strip()
        if not question:
            return Response({"error": "Question is required."}, status=status.HTTP_400_BAD_REQUEST)

        session_id = ser.validated_data.get("session_id")
        document_ids = ser.validated_data.get("document_ids") or None

        session, err_res = _resolve_session(request.user, session_id, question)
        if err_res:
            return err_res

        history_turns = _get_session_turns(session)
        user = request.user
        user_id = user.id

        def stream():
            full_response = []
            sources = []
            yield json.dumps({"session_id": session.id}) + "\n"
            try:
                for event_type, payload in rag_query_stream(
                    question,
                    user_id,
                    chat_history=history_turns,
                    document_ids=document_ids,
                ):
                    if event_type == "chunk":
                        full_response.append(payload)
                        yield json.dumps({"chunk": payload}) + "\n"
                    elif event_type == "sources":
                        sources = payload
                        yield json.dumps({"sources": sources}) + "\n"

                response_text = "".join(full_response)
                _save_turn(user, session, question, response_text, sources)
            except Exception as e:
                yield json.dumps({"error": str(e)}) + "\n"

        return StreamingHttpResponse(
            stream(),
            content_type="application/x-ndjson",
        )


class ChatHistoryListView(ListAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = ChatHistorySerializer

    def get_queryset(self):
        return ChatHistory.objects.filter(user=self.request.user).order_by("-timestamp", "-id")


class ChatSessionListCreateView(ListCreateAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = ChatSessionSerializer

    def get_queryset(self):
        return ChatSession.objects.filter(user=self.request.user).order_by("-updated_at", "-id")

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)


class ChatSessionDetailView(RetrieveDestroyAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = ChatSessionDetailSerializer

    def get_queryset(self):
        return ChatSession.objects.filter(user=self.request.user).prefetch_related("messages")
