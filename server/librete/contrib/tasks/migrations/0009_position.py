from django.db import migrations, models

import librete.contrib.tasks.models


def from_creation(apps, schema_editor):
    """Existing tasks keep the order they were created in. The app assumes the same position
    for tasks it stored before, so they don't have to be synced."""
    Task = apps.get_model("tasks", "Task")
    tasks = Task.objects.using(schema_editor.connection.alias).only("pk", "created_at")
    batch = []
    for task in tasks.order_by("pk").iterator(chunk_size=1000):
        task.position = task.created_at.timestamp()
        batch.append(task)
        if len(batch) == 1000:
            Task.objects.using(schema_editor.connection.alias).bulk_update(batch, ["position"])
            batch = []
    Task.objects.using(schema_editor.connection.alias).bulk_update(batch, ["position"])


class Migration(migrations.Migration):
    dependencies = [
        ("tasks", "0008_finished_at_repeat_from"),
    ]

    operations = [
        migrations.AddField(
            model_name="task",
            name="position",
            field=models.FloatField(
                default=librete.contrib.tasks.models.default_position,
                help_text="Order among the tasks with the same parent (seconds since 1970 at first).",
                verbose_name="Position",
            ),
        ),
        migrations.RunPython(from_creation, migrations.RunPython.noop),
    ]
