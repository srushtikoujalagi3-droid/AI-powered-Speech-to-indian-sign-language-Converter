from django.contrib import admin

from .models import (
    Category,
    Sign,
    SignReference,
    ConversionHistory,
    Favorite,
    LearningProgress,
    SignTranslation,
    QuizAttempt,
    UserProfile,
    UserSettings,
    SupportTicket,
)


@admin.register(Category)
class CategoryAdmin(admin.ModelAdmin):
    list_display = ("id", "name")
    search_fields = ("name",)
    ordering = ("name",)


@admin.register(Sign)
class SignAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "word",
        "meaning",
        "category",
        "language",
        "video_status",
        "image_status",
        "created_at",
    )

    list_filter = ("language", "category", "created_at")
    search_fields = ("word", "meaning")
    ordering = ("word",)
    list_per_page = 25

    @admin.display(description="Video Available", boolean=True)
    def video_status(self, obj):
        return bool(obj.video)

    @admin.display(description="Image Available", boolean=True)
    def image_status(self, obj):
        return bool(obj.image)


@admin.register(SignReference)
class SignReferenceAdmin(admin.ModelAdmin):
    list_display = ("id", "sign", "source_name", "source_url")
    search_fields = ("source_name", "sign__word")


@admin.register(ConversionHistory)
class ConversionHistoryAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "user",
        "recognized_speech",
        "language",
        "converted_result",
        "created_at",
    )

    list_filter = ("language", "created_at")

    search_fields = (
        "user__username",
        "recognized_speech",
        "converted_result",
    )

    ordering = ("-id",)
    list_per_page = 25


@admin.register(Favorite)
class FavoriteAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "sign", "created_at")
    search_fields = ("user__username", "sign__word")
    ordering = ("-created_at",)


@admin.register(LearningProgress)
class LearningProgressAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "user",
        "sign",
        "completed",
        "progress",
        "updated_at",
    )

    list_filter = ("completed",)
    search_fields = ("user__username", "sign__word")
    ordering = ("-updated_at",)


@admin.register(SignTranslation)
class SignTranslationAdmin(admin.ModelAdmin):
    list_display = ("id", "sign", "language", "word")
    list_filter = ("language",)
    search_fields = ("word", "sign__word")
    ordering = ("language", "word")
    list_per_page = 25


@admin.register(QuizAttempt)
class QuizAttemptAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "sign", "selected_answer", "is_correct", "created_at")
    list_filter = ("is_correct", "created_at")
    search_fields = ("user__username", "sign__word", "selected_answer")
    ordering = ("-created_at",)
    list_per_page = 25


@admin.register(UserProfile)
class UserProfileAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "avatar", "updated_at")
    search_fields = ("user__username", "user__email")
    ordering = ("-updated_at",)


@admin.register(UserSettings)
class UserSettingsAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "speech_locale", "playback_speed", "font_size", "high_contrast", "updated_at")
    list_filter = ("speech_locale", "font_size", "high_contrast", "reduced_animation")
    search_fields = ("user__username",)
    ordering = ("-updated_at",)


@admin.register(SupportTicket)
class SupportTicketAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "email", "category", "subject", "created_at")
    list_filter = ("category", "created_at")
    search_fields = ("name", "email", "subject", "description")
    ordering = ("-created_at",)
    list_per_page = 25