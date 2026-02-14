from django.contrib import admin
from .models import Document


@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = ("id", "original_filename", "uploaded_by", "created_at")
    list_filter = ("uploaded_by",)
    search_fields = ("original_filename",)
