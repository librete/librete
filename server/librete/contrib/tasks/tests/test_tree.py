"""The order of tasks, and subtasks that are finished and reopened with their parent."""

from datetime import UTC, datetime
from importlib import import_module
from types import SimpleNamespace

import pytest
from django.apps import apps
from django.db import connection

from librete.contrib.sharing.models import CategoryShare
from librete.contrib.sync.models import Change
from librete.contrib.tasks.models import Task
from librete.tests.factories import CategoryFactory, TaskFactory

pytestmark = pytest.mark.django_db
FINISHED, ACTIVE = Task.Status.FINISHED, Task.Status.ACTIVE
EARLIER = datetime(2027, 1, 1, 8, tzinfo=UTC)


@pytest.fixture
def category(user):
    return CategoryFactory(author=user)


@pytest.fixture
def tree(user, category):
    """Groceries > (Milk, Fruit > (Apples, Pears: already finished))."""

    def make(name, parent=None, **fields):
        return TaskFactory(author=user, category=category, name=name, parent=parent, **fields)

    root = make("Groceries")
    fruit = make("Fruit", root)
    return {
        "root": root,
        "milk": make("Milk", root),
        "fruit": fruit,
        "apples": make("Apples", fruit),
        "pears": make("Pears", fruit, status=FINISHED, finished_at=EARLIER),
    }


def statuses(tree):
    return {name: Task.objects.get(pk=task.pk).status for name, task in tree.items()}


# Position


def test_new_tasks_come_last(auth_client, category):
    first, second = (
        auth_client.post("/api/tasks/", {"name": name, "category": category.id}).json()
        for name in "ab"
    )
    assert first["position"] < second["position"]


def test_position_can_be_set_and_changed(auth_client, category):
    data = {"name": "a", "category": category.id, "position": 12.5}
    task = auth_client.post("/api/tasks/", data).json()
    assert task["position"] == 12.5
    response = auth_client.patch(f"/api/tasks/{task['id']}/", {"position": -3.25})
    assert response.json()["position"] == -3.25
    assert response.json()["version"] == task["version"] + 1


@pytest.mark.parametrize("position", ["nan", "inf", "first", None])
def test_invalid_positions(auth_client, category, position):
    data = {"name": "a", "category": category.id, "position": position}
    response = auth_client.post("/api/tasks/", data, format="json")
    assert response.status_code == 400
    assert set(response.json()) == {"position"}


def test_the_migration_keeps_the_order_of_creation(user, category):
    tasks = [TaskFactory(author=user, category=category, position=0) for _ in range(3)]
    migration = import_module("librete.contrib.tasks.migrations.0009_position")
    migration.from_creation(apps, SimpleNamespace(connection=connection))
    for task in tasks:
        task.refresh_from_db()
        assert task.position == task.created_at.timestamp()
        assert task.version == 1


def test_the_next_instance_takes_the_place_of_the_finished_one(user, category):
    due = datetime(2027, 1, 4, 9, tzinfo=UTC)
    task = TaskFactory(
        author=user, category=category, end_date=due, repeat="FREQ=DAILY", position=5
    )
    task.status = FINISHED
    task.save()
    assert Task.objects.get(status=ACTIVE).position == 5


# Finishing and reopening


def test_finishing_a_task_finishes_its_subtasks(auth_client, tree):
    seq = Change.objects.latest("pk").pk
    url = f"/api/tasks/{tree['root'].id}/"
    body = auth_client.patch(
        url, {"status": "finished", "finished_at": "2027-01-02T10:00:00.123Z"}
    ).json()
    assert set(statuses(tree).values()) == {FINISHED}
    for name in ("milk", "fruit", "apples"):
        subtask = auth_client.get(f"/api/tasks/{tree[name].id}/").json()
        assert subtask["finished_at"] == body["finished_at"]
        assert subtask["version"] == tree[name].version + 1
    tree["pears"].refresh_from_db()
    assert tree["pears"].finished_at == EARLIER
    assert tree["pears"].version == 1
    # Other devices hear about each of them.
    changed = Change.objects.filter(pk__gt=seq).values_list("object_id", flat=True)
    assert set(changed) == {tree[name].pk for name in ("root", "milk", "fruit", "apples")}


def test_reopening_a_task_reopens_what_was_finished_with_it(auth_client, tree):
    url = f"/api/tasks/{tree['root'].id}/"
    auth_client.patch(url, {"status": "finished"})
    auth_client.patch(url, {"status": "active"})
    assert statuses(tree) == {
        "root": ACTIVE,
        "milk": ACTIVE,
        "fruit": ACTIVE,
        "apples": ACTIVE,
        "pears": FINISHED,
    }


def test_finishing_a_subtask_leaves_its_parent_alone(tree):
    tree["fruit"].status = FINISHED
    tree["fruit"].save()
    assert statuses(tree) == {
        "root": ACTIVE,
        "milk": ACTIVE,
        "fruit": FINISHED,
        "apples": FINISHED,
        "pears": FINISHED,
    }


def test_other_changes_to_a_finished_task_leave_its_subtasks_alone(auth_client, tree, category):
    url = f"/api/tasks/{tree['root'].id}/"
    auth_client.patch(url, {"status": "finished"})
    late = TaskFactory(author=category.author, category=category, parent=tree["root"])
    auth_client.patch(url, {"status": "finished", "name": "Shopping"})
    late.refresh_from_db()
    assert late.status == ACTIVE


def test_a_repeating_subtask_ends_with_its_parent(user, category, tree):
    due = datetime(2027, 1, 4, 9, tzinfo=UTC)
    Task.objects.filter(pk=tree["milk"].pk).update(end_date=due, repeat="FREQ=DAILY")
    tree["root"].status = FINISHED
    tree["root"].save()
    assert Task.objects.count() == len(tree)


def test_a_member_only_finishes_subtasks_they_can_change(client_for, user, other_user, tree):
    private = TaskFactory(
        author=user, category=CategoryFactory(author=user), parent=tree["root"], name="Gift"
    )
    CategoryShare.objects.create(
        category=tree["root"].category,
        user=other_user,
        role=CategoryShare.Role.EDITOR,
        accepted_at=EARLIER,
    )
    response = client_for(other_user).patch(
        f"/api/tasks/{tree['root'].id}/", {"status": "finished"}
    )
    assert response.status_code == 200, response.json()
    assert set(statuses(tree).values()) == {FINISHED}
    private.refresh_from_db()
    assert private.status == ACTIVE
