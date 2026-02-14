"""Document model for uploaded files and metadata."""
from django.conf import settings
from django.db import models


def document_upload_path(instance, filename):
    return f"documents/{instance.uploaded_by_id}/{filename}"


class Document(models.Model):
    id = models.BigAutoField(primary_key=True)
    file = models.FileField(upload_to=document_upload_path)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="documents",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    original_filename = models.CharField(max_length=255, blank=True)

    class Meta:
        db_table = "documents_document"
        ordering = ["-created_at"]

    def __str__(self):
        return self.original_filename or self.file.name
