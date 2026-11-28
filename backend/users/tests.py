"""Tests for user authentication (username and email login)."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

User = get_user_model()


class LoginTests(APITestCase):
    """Verify JWT login works with both username and email (case-insensitive)."""

    def setUp(self):
        self.login_url = reverse("token_obtain_pair")
        self.password = "StrongPass123!"
        self.user = User.objects.create_user(
            username="alice",
            email="Alice@Example.com",
            password=self.password,
        )

    def test_login_with_username(self):
        response = self.client.post(
            self.login_url,
            {"username": "alice", "password": self.password},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("access", response.data)
        self.assertIn("refresh", response.data)
        self.assertEqual(response.data["user"]["username"], "alice")
        self.assertEqual(response.data["user"]["email"], "Alice@example.com")

    def test_login_with_email_exact_and_case_insensitive(self):
        for email_input in ("Alice@Example.com", "alice@example.com", "ALICE@EXAMPLE.COM"):
            with self.subTest(email=email_input):
                response = self.client.post(
                    self.login_url,
                    {"username": email_input, "password": self.password},
                    format="json",
                )
                self.assertEqual(response.status_code, status.HTTP_200_OK)
                self.assertIn("access", response.data)
                self.assertEqual(response.data["user"]["id"], self.user.id)

    def test_login_with_invalid_password_fails(self):
        response = self.client.post(
            self.login_url,
            {"username": "alice@example.com", "password": "WrongPassword!"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
