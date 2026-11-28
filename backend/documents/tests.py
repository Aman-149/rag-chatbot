"""Tests for document upload validation and cross-user isolation."""
import tempfile
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from langchain_core.embeddings import Embeddings
from rest_framework import status
from rest_framework.test import APITestCase

from .models import Document
from .services import load_faiss_index

User = get_user_model()


class DeterministicFakeEmbeddings(Embeddings):
    """Deterministic local embeddings for testing FAISS without OpenAI calls."""

    dim = 8

    def _embed(self, text: str) -> list[float]:
        vec = [0.0] * self.dim
        for idx, ch in enumerate(text.encode("utf-8")):
            vec[idx % self.dim] += (ch % 31) / 31.0
        norm = sum(v * v for v in vec) ** 0.5 or 1.0
        return [v / norm for v in vec]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._embed(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._embed(text)


class DocumentValidationAndIsolationTests(APITestCase):
    """Verify file validation and per-user document + FAISS isolation."""

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.media_dir = f"{self.temp_dir.name}/media"
        self.faiss_dir = f"{self.temp_dir.name}/faiss"
        self.override = override_settings(
            MEDIA_ROOT=self.media_dir,
            FAISS_INDEX_PATH=self.faiss_dir,
        )
        self.override.enable()

        self.user_a = User.objects.create_user(
            username="user_a",
            email="user_a@example.com",
            password="Password123!",
        )
        self.user_b = User.objects.create_user(
            username="user_b",
            email="user_b@example.com",
            password="Password123!",
        )
        self.list_create_url = reverse("document-list-create")

    def tearDown(self):
        self.override.disable()
        self.temp_dir.cleanup()

    def test_invalid_file_extension_rejected(self):
        self.client.force_authenticate(user=self.user_a)
        bad_file = SimpleUploadedFile(
            "malware.exe",
            b"not allowed",
            content_type="application/octet-stream",
        )
        response = self.client.post(
            self.list_create_url,
            {"file": bad_file},
            format="multipart",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Allowed types", response.data["error"])
        self.assertEqual(Document.objects.count(), 0)

    @override_settings(MAX_UPLOAD_SIZE=64)
    def test_file_exceeding_max_upload_size_rejected(self):
        self.client.force_authenticate(user=self.user_a)
        oversized_file = SimpleUploadedFile(
            "large.txt",
            b"x" * 128,
            content_type="text/plain",
        )
        response = self.client.post(
            self.list_create_url,
            {"file": oversized_file},
            format="multipart",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("File too large", response.data["error"])
        self.assertEqual(Document.objects.count(), 0)

    @patch("documents.services.get_embeddings", return_value=DeterministicFakeEmbeddings())
    def test_cross_user_document_and_faiss_isolation(self, _mock_embeddings):
        # User A uploads a document
        self.client.force_authenticate(user=self.user_a)
        doc_a_file = SimpleUploadedFile(
            "secret_a.txt",
            b"Confidential roadmap for Project Alpha.",
            content_type="text/plain",
        )
        upload_a = self.client.post(
            self.list_create_url,
            {"file": doc_a_file},
            format="multipart",
        )
        self.assertEqual(upload_a.status_code, status.HTTP_201_CREATED)
        doc_a_id = upload_a.data["id"]

        # User B cannot see User A's document in list
        self.client.force_authenticate(user=self.user_b)
        list_b = self.client.get(self.list_create_url)
        self.assertEqual(list_b.status_code, status.HTTP_200_OK)
        self.assertEqual(list_b.data, [])

        # User B cannot delete User A's document
        detail_url = reverse("document-detail", kwargs={"pk": doc_a_id})
        delete_b = self.client.delete(detail_url)
        self.assertEqual(delete_b.status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(Document.objects.filter(pk=doc_a_id).exists())

        # User B has no FAISS index yet
        self.assertIsNone(load_faiss_index(self.user_b.id))

        # User B uploads their own document; FAISS retrieval stays isolated per user
        doc_b_file = SimpleUploadedFile(
            "notes_b.txt",
            b"Public notes for Project Beta.",
            content_type="text/plain",
        )
        upload_b = self.client.post(
            self.list_create_url,
            {"file": doc_b_file},
            format="multipart",
        )
        self.assertEqual(upload_b.status_code, status.HTTP_201_CREATED)

        index_a = load_faiss_index(self.user_a.id)
        index_b = load_faiss_index(self.user_b.id)
        self.assertIsNotNone(index_a)
        self.assertIsNotNone(index_b)

        results_a = index_a.similarity_search("Project", k=5)
        results_b = index_b.similarity_search("Project", k=5)

        self.assertTrue(any("Project Alpha" in d.page_content for d in results_a))
        self.assertFalse(any("Project Beta" in d.page_content for d in results_a))
        self.assertTrue(any("Project Beta" in d.page_content for d in results_b))
        self.assertFalse(any("Project Alpha" in d.page_content for d in results_b))
