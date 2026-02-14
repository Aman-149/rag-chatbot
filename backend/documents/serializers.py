from rest_framework import serializers
from .models import Document


class DocumentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Document
        fields = ("id", "file", "original_filename", "uploaded_by", "created_at")
        read_only_fields = ("id", "uploaded_by", "created_at", "original_filename")
