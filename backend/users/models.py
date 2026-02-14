"""User model - id, email, password (and username for Django auth)."""
from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Custom user with email as primary identifier."""
    email = models.EmailField(unique=True)

    class Meta:
        db_table = "users_user"

    def __str__(self):
        return self.email
