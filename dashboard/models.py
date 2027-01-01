from django.db import models
from django.contrib.auth.models import User


class Category(models.Model):
    name = models.CharField(max_length=100, unique=True)

    def __str__(self):
        return self.name


class Sign(models.Model):

    LANGUAGE_CHOICES = [
        ("English", "English"),
        ("Hindi", "Hindi"),
        ("Kannada", "Kannada"),
    ]

    word = models.CharField(max_length=100)
    meaning = models.CharField(max_length=255)

    category = models.ForeignKey(
        Category,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="signs"
    )

    language = models.CharField(
        max_length=20,
        choices=LANGUAGE_CHOICES,
        default="English"
    )

    image = models.ImageField(
        upload_to="signs/images/",
        null=True,
        blank=True
    )

    animation = models.FileField(
        upload_to="signs/animations/",
        null=True,
        blank=True
    )

    video = models.FileField(
        upload_to="signs/videos/",
        null=True,
        blank=True
    )

    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.word


class SignReference(models.Model):

    sign = models.ForeignKey(
        Sign,
        on_delete=models.CASCADE,
        related_name="references"
    )

    source_name = models.CharField(max_length=255)
    source_url = models.URLField(blank=True)

    def __str__(self):
        return f"{self.sign.word} - {self.source_name}"


class ConversionHistory(models.Model):

    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="conversion_history"
    )

    recognized_speech = models.TextField()
    language = models.CharField(max_length=20)
    converted_result = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.user.username} - {self.recognized_speech[:30]}"


class Favorite(models.Model):

    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="favorites"
    )

    sign = models.ForeignKey(
        Sign,
        on_delete=models.CASCADE,
        related_name="favorited_by"
    )

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("user", "sign")

    def __str__(self):
        return f"{self.user.username} - {self.sign.word}"


class LearningProgress(models.Model):

    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="learning_progress"
    )

    sign = models.ForeignKey(
        Sign,
        on_delete=models.CASCADE,
        related_name="learning_progress"
    )

    completed = models.BooleanField(default=False)
    progress = models.PositiveIntegerField(default=0)
    daily_learning_goal = models.PositiveIntegerField(default=5)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("user", "sign")

    def __str__(self):
        return f"{self.user.username} - {self.sign.word}"


class SignTranslation(models.Model):

    LANGUAGE_CHOICES = [
        ("English", "English"),
        ("Hindi", "Hindi"),
        ("Kannada", "Kannada"),
    ]

    sign = models.ForeignKey(
        Sign,
        on_delete=models.CASCADE,
        related_name="translations"
    )

    language = models.CharField(
        max_length=20,
        choices=LANGUAGE_CHOICES
    )

    word = models.CharField(max_length=100)

    class Meta:
        unique_together = ("sign", "language")
        ordering = ["language", "word"]

    def __str__(self):
        return f"{self.word} - {self.language}"


class QuizAttempt(models.Model):

    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="quiz_attempts"
    )

    sign = models.ForeignKey(
        Sign,
        on_delete=models.CASCADE,
        related_name="quiz_attempts"
    )

    selected_answer = models.CharField(max_length=255)
    is_correct = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "-created_at"]),
            models.Index(fields=["user", "is_correct"]),
        ]

    def __str__(self):
        status = "Correct" if self.is_correct else "Wrong"
        return f"{self.user.username} - {self.sign.word} ({status})"


class UserProfile(models.Model):

    user = models.OneToOneField(
        User,
        on_delete=models.CASCADE,
        related_name="profile"
    )

    avatar = models.ImageField(
        upload_to="profiles/avatars/",
        null=True,
        blank=True
    )

    daily_learning_goal = models.PositiveIntegerField(default=5)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.user.username} Profile"


class UserSettings(models.Model):

    SPEECH_LOCALE_CHOICES = [
        ("en-IN", "English (India)"),
        ("en-US", "English (US)"),
        ("en-GB", "English (UK)"),
    ]

    FONT_SIZE_CHOICES = [
        ("small", "Small"),
        ("medium", "Medium"),
        ("large", "Large"),
    ]

    user = models.OneToOneField(
        User,
        on_delete=models.CASCADE,
        related_name="settings"
    )

    speech_locale = models.CharField(max_length=16, choices=SPEECH_LOCALE_CHOICES, default="en-IN")
    video_autoplay = models.BooleanField(default=True)
    playback_speed = models.FloatField(default=1.0)
    video_loop = models.BooleanField(default=False)
    font_size = models.CharField(max_length=16, choices=FONT_SIZE_CHOICES, default="medium")
    high_contrast = models.BooleanField(default=False)
    reduced_animation = models.BooleanField(default=False)
    notify_success = models.BooleanField(default=True)
    notify_error = models.BooleanField(default=True)
    notify_learning = models.BooleanField(default=True)
    daily_learning_goal = models.PositiveIntegerField(default=5)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.user.username} Settings"


class QuizSession(models.Model):
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="quiz_sessions",
    )
    total_questions = models.PositiveIntegerField(default=0)
    correct_answers = models.PositiveIntegerField(default=0)
    wrong_answers = models.PositiveIntegerField(default=0)
    accuracy = models.FloatField(default=0.0)
    duration_seconds = models.PositiveIntegerField(default=0)
    time_taken_seconds = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.user.username} Quiz ({self.correct_answers}/{self.total_questions})"


class SupportTicket(models.Model):

    CATEGORY_CHOICES = [
        ("Speech Recognition Problem", "Speech Recognition Problem"),
        ("ISL Video Problem", "ISL Video Problem"),
        ("Learning Module Problem", "Learning Module Problem"),
        ("Account Problem", "Account Problem"),
        ("General Feedback", "General Feedback"),
    ]

    user = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="support_tickets"
    )

    name = models.CharField(max_length=120)
    email = models.EmailField()
    category = models.CharField(max_length=80, choices=CATEGORY_CHOICES, default="General Feedback")
    subject = models.CharField(max_length=200)
    description = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"[{self.category}] {self.subject} ({self.name})"