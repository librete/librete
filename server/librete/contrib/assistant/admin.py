from django.contrib import admin

from .models import AssistantAccess, AssistantSettings, Run

# Messages, proposals, facts, review results and homes are private: they are not shown here.


@admin.register(AssistantAccess)
class AssistantAccessAdmin(admin.ModelAdmin):
    list_display = ("user", "backend")
    list_filter = ("backend",)
    search_fields = ("user__email",)
    raw_id_fields = ("user",)


@admin.register(AssistantSettings)
class AssistantSettingsAdmin(admin.ModelAdmin):
    list_display = ("user", "enabled", "backend", "consent_operator", "consent_at")
    list_filter = ("enabled", "backend")
    search_fields = ("user__email",)
    fields = readonly_fields = list_display

    def has_add_permission(self, request):
        return False


@admin.register(Run)
class RunAdmin(admin.ModelAdmin):
    list_display = (
        "user",
        "kind",
        "status",
        "error",
        "backend",
        "model",
        "input_tokens",
        "output_tokens",
        "created_at",
        "started_at",
        "finished_at",
    )
    list_filter = ("status", "kind", "backend", "error")
    search_fields = ("user__email",)
    fields = readonly_fields = list_display

    def has_add_permission(self, request):
        return False
