from concurrent.futures import ThreadPoolExecutor

import pytest
from django.db import connection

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
