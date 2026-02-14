from django.contrib import admin
from .models import ChatHistory


@admin.register(ChatHistory)
class ChatHistoryAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "question_preview", "timestamp")
    list_filter = ("user",)
    search_fields = ("question", "response")

    def question_preview(self, obj):
        return (obj.question[:50] + "...") if len(obj.question) > 50 else obj.question
    question_preview.short_description = "Question"
