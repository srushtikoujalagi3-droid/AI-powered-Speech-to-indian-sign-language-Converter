import re

from django import forms
from django.contrib.auth.forms import UserCreationForm
from django.contrib.auth.models import User
from django.core.exceptions import ValidationError


class RegisterForm(UserCreationForm):
    """Custom registration form supporting entered display names, required email, and strong passwords."""

    username = forms.CharField(
        max_length=150,
        required=True,
        strip=True,
        error_messages={
            "required": "Please enter your name or username.",
            "max_length": "Name must be 150 characters or fewer.",
        },
    )
    email = forms.EmailField(
        required=True,
        max_length=254,
        error_messages={
            "required": "Email address is required.",
            "invalid": "Please enter a valid email address.",
        },
    )

    class Meta(UserCreationForm.Meta):
        model = User
        fields = ("username", "email")

    def _get_validation_exclusions(self):
        exclude = list(super()._get_validation_exclusions())
        if "username" not in exclude:
            exclude.append("username")
        return exclude

    def clean_username(self):
        entered_name = (self.cleaned_data.get("username") or "").strip()
        if not entered_name:
            raise ValidationError("Please enter your name or username.")
        if re.search(r"[\x00-\x1f\x7f]", entered_name):
            raise ValidationError("Name cannot contain control characters.")
        if User.objects.filter(username=entered_name).exists():
            raise ValidationError("An account with this name/username already exists.")
        return entered_name

    def clean_email(self):
        email = (self.cleaned_data.get("email") or "").strip().lower()
        if not email:
            raise ValidationError("Email address is required.")
        if User.objects.filter(email__iexact=email).exists():
            raise ValidationError("An account with this email already exists.")
        return email

    def save(self, commit=True):
        user = super().save(commit=False)
        entered_name = self.cleaned_data["username"]
        user.username = entered_name
        user.email = self.cleaned_data["email"]
        user.first_name = entered_name[:150]
        if commit:
            user.save()
        return user
