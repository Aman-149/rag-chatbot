"""Custom authentication backend supporting username or case-insensitive email."""
from django.contrib.auth import get_user_model
from django.contrib.auth.backends import ModelBackend
from django.db.models import Q

User = get_user_model()


class EmailOrUsernameBackend(ModelBackend):
    """Authenticate using either username or case-insensitive email."""

    def authenticate(self, request, username=None, password=None, **kwargs):
        identifier = username or kwargs.get(User.USERNAME_FIELD)
        if not identifier or not password:
            return None
        user = User.objects.filter(
            Q(username=identifier) | Q(email__iexact=identifier)
        ).first()
        if user and user.check_password(password) and self.user_can_authenticate(user):
            return user
        return None
