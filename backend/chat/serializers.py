from rest_framework import serializers
from .models import ChatHistory, ChatSession


class ChatHistorySerializer(serializers.ModelSerializer):
    class Meta:
        model = ChatHistory
        fields = ("id", "user", "session", "question", "response", "sources", "timestamp")
        read_only_fields = ("id", "user", "session", "sources", "timestamp")


class ChatSessionSerializer(serializers.ModelSerializer):
    message_count = serializers.IntegerField(source="messages.count", read_only=True)

    class Meta:
        model = ChatSession
        fields = ("id", "title", "created_at", "updated_at", "message_count")
        read_only_fields = ("id", "created_at", "updated_at", "message_count")


class ChatSessionDetailSerializer(serializers.ModelSerializer):
    messages = serializers.SerializerMethodField()

    class Meta:
        model = ChatSession
        fields = ("id", "title", "created_at", "updated_at", "messages")
        read_only_fields = ("id", "created_at", "updated_at", "messages")

    def get_messages(self, obj):
        qs = obj.messages.order_by("timestamp", "id")
        return ChatHistorySerializer(qs, many=True).data


class ChatRequestSerializer(serializers.Serializer):
    question = serializers.CharField(max_length=4000, allow_blank=False)
    session_id = serializers.IntegerField(required=False, allow_null=True)
    document_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        allow_empty=True,
    )
