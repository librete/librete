from datetime import UTC, datetime, timedelta

import pytest

from librete.contrib.reminders.management.commands.send_reminders import clean_up_if_due
from librete.contrib.sync.models import Change
from librete.contrib.tasks.models import Task
from librete.contrib.tasks.services import delete_old_finished_tasks
from librete.tests.factories import CategoryFactory, TaskFactory

NOW = datetime(2030, 5, 31, 12, 0, tzinfo=UTC)


@pytest.fixture
def category(user):
    return CategoryFactory(author=user, delete_finished_after=30)


def finished(category, days, **kwargs):
    return TaskFactory(
        author=category.author,
        category=category,
        status=Task.Status.FINISHED,
        finished_at=NOW - timedelta(days=days),
        **kwargs,
    )


def left():
    return set(Task.objects.values_list("pk", flat=True))


@pytest.mark.django_db
def test_deletes_only_tasks_finished_longer_ago(user, category):
    old = finished(category, 31)
    recent = finished(category, 29)
    active = TaskFactory(author=user, category=category)
    unknown = finished(category, 31)
    Task.objects.filter(pk=unknown.pk).update(finished_at=None)
    elsewhere = finished(CategoryFactory(author=user), 400)

    assert delete_old_finished_tasks(NOW) == 1
    assert left() == {recent.pk, active.pk, unknown.pk, elsewhere.pk}
    change = Change.objects.get(user=user, type="tasks", object_id=old.pk)
    assert change.op == Change.Op.DELETE


@pytest.mark.django_db
def test_keeps_tasks_whose_subtasks_are_kept(user, category):
    root = finished(category, 40)
    child = finished(category, 40, parent=root)
    grandchild = TaskFactory(author=user, category=category, parent=child)
    leaf = finished(category, 40, parent=root)
    other = finished(category, 40)
    in_other_category = finished(CategoryFactory(author=user), 40, parent=other)
    done = finished(category, 40)
    done_child = finished(category, 40, parent=done)

    assert delete_old_finished_tasks(NOW) == 3
    assert left() == {root.pk, child.pk, grandchild.pk, other.pk, in_other_category.pk}
    assert not {leaf.pk, done.pk, done_child.pk} & left()


@pytest.mark.django_db
def test_worker_runs_it_every_hour(category):
    finished(category, 31)
    assert clean_up_if_due(NOW) == 1
    finished(category, 31)
    assert clean_up_if_due(NOW + timedelta(minutes=59)) is None
    assert clean_up_if_due(NOW + timedelta(hours=1)) == 1


@pytest.mark.django_db
def test_setting(auth_client):
    body = auth_client.post("/api/categories/", {"name": "Home"}).json()
    assert body["delete_finished_after"] is None
    url = f"/api/categories/{body['id']}/"
    response = auth_client.patch(url, {"delete_finished_after": 14}, format="json")
    assert response.json()["delete_finished_after"] == 14
    for invalid in (0, -1, 3651, "x"):
        response = auth_client.patch(url, {"delete_finished_after": invalid}, format="json")
        assert response.status_code == 400
        assert "delete_finished_after" in response.json()
    response = auth_client.patch(url, {"delete_finished_after": None}, format="json")
    assert response.json()["delete_finished_after"] is None
