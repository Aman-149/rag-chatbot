from django.urls import path
from .views import ChatView, ChatStreamView, ChatHistoryListView

urlpatterns = [
    path("", ChatView.as_view(), name="chat"),
    path("stream/", ChatStreamView.as_view(), name="chat-stream"),
    path("history/", ChatHistoryListView.as_view(), name="chat-history"),
]
