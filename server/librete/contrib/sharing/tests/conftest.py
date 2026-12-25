import pytest

from librete.tests.factories import CategoryFactory, ShareFactory, UserFactory


@pytest.fixture
def owner(db):
    return UserFactory(first_name="Olga", last_name="Owner", time_zone="Europe/Sofia")


@pytest.fixture
def category(owner):
    return CategoryFactory(author=owner, name="Family")


@pytest.fixture
def owner_client(owner, client_for):
    return client_for(owner)


@pytest.fixture
def editor(category, client_for):
    return ShareFactory(category=category, user__first_name="Eddie").user


@pytest.fixture
def viewer(category, client_for):
    return ShareFactory(category=category, role="viewer").user
