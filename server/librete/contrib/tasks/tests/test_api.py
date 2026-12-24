from datetime import UTC, datetime

import pytest
import time_machine

from librete.contrib.tasks.models import Task
from librete.tests.factories import CategoryFactory, TaskFactory


@pytest.fixture
def category(user):
    return CategoryFactory(author=user)


@pytest.mark.django_db
def test_create_with_defaults(auth_client, category):
    response = auth_client.post("/api/tasks/", {"name": "Buy milk", "category": category.id})
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["status"] == "active"
    assert body["priority"] == ""
    assert body["start_date"] is None
    assert body["parent"] is None


@pytest.mark.django_db
def test_invalid_choices(auth_client, category):
    response = auth_client.post(
        "/api/tasks/",
        {"name": "x", "category": category.id, "priority": "urgent", "status": "done"},
    )
    assert response.status_code == 400
    assert set(response.json()) == {"priority", "status"}


@pytest.mark.django_db
def test_finish_task(auth_client, user, category):
    task = TaskFactory(author=user, category=category)
    response = auth_client.patch(f"/api/tasks/{task.id}/", {"status": "finished"})
    assert response.status_code == 200
    task.refresh_from_db()
    assert task.status == Task.Status.FINISHED


@pytest.mark.django_db
def test_end_before_start_is_rejected(auth_client, category):
    response = auth_client.post(
        "/api/tasks/",
        {
            "name": "x",
            "category": category.id,
            "start_date": "2030-01-02T00:00:00Z",
            "end_date": "2030-01-01T00:00:00Z",
        },
    )
    assert response.status_code == 400


@pytest.mark.django_db
def test_subtasks(auth_client, user, category):
    parent = TaskFactory(author=user, category=category)
    response = auth_client.post(
        "/api/tasks/", {"name": "child", "category": category.id, "parent": parent.id}
    )
    assert response.status_code == 201
    child_id = response.json()["id"]

    results = auth_client.get(f"/api/tasks/?parent={parent.id}").json()["results"]
    assert [t["id"] for t in results] == [child_id]
    results = auth_client.get("/api/tasks/?parent__isnull=true").json()["results"]
    assert [t["id"] for t in results] == [parent.id]


@pytest.mark.django_db
def test_parent_cycles_are_rejected(auth_client, user, category):
    root = TaskFactory(author=user, category=category)
    child = TaskFactory(author=user, category=category, parent=root)

    response = auth_client.patch(f"/api/tasks/{root.id}/", {"parent": root.id})
    assert response.status_code == 400
    response = auth_client.patch(f"/api/tasks/{root.id}/", {"parent": child.id})
    assert response.status_code == 400


@pytest.mark.django_db
def test_parent_must_belong_to_user(auth_client, other_user, category):
    foreign = TaskFactory(author=other_user)
    response = auth_client.post(
        "/api/tasks/", {"name": "x", "category": category.id, "parent": foreign.id}
    )
    assert response.status_code == 400
    assert "parent" in response.json()


@pytest.mark.django_db
def test_filter_by_status_and_priority(auth_client, user, category):
    TaskFactory(author=user, category=category, name="a", status="finished", priority="low")
    TaskFactory(author=user, category=category, name="b", status="active", priority="low")
    TaskFactory(author=user, category=category, name="c", status="active", priority="high")
    results = auth_client.get("/api/tasks/?status=active&priority=low").json()["results"]
    assert [t["name"] for t in results] == ["b"]


@pytest.mark.django_db
def test_finished_at_follows_the_status(auth_client, user):
    task = TaskFactory(author=user)
    url = f"/api/tasks/{task.id}/"
    assert auth_client.get(url).json()["finished_at"] is None
    # Ignored while the task is active.
    data = auth_client.patch(url, {"finished_at": "2026-05-02T09:00:00Z"}).json()
    assert data["finished_at"] is None

    now = datetime(2026, 5, 4, 10, tzinfo=UTC)
    with time_machine.travel(now, tick=False):
        data = auth_client.patch(url, {"status": "finished"}).json()
    assert data["finished_at"] == "2026-05-04T10:00:00Z"
    # Later saves keep it; the user can correct it.
    assert auth_client.patch(url, {"name": "Oil"}).json()["finished_at"] == "2026-05-04T10:00:00Z"
    data = auth_client.patch(url, {"finished_at": "2026-05-02T09:00:00Z"}).json()
    assert data["finished_at"] == "2026-05-02T09:00:00Z"
    assert auth_client.patch(url, {"status": "active"}).json()["finished_at"] is None

    data = auth_client.patch(
        url, {"status": "finished", "finished_at": "2026-05-03T09:00:00Z"}
    ).json()
    assert data["finished_at"] == "2026-05-03T09:00:00Z"


@pytest.mark.django_db
def test_finished_at_stays_unknown_for_tasks_finished_before_it_existed(user):
    task = TaskFactory(author=user, status=Task.Status.FINISHED)
    assert task.finished_at is not None  # created as finished: now
    Task.objects.filter(pk=task.pk).update(finished_at=None)
    task.refresh_from_db()
    task.name = "Renamed"
    task.save()
    task.refresh_from_db()
    assert task.finished_at is None


@pytest.mark.django_db
def test_finished_at_is_saved_with_update_fields(user):
    task = TaskFactory(author=user)
    task.status = Task.Status.FINISHED
    task.save(update_fields=["status"])
    task.refresh_from_db()
    assert task.finished_at is not None
