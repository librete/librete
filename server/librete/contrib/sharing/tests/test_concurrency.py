from concurrent.futures import ThreadPoolExecutor

import pytest
from django.db import connection

from librete.contrib.sharing.models import CategoryShare
from librete.contrib.sync.models import Change
from librete.tests.factories import CategoryFactory, ShareFactory, UserFactory


@pytest.mark.skipif(connection.vendor == "sqlite", reason="SQLite serializes all writes")
@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_people_sharing_with_each_other_write_without_deadlocks(client_for):
    people = UserFactory.create_batch(3)
    categories = [CategoryFactory(author=person) for person in people]
    for category in categories:
        for person in people:
            if person != category.author:
                ShareFactory(category=category, user=person)

    def write(person):
        client = client_for(person)
        codes = []
        try:
            for number in range(12):
                category, other = categories[number % 3], categories[(number + 1) % 3]
                note = client.post(
                    "/api/notes/", {"name": "x", "text": "x", "category": category.id}
                )
                moved = client.patch(f"/api/notes/{note.json()['id']}/", {"category": other.id})
                codes += [note.status_code, moved.status_code]
        finally:
            connection.close()
        return codes

    with ThreadPoolExecutor(3) as pool:
        results = list(pool.map(write, people))
    assert results == [[201, 200] * 12] * 3
    assert Change.objects.filter(type="notes", op="upsert").count() == 3 * 36


@pytest.mark.skipif(connection.vendor == "sqlite", reason="SQLite serializes all writes")
@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_joining_and_leaving_while_others_write(client_for):
    """However it interleaves, a member's change log ends up matching what they may see."""
    owner, member = UserFactory.create_batch(2)
    category = CategoryFactory(author=owner)
    shares = f"/api/categories/{category.pk}/shares/"

    def write():
        client = client_for(owner)
        try:
            return [
                client.post(
                    "/api/notes/", {"name": "x", "text": "x", "category": category.pk}
                ).status_code
                for _ in range(30)
            ]
        finally:
            connection.close()

    def come_and_go():
        client = client_for(member)
        codes = []
        try:
            for round in range(6):
                share = ShareFactory(category=category, user=member, accepted_at=None)
                codes.append(client.post(f"/api/invitations/{share.pk}/accept/").status_code)
                if round < 5:
                    codes.append(client.delete(f"{shares}{share.pk}/").status_code)
        finally:
            connection.close()
        return codes

    with ThreadPoolExecutor(2) as pool:
        written, visits = pool.submit(write), pool.submit(come_and_go)
        assert written.result() == [201] * 30
        assert visits.result() == [204] * 11

    assert CategoryShare.objects.get().user == member
    log = Change.objects.filter(user=member, type="notes")
    assert set(log.values_list("op", flat=True)) == {"upsert"}
    assert log.count() == 30

    client_for(member).delete(f"{shares}{CategoryShare.objects.get().pk}/")
    assert set(log.values_list("op", flat=True)) == {"delete"}
