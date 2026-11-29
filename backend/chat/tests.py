"""Tests for chat RAG isolation and paginated chat history."""
import tempfile
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from langchain_core.embeddings import Embeddings
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from rest_framework import status
from rest_framework.test import APITestCase

from .models import ChatHistory

User = get_user_model()


class FakeEmbeddings(Embeddings):
    """Deterministic local embeddings for testing RAG without OpenAI calls."""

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


class ChatIsolationAndPaginationTests(APITestCase):
    """Verify cross-user RAG query isolation and paginated chat history."""

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.override = override_settings(
            MEDIA_ROOT=f"{self.temp_dir.name}/media",
            FAISS_INDEX_PATH=f"{self.temp_dir.name}/faiss",
        )
        self.override.enable()

        self.user_a = User.objects.create_user(
            username="chat_user_a",
            email="chat_a@example.com",
            password="Password123!",
        )
        self.user_b = User.objects.create_user(
            username="chat_user_b",
            email="chat_b@example.com",
            password="Password123!",
        )
        self.chat_url = reverse("chat")
        self.history_url = reverse("chat-history")
        self.doc_url = reverse("document-list-create")

    def tearDown(self):
        self.override.disable()
        self.temp_dir.cleanup()

    @patch("documents.services.get_embeddings", return_value=FakeEmbeddings())
    @patch("chat.rag_service.get_llm")
    def test_user_b_cannot_query_user_a_documents(self, mock_get_llm, _mock_embeddings):
        mock_get_llm.return_value = GenericFakeChatModel(
            messages=iter(["Answer from User A docs."])
        )

        # User A uploads a document
        self.client.force_authenticate(user=self.user_a)
        doc_file = SimpleUploadedFile(
            "a_only.txt",
            b"Secret info belonging strictly to User A.",
            content_type="text/plain",
        )
        upload_res = self.client.post(self.doc_url, {"file": doc_file}, format="multipart")
        self.assertEqual(upload_res.status_code, status.HTTP_201_CREATED)

        # User A can query their own document
        res_a = self.client.post(
            self.chat_url,
            {"question": "What is the secret info?"},
            format="json",
        )
        self.assertEqual(res_a.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res_a.data["response"], "Answer from User A docs.")

        # User B has no documents and cannot retrieve User A's documents
        self.client.force_authenticate(user=self.user_b)
        res_b = self.client.post(
            self.chat_url,
            {"question": "What is User A's secret info?"},
            format="json",
        )
        self.assertEqual(res_b.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("No documents in knowledge base", res_b.data["error"])

    def test_chat_history_paginated(self):
        # Create 25 records for User A and 5 for User B
        for i in range(25):
            ChatHistory.objects.create(
                user=self.user_a,
                question=f"Question {i}",
                response=f"Response {i}",
            )
        for i in range(5):
            ChatHistory.objects.create(
                user=self.user_b,
                question=f"Other Question {i}",
                response=f"Other Response {i}",
            )

        self.client.force_authenticate(user=self.user_a)

        page1 = self.client.get(self.history_url)
        self.assertEqual(page1.status_code, status.HTTP_200_OK)
        self.assertEqual(page1.data["count"], 25)
        self.assertIsNotNone(page1.data["next"])
        self.assertIsNone(page1.data["previous"])
        self.assertEqual(len(page1.data["results"]), 20)
        self.assertEqual(page1.data["results"][0]["question"], "Question 24")

        page2 = self.client.get(f"{self.history_url}?page=2")
        self.assertEqual(page2.status_code, status.HTTP_200_OK)
        self.assertEqual(page2.data["count"], 25)
        self.assertIsNone(page2.data["next"])
        self.assertIsNotNone(page2.data["previous"])
        self.assertEqual(len(page2.data["results"]), 5)
        self.assertEqual(page2.data["results"][-1]["question"], "Question 0")

    @patch("documents.services.get_embeddings", return_value=FakeEmbeddings())
    @patch("chat.rag_service.get_llm")
    def test_sessions_sources_and_document_scoping(self, mock_get_llm, _mock_embeddings):
        mock_get_llm.return_value = GenericFakeChatModel(
            messages=iter(["First answer.", "Follow-up answer."])
        )
        self.client.force_authenticate(user=self.user_a)

        doc1 = self.client.post(
            self.doc_url,
            {"file": SimpleUploadedFile("alpha.txt", b"Alpha project budget is 100k.", content_type="text/plain")},
            format="multipart",
        )
        doc2 = self.client.post(
            self.doc_url,
            {"file": SimpleUploadedFile("beta.txt", b"Beta project deadline is Friday.", content_type="text/plain")},
            format="multipart",
        )
        self.assertEqual(doc1.status_code, status.HTTP_201_CREATED)
        self.assertEqual(doc2.status_code, status.HTTP_201_CREATED)
        doc1_id = doc1.data["id"]

        # First turn scoped to doc1 creates a session and returns sources
        res1 = self.client.post(
            self.chat_url,
            {"question": "What is the budget?", "document_ids": [doc1_id]},
            format="json",
        )
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)
        session_id = res1.data["session_id"]
        self.assertIsNotNone(session_id)
        self.assertTrue(len(res1.data["sources"]) >= 1)
        self.assertTrue(all(s["document_id"] == doc1_id for s in res1.data["sources"]))

        # Follow-up turn reuses the same session
        res2 = self.client.post(
            self.chat_url,
            {"question": "Can you repeat that?", "session_id": session_id},
            format="json",
        )
        self.assertEqual(res2.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res2.data["session_id"], session_id)

        # Session detail lists both turns in order
        session_detail = self.client.get(reverse("chat-session-detail", args=[session_id]))
        self.assertEqual(session_detail.status_code, status.HTTP_200_OK)
        self.assertEqual(len(session_detail.data["messages"]), 2)
        self.assertEqual(session_detail.data["messages"][0]["question"], "What is the budget?")
        self.assertEqual(session_detail.data["messages"][1]["question"], "Can you repeat that?")
