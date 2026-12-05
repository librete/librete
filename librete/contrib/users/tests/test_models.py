import pytest

from librete.contrib.users.models import User


@pytest.mark.django_db
def test_create_user_normalizes_email_and_hashes_password():
    user = User.objects.create_user("Someone@EXAMPLE.com", "s3cret-pass")
    assert user.email == "Someone@example.com"
    assert user.check_password("s3cret-pass")
    assert not user.is_staff
    assert not user.is_superuser


@pytest.mark.django_db
def test_create_user_without_password_is_unusable():
    assert not User.objects.create_user("nopass@example.com").has_usable_password()


@pytest.mark.django_db
def test_create_user_requires_email():
    with pytest.raises(ValueError, match="email"):
        User.objects.create_user("", "s3cret-pass")


@pytest.mark.django_db
def test_create_superuser():
    user = User.objects.create_superuser("admin@example.com", "s3cret-pass")
    assert user.is_staff
    assert user.is_superuser


@pytest.mark.django_db
@pytest.mark.parametrize("flag", ["is_staff", "is_superuser"])
def test_create_superuser_rejects_missing_flags(flag):
    with pytest.raises(ValueError, match="Superuser"):
        User.objects.create_superuser("admin@example.com", "s3cret-pass", **{flag: False})
