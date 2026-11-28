"""Chat: RAG query (JSON and streaming), list history."""
import json
from rest_framework import status
from rest_framework.generics import ListAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from django.http import StreamingHttpResponse

from .models import ChatHistory
from .serializers import ChatHistorySerializer, ChatRequestSerializer
from .rag_service import rag_query, rag_query_stream


class ChatView(APIView):
    """POST: send question, get RAG response. Save to history."""
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "chat"

    def post(self, request):
        ser = ChatRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        question = ser.validated_data["question"].strip()
        if not question:
            return Response({"error": "Question is required."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            answer = rag_query(question, request.user.id)
        except ValueError as e:
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({"error": f"RAG error: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        record = ChatHistory.objects.create(
            user=request.user,
            question=question,
            response=answer,
        )
        return Response({
            "id": record.id,
            "question": question,
            "response": answer,
            "timestamp": record.timestamp.isoformat(),
        }, status=status.HTTP_201_CREATED)


class ChatStreamView(APIView):
    """POST: streaming RAG response. Saves to history after completion."""
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "chat"

    def post(self, request):
        ser = ChatRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        question = ser.validated_data["question"].strip()
        if not question:
            return Response({"error": "Question is required."}, status=status.HTTP_400_BAD_REQUEST)
        # Collect chunks to save; stream to client
        full_response = []

        user_id = request.user.id

        def stream():
            try:
                for chunk in rag_query_stream(question, user_id):
                    full_response.append(chunk)
                    yield json.dumps({"chunk": chunk}) + "\n"
                response_text = "".join(full_response)
                ChatHistory.objects.create(
                    user=request.user,
                    question=question,
                    response=response_text,
                )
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
