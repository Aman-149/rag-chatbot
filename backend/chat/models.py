"""Chat history: user, question, response, timestamp."""
from django.conf import settings
from django.db import models


class ChatHistory(models.Model):
    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="chat_histories",
    )
    question = models.TextField()
    response = models.TextField()
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "chat_chathistory"
        ordering = ["-timestamp"]

    def __str__(self):
        return f"{self.user_id} @ {self.timestamp}"
