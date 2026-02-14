from rest_framework import serializers
from .models import ChatHistory


class ChatHistorySerializer(serializers.ModelSerializer):
    class Meta:
        model = ChatHistory
        fields = ("id", "user", "question", "response", "timestamp")
        read_only_fields = ("id", "user", "timestamp")


class ChatRequestSerializer(serializers.Serializer):
    question = serializers.CharField(max_length=4000, allow_blank=False)
