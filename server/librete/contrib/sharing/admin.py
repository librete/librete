from django.contrib import admin

from .models import CategoryShare


@admin.register(CategoryShare)
class CategoryShareAdmin(admin.ModelAdmin):
    """Read-only: joining and leaving must also record changes for the app's sync."""

    list_display = ("category", "user", "email", "role", "accepted_at")
    search_fields = ("category__name", "category__author__email", "user__email", "email")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
