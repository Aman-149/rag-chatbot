"""Document upload, list, delete. On upload: extract text, chunk, embed, store in FAISS."""
import os
from django.conf import settings
from rest_framework import status
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Document
from .serializers import DocumentSerializer
from .services import process_uploaded_document, remove_document_chunks_from_faiss


class DocumentListCreateView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = (MultiPartParser, FormParser)

    def get(self, request):
        qs = Document.objects.filter(uploaded_by=request.user).order_by("-created_at")
        serializer = DocumentSerializer(qs, many=True)
        return Response(serializer.data)

    def post(self, request):
        file_obj = request.FILES.get("file")
        if not file_obj:
            return Response(
                {"error": "No file provided. Use form field 'file'."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        allowed = (".pdf", ".txt", ".md", ".text")
        if not any(file_obj.name.lower().endswith(ext) for ext in allowed):
            return Response(
                {"error": f"Allowed types: {', '.join(allowed)}"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        max_size = getattr(settings, "MAX_UPLOAD_SIZE", 10 * 1024 * 1024)
        if file_obj.size > max_size:
            return Response(
                {"error": f"File too large. Maximum size is {max_size // (1024 * 1024)} MB."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        doc = Document.objects.create(
            file=file_obj,
            uploaded_by=request.user,
            original_filename=file_obj.name,
        )
        try:
            process_uploaded_document(
                doc.file.path,
                doc.original_filename,
                doc.id,
                request.user.id,
            )
        except Exception as e:
            if doc.file and os.path.isfile(doc.file.path):
                doc.file.delete(save=False)
            doc.delete()
            return Response(
                {"error": f"Processing failed: {str(e)}"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(DocumentSerializer(doc).data, status=status.HTTP_201_CREATED)


class DocumentDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get_object(self, request, pk):
        return Document.objects.filter(uploaded_by=request.user).get(pk=pk)

    def delete(self, request, pk):
        try:
            doc = self.get_object(request, pk)
        except Document.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        remove_document_chunks_from_faiss(request.user.id, doc.id)
        if doc.file and os.path.isfile(doc.file.path):
            doc.file.delete(save=False)
        doc.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
