from django.urls import path
from .views import (
    ChatHistoryListView,
    ChatSessionDetailView,
    ChatSessionListCreateView,
    ChatStreamView,
    ChatView,
)

urlpatterns = [
    path("", ChatView.as_view(), name="chat"),
    path("stream/", ChatStreamView.as_view(), name="chat-stream"),
    path("history/", ChatHistoryListView.as_view(), name="chat-history"),
    path("sessions/", ChatSessionListCreateView.as_view(), name="chat-session-list"),
    path("sessions/<int:pk>/", ChatSessionDetailView.as_view(), name="chat-session-detail"),
]
