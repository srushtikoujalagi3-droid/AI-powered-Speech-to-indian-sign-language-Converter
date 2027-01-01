import json
import secrets
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings
from django.contrib import messages
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.models import User
from django.shortcuts import redirect, render
from django.urls import reverse

from .forms import RegisterForm


GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo"


def _build_unique_username(desired_name, email):
    """Return a clean, unique username starting from the user's Google name."""
    base = (desired_name or "").strip()
    if not base and email:
        base = email.split("@", 1)[0].strip()
    if not base:
        base = "Google User"
    base = base[:150]

    if not User.objects.filter(username=base).exists():
        return base

    suffix = 1
    while True:
        tag = f" {suffix}"
        candidate = f"{base[:150 - len(tag)]}{tag}"
        if not User.objects.filter(username=candidate).exists():
            return candidate
        suffix += 1


def register_view(request):
    """Handle account creation with entered name, required email, and strong passwords."""
    if request.user.is_authenticated:
        return redirect("dashboard")

    if request.method == "POST":
        form = RegisterForm(request.POST)
        if form.is_valid():
            form.save()
            messages.success(
                request,
                "Account created successfully. Please login.",
            )
            return redirect("login")
    else:
        form = RegisterForm()

    return render(
        request,
        "accounts/register.html",
        {"form": form},
    )


def login_view(request):
    """Authenticate a user by entered name/username or email."""
    if request.user.is_authenticated:
        return redirect("dashboard")

    if request.method == "POST":
        identifier = (request.POST.get("username") or "").strip()
        password = request.POST.get("password") or ""

        user = authenticate(
            request,
            username=identifier,
            password=password,
        )

        if user is None and "@" in identifier:
            email_user = User.objects.filter(email__iexact=identifier).first()
            if email_user:
                user = authenticate(
                    request,
                    username=email_user.username,
                    password=password,
                )

        if user is not None:
            login(request, user)
            return redirect("dashboard")

        messages.error(
            request,
            "Invalid username/email or password.",
        )

    return render(request, "accounts/login.html")


def logout_view(request):
    logout(request)
    return redirect("login")


def google_login_view(request):
    """Initiate Google OAuth 2.0 authorization code flow."""
    if request.user.is_authenticated:
        return redirect("dashboard")

    client_id = getattr(settings, "GOOGLE_CLIENT_ID", "").strip()
    client_secret = getattr(settings, "GOOGLE_CLIENT_SECRET", "").strip()

    if not client_id or not client_secret:
        messages.error(
            request,
            "Google sign-in is not configured yet. Add GOOGLE_CLIENT_ID and "
            "GOOGLE_CLIENT_SECRET to your .env file or speech_to_isl/settings.py.",
        )
        return redirect("register" if request.GET.get("source") == "register" else "login")

    redirect_uri = getattr(settings, "GOOGLE_REDIRECT_URI", "").strip() or request.build_absolute_uri(
        reverse("google_callback")
    )

    state = secrets.token_urlsafe(32)
    request.session["google_oauth_state"] = state
    request.session["google_oauth_redirect_uri"] = redirect_uri

    params = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "online",
            "prompt": "select_account",
        }
    )
    return redirect(f"{GOOGLE_AUTH_ENDPOINT}?{params}")


def google_callback_view(request):
    """Handle Google OAuth 2.0 callback, fetch profile, and sign in user."""
    if request.user.is_authenticated:
        return redirect("dashboard")

    if request.GET.get("error"):
        messages.error(
            request,
            f"Google sign-in was cancelled or denied ({request.GET.get('error')}).",
        )
        return redirect("login")

    code = request.GET.get("code", "").strip()
    returned_state = request.GET.get("state", "").strip()
    expected_state = request.session.pop("google_oauth_state", None)
    redirect_uri = request.session.pop("google_oauth_redirect_uri", None) or (
        getattr(settings, "GOOGLE_REDIRECT_URI", "").strip()
        or request.build_absolute_uri(reverse("google_callback"))
    )

    if not code or not expected_state or not secrets.compare_digest(returned_state, expected_state):
        messages.error(request, "Invalid or expired Google sign-in session. Please try again.")
        return redirect("login")

    client_id = getattr(settings, "GOOGLE_CLIENT_ID", "").strip()
    client_secret = getattr(settings, "GOOGLE_CLIENT_SECRET", "").strip()
    if not client_id or not client_secret:
        messages.error(request, "Google OAuth credentials are missing on the server.")
        return redirect("login")

    try:
        token_payload = urllib.parse.urlencode(
            {
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            }
        ).encode("utf-8")

        token_req = urllib.request.Request(
            GOOGLE_TOKEN_ENDPOINT,
            data=token_payload,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            method="POST",
        )
        with urllib.request.urlopen(token_req, timeout=15) as token_resp:
            token_data = json.loads(token_resp.read().decode("utf-8"))

        access_token = token_data.get("access_token")
        if not access_token:
            raise ValueError("Missing access_token in Google response.")

        userinfo_req = urllib.request.Request(
            GOOGLE_USERINFO_ENDPOINT,
            headers={"Authorization": f"Bearer {access_token}"},
            method="GET",
        )
        with urllib.request.urlopen(userinfo_req, timeout=15) as userinfo_resp:
            profile = json.loads(userinfo_resp.read().decode("utf-8"))

    except (urllib.error.URLError, urllib.error.HTTPError, ValueError, json.JSONDecodeError) as exc:
        messages.error(request, f"Could not complete Google sign-in: {exc}")
        return redirect("login")

    email = (profile.get("email") or "").strip().lower()
    if not email:
        messages.error(request, "Google account did not return an email address.")
        return redirect("login")

    if profile.get("email_verified") is False:
        messages.error(request, "Please verify your email address with Google before signing in.")
        return redirect("login")

    full_name = (profile.get("name") or "").strip()
    given_name = (profile.get("given_name") or "").strip()
    family_name = (profile.get("family_name") or "").strip()

    user = User.objects.filter(email__iexact=email).first()
    if user is None:
        chosen_username = _build_unique_username(full_name or given_name, email)
        user = User.objects.create_user(
            username=chosen_username,
            email=email,
            password=None,
            first_name=(given_name or full_name or chosen_username)[:150],
            last_name=family_name[:150],
        )
    else:
        changed = False
        if not user.first_name and (given_name or full_name):
            user.first_name = (given_name or full_name)[:150]
            changed = True
        if not user.last_name and family_name:
            user.last_name = family_name[:150]
            changed = True
        if changed:
            user.save(update_fields=["first_name", "last_name"])

    login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    return redirect("dashboard")
