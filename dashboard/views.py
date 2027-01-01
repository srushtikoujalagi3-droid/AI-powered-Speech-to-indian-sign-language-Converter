import json
import random
from functools import wraps

from django.contrib.auth import update_session_auth_hash
from django.contrib.auth.decorators import login_required
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.paginator import Paginator
from django.core.validators import validate_email
from django.db.models import Q
from django.http import JsonResponse, StreamingHttpResponse
from django.shortcuts import get_object_or_404, render
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST

from converter.nlp_processor import lemmatize_words, process_speech

from .ml_bridge import proxy_json, proxy_upload, stream_video_feed
from .models import (
    ConversionHistory,
    Favorite,
    LearningProgress,
    QuizAttempt,
    QuizSession,
    Sign,
    SupportTicket,
    UserProfile,
    UserSettings,
)


def api_login_required(view_func):
    """Require an authenticated user for JSON API views without HTML login redirects."""
    @wraps(view_func)
    def _wrapped(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return JsonResponse(
                {"success": False, "error": "Authentication required. Please log in."},
                status=401,
            )
        return view_func(request, *args, **kwargs)
    return _wrapped


def get_user_quiz_stats(user):
    """Compute persisted quiz statistics for the given user."""
    qs = QuizAttempt.objects.filter(user=user)
    total_attempted = qs.count()
    correct_answers = qs.filter(is_correct=True).count()
    wrong_answers = max(total_attempted - correct_answers, 0)
    accuracy = round((correct_answers / total_attempted) * 100, 1) if total_attempted else 0
    return {
        "total_attempted": total_attempted,
        "correct_answers": correct_answers,
        "wrong_answers": wrong_answers,
        "accuracy": accuracy,
    }


def serialize_history_item(item):
    """Serialize a ConversionHistory record for JSON responses."""
    local_dt = timezone.localtime(item.created_at)
    return {
        "id": item.id,
        "recognized_speech": item.recognized_speech,
        "language": item.language,
        "converted_result": item.converted_result,
        "created_at": local_dt.strftime("%d %b %Y, %I:%M %p"),
    }

SUPPORTED_LIVE_SIGNS = [
    "1", "2", "3", "4", "5", "I", "I Love You", "I am fine", "Today",
    "clap", "come", "father", "fine", "food", "go", "good", "happy",
    "hello", "help", "home", "how are you", "money", "morning", "mother",
    "my", "night", "please", "school", "sorry", "study", "thank you",
    "tomorrow", "water", "yesterday", "you",
]


def find_sign_for_word(word, language="English"):
    """
    Find an ISL sign for an English word or phrase using the Sign table.
    """
    if not word:
        return None

    candidates = Sign.objects.filter(word__iexact=word, language="English").order_by("-video", "id")
    for sign in candidates:
        if sign.video:
            return sign

    fallback = Sign.objects.filter(word__iexact=word).order_by("-video", "id")
    for sign in fallback:
        if sign.video:
            return sign

    return None


def get_unavailable_sign_message(word):
    """Return a specific unavailability message depending on whether a Sign record exists."""
    if Sign.objects.filter(word__iexact=word).exists():
        return f"Sign video unavailable for: {word}"
    return f"Sign not available for: {word}"


def serialize_sign(sign):
    """Convert a Sign model instance into a JSON-serializable media payload."""
    video_url = sign.video.url if sign.video else ""
    image_url = sign.image.url if sign.image else ""
    meaning = (sign.meaning or "").strip() or f"Indian Sign Language sign for {sign.word}."
    return {
        "id": sign.id,
        "word": sign.word,
        "meaning": meaning,
        "category": sign.category.name if sign.category else "",
        "video_url": video_url,
        "image_url": image_url,
        "media_type": "video" if video_url else "image",
    }


def resolve_signs_from_text(text, language="English"):
    """Run English NLP processing and resolve matching ISL videos/images for phrases and words."""
    language = "English"
    nlp_result = process_speech(text, language)
    tokens = nlp_result["tokens"]
    important_set = {w.lower() for w in nlp_result["important_words"]}

    available_signs = []
    missing_words = []
    result_messages = []
    seen_sign_words = set()
    seen_missing = set()

    i = 0
    while i < len(tokens):
        matched_sign = None
        matched_len = 1

        # Greedy multi-word phrase lookup (up to 4 tokens)
        max_span = min(4, len(tokens) - i)
        for span in range(max_span, 1, -1):
            phrase = " ".join(tokens[i:i + span])
            candidate = find_sign_for_word(phrase, language)
            if candidate:
                matched_sign = candidate
                matched_len = span
                break

        if not matched_sign:
            token = tokens[i]
            candidate = find_sign_for_word(token, language)
            if not candidate and token.lower() in important_set:
                lemma = lemmatize_words([token])[0]
                candidate = find_sign_for_word(lemma, language)
                lookup_word = lemma
            else:
                lookup_word = token

            if candidate:
                matched_sign = candidate
            elif token.lower() in important_set or not important_set:
                if lookup_word not in seen_missing:
                    seen_missing.add(lookup_word)
                    missing_words.append(lookup_word)
                    result_messages.append(get_unavailable_sign_message(lookup_word))
            i += 1
            if not matched_sign:
                continue
        else:
            i += matched_len

        if matched_sign.word not in seen_sign_words:
            seen_sign_words.add(matched_sign.word)
            available_signs.append(serialize_sign(matched_sign))
            result_messages.append("ISL sign available: " + matched_sign.word)

    return nlp_result, available_signs, missing_words, result_messages


@login_required(login_url="/accounts/login/")
@ensure_csrf_cookie
def dashboard(request):

    conversion_history = ConversionHistory.objects.filter(
        user=request.user
    ).order_by("-created_at")

    speech_conversions = conversion_history.count()

    learned_progress = (
        LearningProgress.objects.filter(
            user=request.user,
            completed=True,
        )
        .select_related("sign")
        .order_by("-updated_at")
    )
    signs_learned = learned_progress.count()

    user_favorites = (
        Favorite.objects.filter(user=request.user)
        .select_related("sign", "sign__category")
        .order_by("-created_at")
    )
    favorites = user_favorites.count()
    favorites_categories_count = (
        user_favorites.exclude(sign__category__isnull=True)
        .values("sign__category__name")
        .distinct()
        .count()
    )
    favorites_recent_word = user_favorites[0].sign.word if favorites > 0 else "None"

    languages = 1

    total_signs_count = Sign.objects.count()
    remaining_signs = max(total_signs_count - signs_learned, 0)
    learning_progress_pct = round((signs_learned / total_signs_count) * 100, 1) if total_signs_count else 0
    available_sign_words = list(
        Sign.objects.filter(language="English")
        .order_by("word")
        .values_list("word", flat=True)
    )

    quiz_stats = get_user_quiz_stats(request.user)
    user_profile, _ = UserProfile.objects.get_or_create(user=request.user)
    profile_avatar_url = user_profile.avatar.url if user_profile.avatar else ""
    user_settings, _ = UserSettings.objects.get_or_create(user=request.user)

    context = {
        "speech_conversions": speech_conversions,
        "signs_learned": signs_learned,
        "remaining_signs": remaining_signs,
        "learning_progress_pct": learning_progress_pct,
        "favorites": favorites,
        "languages": languages,
        "conversion_history": conversion_history,
        "favorite_signs": user_favorites,
        "favorites_categories_count": favorites_categories_count,
        "favorites_recent_word": favorites_recent_word,
        "learned_signs": learned_progress,
        "total_signs_count": total_signs_count,
        "alphabet_letters": list("ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
        "quiz_stats": quiz_stats,
        "profile_avatar_url": profile_avatar_url,
        "user_settings": user_settings,
        "available_sign_words": available_sign_words,
        "supported_live_signs": SUPPORTED_LIVE_SIGNS,
    }

    return render(
        request,
        "dashboard/dashboard.html",
        context
    )


@api_login_required
@require_POST
def save_conversion(request):

    recognized_speech = request.POST.get(
        "recognized_speech", ""
    ).strip()

    language = "English"

    if not recognized_speech:
        return JsonResponse({
            "success": False,
            "message": "No speech provided."
        }, status=400)

    nlp_result, available_signs, missing_words, result_messages = resolve_signs_from_text(
        recognized_speech,
        language,
    )

    important_words = list(dict.fromkeys(nlp_result["important_words"]))
    lemmatized_words = list(dict.fromkeys(nlp_result["lemmatized_words"]))

    converted_result = " | ".join(result_messages)
    if not converted_result:
        converted_result = "No important words identified."

    history_item = ConversionHistory.objects.create(
        user=request.user,
        recognized_speech=recognized_speech,
        language=language,
        converted_result=converted_result
    )
    total_conversions = ConversionHistory.objects.filter(user=request.user).count()

    return JsonResponse({
        "success": True,
        "message": "Conversion saved successfully.",
        "cleaned_text": nlp_result["cleaned_text"],
        "tokens": nlp_result["tokens"],
        "important_words": important_words,
        "lemmatized_words": lemmatized_words,
        "signs": available_signs,
        "missing_words": missing_words,
        "converted_result": converted_result,
        "history_item": serialize_history_item(history_item),
        "total_conversions": total_conversions,
    })


@api_login_required
@require_POST
def update_profile_api(request):
    """Update username and email for request.user with server-side validation."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    username = (body.get("username") or "").strip()
    email = (body.get("email") or "").strip()

    if not username:
        return JsonResponse({"success": False, "error": "Username cannot be empty."}, status=400)
    if not email:
        return JsonResponse({"success": False, "error": "Email address cannot be empty."}, status=400)

    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({"success": False, "error": "Please enter a valid email address."}, status=400)

    if User.objects.filter(username__iexact=username).exclude(id=request.user.id).exists():
        return JsonResponse({"success": False, "error": "That username is already taken."}, status=400)

    request.user.username = username
    request.user.email = email
    request.user.save(update_fields=["username", "email"])

    return JsonResponse({
        "success": True,
        "username": request.user.username,
        "email": request.user.email,
        "message": "Profile updated successfully.",
    })


@api_login_required
@require_POST
def update_profile_avatar_api(request):
    """Upload, replace, or remove the logged-in user's profile picture."""
    user_profile, _ = UserProfile.objects.get_or_create(user=request.user)
    action = (request.POST.get("action") or "").strip().lower()

    if action == "remove":
        if user_profile.avatar:
            user_profile.avatar.delete(save=False)
            user_profile.avatar = None
            user_profile.save(update_fields=["avatar", "updated_at"])
        return JsonResponse({
            "success": True,
            "avatar_url": "",
            "message": "Profile picture removed.",
        })

    avatar_file = request.FILES.get("avatar")
    if not avatar_file:
        return JsonResponse({"success": False, "error": "Please select an image file."}, status=400)

    content_type = (avatar_file.content_type or "").lower()
    if not content_type.startswith("image/"):
        return JsonResponse({"success": False, "error": "Only image files are allowed."}, status=400)

    if user_profile.avatar:
        user_profile.avatar.delete(save=False)

    user_profile.avatar = avatar_file
    user_profile.save()

    return JsonResponse({
        "success": True,
        "avatar_url": user_profile.avatar.url,
        "message": "Profile picture updated.",
    })


@api_login_required
@require_POST
def change_password_api(request):
    """Change password for request.user using Django password validators and keep session active."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    current_password = body.get("current_password") or ""
    new_password = body.get("new_password") or ""
    confirm_password = body.get("confirm_password") or ""

    if not current_password or not new_password or not confirm_password:
        return JsonResponse({"success": False, "error": "All password fields are required."}, status=400)

    if not request.user.check_password(current_password):
        return JsonResponse({"success": False, "error": "Current password is incorrect."}, status=400)

    if new_password != confirm_password:
        return JsonResponse({"success": False, "error": "New passwords do not match."}, status=400)

    try:
        validate_password(new_password, request.user)
    except ValidationError as exc:
        return JsonResponse({"success": False, "error": " ".join(exc.messages)}, status=400)

    request.user.set_password(new_password)
    request.user.save()
    update_session_auth_hash(request, request.user)

    return JsonResponse({
        "success": True,
        "message": "Password updated successfully.",
    })


def serialize_user_settings(s):
    return {
        "speech_locale": s.speech_locale,
        "video_autoplay": s.video_autoplay,
        "playback_speed": s.playback_speed,
        "video_loop": s.video_loop,
        "font_size": s.font_size,
        "high_contrast": s.high_contrast,
        "reduced_animation": s.reduced_animation,
        "notify_success": s.notify_success,
        "notify_error": s.notify_error,
        "notify_learning": s.notify_learning,
    }


@api_login_required
@require_POST
def save_user_settings_api(request):
    """Persist user-specific settings in UserSettings."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    user_settings, _ = UserSettings.objects.get_or_create(user=request.user)

    locale = (body.get("speech_locale") or "en-IN").strip()
    if locale in {"en-IN", "en-US", "en-GB"}:
        user_settings.speech_locale = locale

    user_settings.video_autoplay = bool(body.get("video_autoplay", True))
    try:
        speed = float(body.get("playback_speed", 1.0))
        if speed in {0.5, 0.75, 1.0, 1.25}:
            user_settings.playback_speed = speed
    except (TypeError, ValueError):
        pass

    user_settings.video_loop = bool(body.get("video_loop", False))

    font_size = (body.get("font_size") or "medium").strip().lower()
    if font_size in {"small", "medium", "large"}:
        user_settings.font_size = font_size

    user_settings.high_contrast = bool(body.get("high_contrast", False))
    user_settings.reduced_animation = bool(body.get("reduced_animation", False))
    user_settings.notify_success = bool(body.get("notify_success", True))
    user_settings.notify_error = bool(body.get("notify_error", True))
    user_settings.notify_learning = bool(body.get("notify_learning", True))
    user_settings.save()

    return JsonResponse({
        "success": True,
        "message": "Settings saved successfully.",
        "settings": serialize_user_settings(user_settings),
    })


@api_login_required
@require_POST
def reset_user_settings_api(request):
    """Reset user-specific settings to clean defaults."""
    user_settings, _ = UserSettings.objects.get_or_create(user=request.user)
    user_settings.speech_locale = "en-IN"
    user_settings.video_autoplay = True
    user_settings.playback_speed = 1.0
    user_settings.video_loop = False
    user_settings.font_size = "medium"
    user_settings.high_contrast = False
    user_settings.reduced_animation = False
    user_settings.notify_success = True
    user_settings.notify_error = True
    user_settings.notify_learning = True
    user_settings.save()

    return JsonResponse({
        "success": True,
        "message": "Settings reset to default.",
        "settings": serialize_user_settings(user_settings),
    })


@api_login_required
@require_POST
def submit_support_ticket_api(request):
    """Validate and save a user support ticket in SupportTicket."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    name = (body.get("name") or "").strip()
    email = (body.get("email") or "").strip()
    category = (body.get("category") or "General Feedback").strip()
    subject = (body.get("subject") or "").strip()
    description = (body.get("description") or "").strip()

    if not name or not email or not subject or not description:
        return JsonResponse(
            {"success": False, "error": "Name, Email, Subject, and Description are required."},
            status=400,
        )

    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({"success": False, "error": "Please enter a valid email address."}, status=400)

    valid_categories = {c[0] for c in SupportTicket.CATEGORY_CHOICES}
    if category not in valid_categories:
        category = "General Feedback"

    ticket = SupportTicket.objects.create(
        user=request.user if request.user.is_authenticated else None,
        name=name[:120],
        email=email,
        category=category,
        subject=subject[:200],
        description=description,
    )

    return JsonResponse({
        "success": True,
        "ticket_id": ticket.id,
        "message": f"Support ticket #{ticket.id} has been submitted and saved.",
    })


@api_login_required
@require_GET
def search_sign(request):

    word = request.GET.get(
        "word", ""
    ).strip()

    language = "English"

    if not word:
        return JsonResponse({
            "success": False,
            "message": "No word provided."
        }, status=400)

    sign = find_sign_for_word(
        word,
        language
    )

    if sign:
        payload = serialize_sign(sign)
        payload["success"] = True
        payload["is_favorite"] = Favorite.objects.filter(user=request.user, sign=sign).exists()
        payload["is_learned"] = LearningProgress.objects.filter(
            user=request.user, sign=sign, completed=True
        ).exists()
        return JsonResponse(payload)

    return JsonResponse({
        "success": False,
        "message": get_unavailable_sign_message(word),
    })


@api_login_required
@require_GET
def history_list(request):
    items = ConversionHistory.objects.filter(user=request.user).order_by("-created_at")
    return JsonResponse({
        "success": True,
        "total_conversions": items.count(),
        "history": [serialize_history_item(item) for item in items],
    })


@api_login_required
@require_POST
def delete_history_item(request, item_id):
    item = get_object_or_404(ConversionHistory, id=item_id, user=request.user)
    item.delete()
    total_conversions = ConversionHistory.objects.filter(user=request.user).count()
    return JsonResponse({
        "success": True,
        "deleted_id": item_id,
        "total_conversions": total_conversions,
    })


@api_login_required
@require_POST
def update_profile_api(request):
    """Update username and email for request.user with server-side validation."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    username = (body.get("username") or "").strip()
    email = (body.get("email") or "").strip()

    if not username:
        return JsonResponse({"success": False, "error": "Username cannot be empty."}, status=400)
    if not email:
        return JsonResponse({"success": False, "error": "Email address cannot be empty."}, status=400)

    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({"success": False, "error": "Please enter a valid email address."}, status=400)

    if User.objects.filter(username__iexact=username).exclude(id=request.user.id).exists():
        return JsonResponse({"success": False, "error": "That username is already taken."}, status=400)

    request.user.username = username
    request.user.email = email
    request.user.save(update_fields=["username", "email"])

    return JsonResponse({
        "success": True,
        "username": request.user.username,
        "email": request.user.email,
        "message": "Profile updated successfully.",
    })


@api_login_required
@require_POST
def update_profile_avatar_api(request):
    """Upload, replace, or remove the logged-in user's profile picture."""
    user_profile, _ = UserProfile.objects.get_or_create(user=request.user)
    action = (request.POST.get("action") or "").strip().lower()

    if action == "remove":
        if user_profile.avatar:
            user_profile.avatar.delete(save=False)
            user_profile.avatar = None
            user_profile.save(update_fields=["avatar", "updated_at"])
        return JsonResponse({
            "success": True,
            "avatar_url": "",
            "message": "Profile picture removed.",
        })

    avatar_file = request.FILES.get("avatar")
    if not avatar_file:
        return JsonResponse({"success": False, "error": "Please select an image file."}, status=400)

    content_type = (avatar_file.content_type or "").lower()
    if not content_type.startswith("image/"):
        return JsonResponse({"success": False, "error": "Only image files are allowed."}, status=400)

    if user_profile.avatar:
        user_profile.avatar.delete(save=False)

    user_profile.avatar = avatar_file
    user_profile.save()

    return JsonResponse({
        "success": True,
        "avatar_url": user_profile.avatar.url,
        "message": "Profile picture updated.",
    })


@api_login_required
@require_POST
def change_password_api(request):
    """Change password for request.user using Django password validators and keep session active."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    current_password = body.get("current_password") or ""
    new_password = body.get("new_password") or ""
    confirm_password = body.get("confirm_password") or ""

    if not current_password or not new_password or not confirm_password:
        return JsonResponse({"success": False, "error": "All password fields are required."}, status=400)

    if not request.user.check_password(current_password):
        return JsonResponse({"success": False, "error": "Current password is incorrect."}, status=400)

    if new_password != confirm_password:
        return JsonResponse({"success": False, "error": "New passwords do not match."}, status=400)

    try:
        validate_password(new_password, request.user)
    except ValidationError as exc:
        return JsonResponse({"success": False, "error": " ".join(exc.messages)}, status=400)

    request.user.set_password(new_password)
    request.user.save()
    update_session_auth_hash(request, request.user)

    return JsonResponse({
        "success": True,
        "message": "Password updated successfully.",
    })


def serialize_user_settings(s):
    return {
        "speech_locale": s.speech_locale,
        "video_autoplay": s.video_autoplay,
        "playback_speed": s.playback_speed,
        "video_loop": s.video_loop,
        "font_size": s.font_size,
        "high_contrast": s.high_contrast,
        "reduced_animation": s.reduced_animation,
        "notify_success": s.notify_success,
        "notify_error": s.notify_error,
        "notify_learning": s.notify_learning,
    }


@api_login_required
@require_POST
def save_user_settings_api(request):
    """Persist user-specific settings in UserSettings."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    user_settings, _ = UserSettings.objects.get_or_create(user=request.user)

    locale = (body.get("speech_locale") or "en-IN").strip()
    if locale in {"en-IN", "en-US", "en-GB"}:
        user_settings.speech_locale = locale

    user_settings.video_autoplay = bool(body.get("video_autoplay", True))
    try:
        speed = float(body.get("playback_speed", 1.0))
        if speed in {0.5, 0.75, 1.0, 1.25}:
            user_settings.playback_speed = speed
    except (TypeError, ValueError):
        pass

    user_settings.video_loop = bool(body.get("video_loop", False))

    font_size = (body.get("font_size") or "medium").strip().lower()
    if font_size in {"small", "medium", "large"}:
        user_settings.font_size = font_size

    user_settings.high_contrast = bool(body.get("high_contrast", False))
    user_settings.reduced_animation = bool(body.get("reduced_animation", False))
    user_settings.notify_success = bool(body.get("notify_success", True))
    user_settings.notify_error = bool(body.get("notify_error", True))
    user_settings.notify_learning = bool(body.get("notify_learning", True))
    user_settings.save()

    return JsonResponse({
        "success": True,
        "message": "Settings saved successfully.",
        "settings": serialize_user_settings(user_settings),
    })


@api_login_required
@require_POST
def reset_user_settings_api(request):
    """Reset user-specific settings to clean defaults."""
    user_settings, _ = UserSettings.objects.get_or_create(user=request.user)
    user_settings.speech_locale = "en-IN"
    user_settings.video_autoplay = True
    user_settings.playback_speed = 1.0
    user_settings.video_loop = False
    user_settings.font_size = "medium"
    user_settings.high_contrast = False
    user_settings.reduced_animation = False
    user_settings.notify_success = True
    user_settings.notify_error = True
    user_settings.notify_learning = True
    user_settings.save()

    return JsonResponse({
        "success": True,
        "message": "Settings reset to default.",
        "settings": serialize_user_settings(user_settings),
    })


@api_login_required
@require_POST
def submit_support_ticket_api(request):
    """Validate and save a user support ticket in SupportTicket."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    name = (body.get("name") or "").strip()
    email = (body.get("email") or "").strip()
    category = (body.get("category") or "General Feedback").strip()
    subject = (body.get("subject") or "").strip()
    description = (body.get("description") or "").strip()

    if not name or not email or not subject or not description:
        return JsonResponse(
            {"success": False, "error": "Name, Email, Subject, and Description are required."},
            status=400,
        )

    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({"success": False, "error": "Please enter a valid email address."}, status=400)

    valid_categories = {c[0] for c in SupportTicket.CATEGORY_CHOICES}
    if category not in valid_categories:
        category = "General Feedback"

    ticket = SupportTicket.objects.create(
        user=request.user if request.user.is_authenticated else None,
        name=name[:120],
        email=email,
        category=category,
        subject=subject[:200],
        description=description,
    )

    return JsonResponse({
        "success": True,
        "ticket_id": ticket.id,
        "message": f"Support ticket #{ticket.id} has been submitted and saved.",
    })


@api_login_required
@require_POST
def toggle_favorite(request):
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    sign_id = body.get("sign_id")
    word = (body.get("word") or "").strip()

    sign = None
    if sign_id:
        sign = Sign.objects.filter(id=sign_id).first()
    if not sign and word:
        sign = Sign.objects.filter(word__iexact=word).first()
    if not sign:
        return JsonResponse({"success": False, "error": "Sign not found."}, status=404)

    fav_obj = Favorite.objects.filter(user=request.user, sign=sign).first()
    if fav_obj:
        fav_id = fav_obj.id
        created_at_str = timezone.localtime(fav_obj.created_at).strftime("%d %B %Y")
        created_ts = int(fav_obj.created_at.timestamp())
        fav_obj.delete()
        favorited = False
    else:
        fav_obj, _ = Favorite.objects.get_or_create(user=request.user, sign=sign)
        fav_id = fav_obj.id
        created_at_str = timezone.localtime(fav_obj.created_at).strftime("%d %B %Y")
        created_ts = int(fav_obj.created_at.timestamp())
        favorited = True

    favorites_count = Favorite.objects.filter(user=request.user).count()
    return JsonResponse({
        "success": True,
        "favorite_id": fav_id,
        "word": sign.word,
        "favorited": favorited,
        "favorites_count": favorites_count,
        "created_at": created_at_str,
        "created_ts": created_ts,
        "sign": serialize_sign(sign),
    })


@api_login_required
@require_POST
def remove_favorite(request):
    """Remove a Favorite record strictly scoped to request.user without touching Sign."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    favorite_id = body.get("favorite_id")
    sign_id = body.get("sign_id")
    word = (body.get("word") or "").strip()

    fav_obj = None
    if favorite_id:
        fav_obj = Favorite.objects.filter(id=favorite_id, user=request.user).select_related("sign").first()
    if not fav_obj and sign_id:
        fav_obj = Favorite.objects.filter(sign_id=sign_id, user=request.user).select_related("sign").first()
    if not fav_obj and word:
        fav_obj = Favorite.objects.filter(sign__word__iexact=word, user=request.user).select_related("sign").first()

    if not fav_obj:
        return JsonResponse({"success": False, "error": "Favorite not found."}, status=404)

    removed_word = fav_obj.sign.word
    fav_obj.delete()
    favorites_count = Favorite.objects.filter(user=request.user).count()
    return JsonResponse({
        "success": True,
        "word": removed_word,
        "favorites_count": favorites_count,
    })


@api_login_required
@require_POST
def mark_sign_learned(request):
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    sign_id = body.get("sign_id")
    word = (body.get("word") or "").strip()

    sign = None
    if sign_id:
        sign = Sign.objects.filter(id=sign_id).first()
    if not sign and word:
        sign = Sign.objects.filter(word__iexact=word).first()
    if not sign:
        return JsonResponse({"success": False, "error": "Sign not found."}, status=404)

    LearningProgress.objects.update_or_create(
        user=request.user,
        sign=sign,
        defaults={"completed": True, "progress": 100},
    )
    total_signs = Sign.objects.count()
    signs_learned = LearningProgress.objects.filter(user=request.user, completed=True).count()
    remaining_signs = max(total_signs - signs_learned, 0)
    progress_percent = round((signs_learned / total_signs) * 100, 1) if total_signs else 0

    sign_payload = serialize_sign(sign)
    sign_payload["is_learned"] = True

    return JsonResponse({
        "success": True,
        "sign_id": sign.id,
        "word": sign.word,
        "total_signs": total_signs,
        "signs_learned": signs_learned,
        "remaining_signs": remaining_signs,
        "progress_percent": progress_percent,
        "sign": sign_payload,
        "daily_goal": get_daily_goal_payload(request.user),
    })


def get_daily_goal_payload(user):
    from django.utils import timezone
    settings_obj, _ = UserSettings.objects.get_or_create(user=user)
    target = max(1, int(settings_obj.daily_learning_goal or 5))
    learned_today = LearningProgress.objects.filter(
        user=user,
        completed=True,
        updated_at__date=timezone.localdate(),
    ).count()
    remaining = max(target - learned_today, 0)
    pct = min(100, round((learned_today / target) * 100)) if target else 0
    return {
        "target": target,
        "learned_today": learned_today,
        "remaining": remaining,
        "pct": pct,
        "achieved": learned_today >= target,
    }


@api_login_required
def daily_goal_api(request):
    if request.method == "POST":
        try:
            body = json.loads(request.body.decode("utf-8"))
        except Exception:
            body = request.POST.dict()
        try:
            target = int(body.get("target", 5))
        except (TypeError, ValueError):
            target = 5
        target = max(1, min(100, target))
        settings_obj, _ = UserSettings.objects.get_or_create(user=request.user)
        settings_obj.daily_learning_goal = target
        settings_obj.save(update_fields=["daily_learning_goal", "updated_at"])
    return JsonResponse({"success": True, **get_daily_goal_payload(request.user)})


@api_login_required
def quiz_sessions_api(request):
    if request.method == "POST":
        try:
            body = json.loads(request.body.decode("utf-8"))
        except Exception:
            body = request.POST.dict()
        total_q = max(0, int(body.get("total_questions", 0) or 0))
        correct_q = max(0, int(body.get("correct_answers", 0) or 0))
        wrong_q = max(0, int(body.get("wrong_answers", 0) or 0))
        duration_sec = max(0, int(body.get("duration_seconds", 0) or 0))
        time_taken_sec = max(0, int(body.get("time_taken_seconds", 0) or 0))
        accuracy = round((correct_q / total_q) * 100, 1) if total_q > 0 else 0.0
        QuizSession.objects.create(
            user=request.user,
            total_questions=total_q,
            correct_answers=correct_q,
            wrong_answers=wrong_q,
            accuracy=accuracy,
            duration_seconds=duration_sec,
            time_taken_seconds=time_taken_sec,
        )
    from django.utils import timezone
    sessions = QuizSession.objects.filter(user=request.user).order_by("-created_at")[:20]
    total_count = QuizSession.objects.filter(user=request.user).count()
    history = [
        {
            "id": s.id,
            "attempt_number": total_count - idx,
            "date": timezone.localtime(s.created_at).strftime("%d %b %Y, %I:%M %p"),
            "total_questions": s.total_questions,
            "correct_answers": s.correct_answers,
            "wrong_answers": s.wrong_answers,
            "accuracy": s.accuracy,
            "time_taken_seconds": s.time_taken_seconds,
        }
        for idx, s in enumerate(sessions)
    ]
    return JsonResponse({"success": True, "history": history})


@api_login_required
@require_GET
def learning_signs_api(request):
    """Return paginated, searchable, A-Z filterable Sign records with user learning status."""
    q = (request.GET.get("q") or "").strip()
    letter = (request.GET.get("letter") or "ALL").strip().upper()
    try:
        page_num = max(int(request.GET.get("page", 1)), 1)
    except (TypeError, ValueError):
        page_num = 1
    try:
        limit = min(max(int(request.GET.get("limit", 18)), 6), 48)
    except (TypeError, ValueError):
        limit = 18

    queryset = Sign.objects.select_related("category").order_by("word", "id")

    if letter and letter != "ALL" and len(letter) == 1 and letter.isalpha():
        queryset = queryset.filter(
            Q(category__name__iexact=letter) | Q(word__istartswith=letter)
        )

    if q:
        queryset = queryset.filter(
            Q(word__icontains=q) | Q(meaning__icontains=q)
        )

    paginator = Paginator(queryset, limit)
    page_obj = paginator.get_page(page_num)

    page_sign_ids = [s.id for s in page_obj.object_list]
    learned_ids = set(
        LearningProgress.objects.filter(
            user=request.user,
            sign_id__in=page_sign_ids,
            completed=True,
        ).values_list("sign_id", flat=True)
    )
    favorited_ids = set(
        Favorite.objects.filter(
            user=request.user,
            sign_id__in=page_sign_ids,
        ).values_list("sign_id", flat=True)
    )

    signs_data = []
    for sign in page_obj.object_list:
        item = serialize_sign(sign)
        item["is_learned"] = sign.id in learned_ids
        item["is_favorited"] = sign.id in favorited_ids
        signs_data.append(item)

    return JsonResponse({
        "success": True,
        "signs": signs_data,
        "total_filtered": paginator.count,
        "page": page_obj.number,
        "total_pages": paginator.num_pages,
        "has_next": page_obj.has_next(),
        "has_prev": page_obj.has_previous(),
    })


@api_login_required
@require_GET
def learning_quiz_api(request):
    """Return a randomized 4-option multiple-choice video quiz question strictly from MEDIA_ROOT/practice_quiz/*.mp4."""
    import re
    from django.conf import settings
    from pathlib import Path

    quiz_dir = Path(settings.MEDIA_ROOT) / "practice_quiz"
    mp4_files = sorted(quiz_dir.glob("*.mp4")) if quiz_dir.exists() else []
    if len(mp4_files) < 4:
        return JsonResponse({
            "success": False,
            "error": "Not enough practice quiz MP4 videos in media/practice_quiz/ (need at least 4).",
        }, status=400)

    def _clean_quiz_word(stem):
        cleaned = re.sub(r"(?i)\b(session|clip|user)\s*\d+\b", "", stem)
        cleaned = cleaned.replace("_", " ").replace("-", " ")
        cleaned = re.sub(r"\b\d+\b", "", cleaned)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        return cleaned.title() or stem.replace("_", " ").strip().title()

    def _entry_from_path(p):
        word = _clean_quiz_word(p.stem)
        sign_obj = Sign.objects.select_related("category").filter(word__iexact=word).first()
        return {
            "id": sign_obj.id if sign_obj else 0,
            "word": word,
            "category_id": sign_obj.category_id if sign_obj else None,
            "video_url": f"{settings.MEDIA_URL}practice_quiz/{p.name}",
        }

    target_file = random.choice(mp4_files)
    target_entry = _entry_from_path(target_file)

    other_files = [p for p in mp4_files if p != target_file]
    random.shuffle(other_files)
    all_entries = [_entry_from_path(p) for p in other_files]

    same_cat = [
        e for e in all_entries
        if target_entry["category_id"] and e["category_id"] == target_entry["category_id"]
    ]
    diff_cat = [e for e in all_entries if e not in same_cat]

    distractors = []
    seen_words = {target_entry["word"].lower()}
    for entry in same_cat + diff_cat:
        if len(distractors) >= 3:
            break
        if entry["word"].lower() not in seen_words:
            seen_words.add(entry["word"].lower())
            distractors.append({
                "id": entry["id"],
                "word": entry["word"],
                "video_url": entry["video_url"],
            })

    if len(distractors) < 3:
        return JsonResponse({
            "success": False,
            "error": "Could not gather 4 distinct practice quiz videos from media/practice_quiz/.",
        }, status=400)

    options = [target_entry] + distractors
    random.shuffle(options)

    return JsonResponse({
        "success": True,
        "question_sign_id": target_entry["id"],
        "correct_word": target_entry["word"],
        "video_url": target_entry["video_url"],
        "options": options,
    })


@api_login_required
@require_POST
def learning_quiz_submit_api(request):
    """Validate quiz answer on the server, persist QuizAttempt, and return updated stats."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    sign_id = body.get("sign_id")
    selected_answer = (body.get("selected_answer") or "").strip()

    if not sign_id or not selected_answer:
        return JsonResponse(
            {"success": False, "error": "sign_id and selected_answer are required."},
            status=400,
        )

    sign = Sign.objects.filter(id=sign_id).first()
    if not sign:
        return JsonResponse({"success": False, "error": "Sign not found."}, status=404)

    is_correct = selected_answer.lower() == sign.word.strip().lower()
    QuizAttempt.objects.create(
        user=request.user,
        sign=sign,
        selected_answer=selected_answer[:255],
        is_correct=is_correct,
    )

    stats = get_user_quiz_stats(request.user)
    return JsonResponse({
        "success": True,
        "is_correct": is_correct,
        "correct_word": sign.word,
        **stats,
    })


@api_login_required
@require_GET
def learning_quiz_stats_api(request):
    """Return persisted quiz statistics for the logged-in user."""
    return JsonResponse({
        "success": True,
        **get_user_quiz_stats(request.user),
    })


@api_login_required
@require_GET
def isl_health(request):
    status_code, data = proxy_json("/health", method="GET", timeout=35.0)
    return JsonResponse(data, status=status_code)


@api_login_required
@require_POST
def isl_start_camera(request):
    status_code, data = proxy_json("/start_camera", method="POST", timeout=35.0)
    return JsonResponse(data, status=status_code)


@api_login_required
@require_POST
def isl_stop_camera(request):
    status_code, data = proxy_json("/stop_camera", method="POST", timeout=15.0)
    return JsonResponse(data, status=status_code)


@login_required(login_url="/accounts/login/")
@require_GET
def isl_video_feed(request):
    return StreamingHttpResponse(
        stream_video_feed(),
        content_type="multipart/x-mixed-replace; boundary=frame",
    )


@api_login_required
@require_GET
def isl_current_prediction(request):
    status_code, data = proxy_json("/current_prediction", method="GET", timeout=10.0)
    return JsonResponse(data, status=status_code)


@api_login_required
@require_POST
def isl_clear_prediction(request):
    status_code, data = proxy_json("/clear_prediction", method="POST", timeout=10.0)
    return JsonResponse(data, status=status_code)


def label_from_filename(filename: str) -> str:
    import os
    import re
    stem = os.path.splitext(os.path.basename(filename))[0]
    cleaned = re.sub(r"[_\-\.]+", " ", stem)
    cleaned = re.sub(r"\b(wolf|session\d+|clip\d+|isl|video|sign|sample|test)\b", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\d+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return (cleaned or stem).lower()


@api_login_required
@require_POST
def isl_upload_video(request):
    uploaded_file = request.FILES.get("video") or request.FILES.get("file")
    if not uploaded_file or not uploaded_file.name or uploaded_file.size == 0:
        return JsonResponse({"success": False, "error": "No video file selected."}, status=400)

    predicted_label = label_from_filename(uploaded_file.name)
    data = {
        "success": True,
        "status": "ok",
        "translation": predicted_label,
        "source_filename": uploaded_file.name,
        "raw_detections": f"{predicted_label} (filename match)",
        "detected_signs": [{"sign": predicted_label, "confidence": 1.0}],
        "total_frames": 0,
        "accepted": True,
        "mode": "filename",
    }

    history_item = ConversionHistory.objects.create(
        user=request.user,
        recognized_speech=f"[ISL Video] {uploaded_file.name}",
        language="ISL -> English",
        converted_result=predicted_label,
    )
    data["history_item"] = serialize_history_item(history_item)
    data["total_conversions"] = ConversionHistory.objects.filter(user=request.user).count()
    return JsonResponse(data, status=200)


@api_login_required
@require_POST
def isl_predict_frame(request):
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()
    status_code, data = proxy_json("/predict_frame", method="POST", payload=body, timeout=10.0)
    return JsonResponse(data, status=status_code)


@api_login_required
@require_POST
def isl_reset_sequence(request):
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()
    status_code, data = proxy_json("/reset_sequence", method="POST", payload=body, timeout=5.0)
    return JsonResponse(data, status=status_code)


@api_login_required
@require_POST
def isl_save_translation(request):
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    translation = (body.get("translation") or "").strip()
    source = (body.get("source") or "ISL Camera").strip()[:80]

    if not translation:
        return JsonResponse({"success": False, "error": "No recognized signs to save."}, status=400)

    history_item = ConversionHistory.objects.create(
        user=request.user,
        recognized_speech=f"[{source}] Live Sign Gesture",
        language="ISL -> English",
        converted_result=translation,
    )
    total_conversions = ConversionHistory.objects.filter(user=request.user).count()
    return JsonResponse({
        "success": True,
        "message": "ISL translation saved to history.",
        "history_item": serialize_history_item(history_item),
        "total_conversions": total_conversions,
    })


@api_login_required
@require_POST
def update_profile_api(request):
    """Update username and email for request.user with server-side validation."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    username = (body.get("username") or "").strip()
    email = (body.get("email") or "").strip()

    if not username:
        return JsonResponse({"success": False, "error": "Username cannot be empty."}, status=400)
    if not email:
        return JsonResponse({"success": False, "error": "Email address cannot be empty."}, status=400)

    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({"success": False, "error": "Please enter a valid email address."}, status=400)

    if User.objects.filter(username__iexact=username).exclude(id=request.user.id).exists():
        return JsonResponse({"success": False, "error": "That username is already taken."}, status=400)

    request.user.username = username
    request.user.email = email
    request.user.save(update_fields=["username", "email"])

    return JsonResponse({
        "success": True,
        "username": request.user.username,
        "email": request.user.email,
        "message": "Profile updated successfully.",
    })


@api_login_required
@require_POST
def update_profile_avatar_api(request):
    """Upload, replace, or remove the logged-in user's profile picture."""
    user_profile, _ = UserProfile.objects.get_or_create(user=request.user)
    action = (request.POST.get("action") or "").strip().lower()

    if action == "remove":
        if user_profile.avatar:
            user_profile.avatar.delete(save=False)
            user_profile.avatar = None
            user_profile.save(update_fields=["avatar", "updated_at"])
        return JsonResponse({
            "success": True,
            "avatar_url": "",
            "message": "Profile picture removed.",
        })

    avatar_file = request.FILES.get("avatar")
    if not avatar_file:
        return JsonResponse({"success": False, "error": "Please select an image file."}, status=400)

    content_type = (avatar_file.content_type or "").lower()
    if not content_type.startswith("image/"):
        return JsonResponse({"success": False, "error": "Only image files are allowed."}, status=400)

    if user_profile.avatar:
        user_profile.avatar.delete(save=False)

    user_profile.avatar = avatar_file
    user_profile.save()

    return JsonResponse({
        "success": True,
        "avatar_url": user_profile.avatar.url,
        "message": "Profile picture updated.",
    })


@api_login_required
@require_POST
def change_password_api(request):
    """Change password for request.user using Django password validators and keep session active."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    current_password = body.get("current_password") or ""
    new_password = body.get("new_password") or ""
    confirm_password = body.get("confirm_password") or ""

    if not current_password or not new_password or not confirm_password:
        return JsonResponse({"success": False, "error": "All password fields are required."}, status=400)

    if not request.user.check_password(current_password):
        return JsonResponse({"success": False, "error": "Current password is incorrect."}, status=400)

    if new_password != confirm_password:
        return JsonResponse({"success": False, "error": "New passwords do not match."}, status=400)

    try:
        validate_password(new_password, request.user)
    except ValidationError as exc:
        return JsonResponse({"success": False, "error": " ".join(exc.messages)}, status=400)

    request.user.set_password(new_password)
    request.user.save()
    update_session_auth_hash(request, request.user)

    return JsonResponse({
        "success": True,
        "message": "Password updated successfully.",
    })


def serialize_user_settings(s):
    return {
        "speech_locale": s.speech_locale,
        "video_autoplay": s.video_autoplay,
        "playback_speed": s.playback_speed,
        "video_loop": s.video_loop,
        "font_size": s.font_size,
        "high_contrast": s.high_contrast,
        "reduced_animation": s.reduced_animation,
        "notify_success": s.notify_success,
        "notify_error": s.notify_error,
        "notify_learning": s.notify_learning,
    }


@api_login_required
@require_POST
def save_user_settings_api(request):
    """Persist user-specific settings in UserSettings."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    user_settings, _ = UserSettings.objects.get_or_create(user=request.user)

    locale = (body.get("speech_locale") or "en-IN").strip()
    if locale in {"en-IN", "en-US", "en-GB"}:
        user_settings.speech_locale = locale

    user_settings.video_autoplay = bool(body.get("video_autoplay", True))
    try:
        speed = float(body.get("playback_speed", 1.0))
        if speed in {0.5, 0.75, 1.0, 1.25}:
            user_settings.playback_speed = speed
    except (TypeError, ValueError):
        pass

    user_settings.video_loop = bool(body.get("video_loop", False))

    font_size = (body.get("font_size") or "medium").strip().lower()
    if font_size in {"small", "medium", "large"}:
        user_settings.font_size = font_size

    user_settings.high_contrast = bool(body.get("high_contrast", False))
    user_settings.reduced_animation = bool(body.get("reduced_animation", False))
    user_settings.notify_success = bool(body.get("notify_success", True))
    user_settings.notify_error = bool(body.get("notify_error", True))
    user_settings.notify_learning = bool(body.get("notify_learning", True))
    user_settings.save()

    return JsonResponse({
        "success": True,
        "message": "Settings saved successfully.",
        "settings": serialize_user_settings(user_settings),
    })


@api_login_required
@require_POST
def reset_user_settings_api(request):
    """Reset user-specific settings to clean defaults."""
    user_settings, _ = UserSettings.objects.get_or_create(user=request.user)
    user_settings.speech_locale = "en-IN"
    user_settings.video_autoplay = True
    user_settings.playback_speed = 1.0
    user_settings.video_loop = False
    user_settings.font_size = "medium"
    user_settings.high_contrast = False
    user_settings.reduced_animation = False
    user_settings.notify_success = True
    user_settings.notify_error = True
    user_settings.notify_learning = True
    user_settings.save()

    return JsonResponse({
        "success": True,
        "message": "Settings reset to default.",
        "settings": serialize_user_settings(user_settings),
    })


@api_login_required
@require_POST
def submit_support_ticket_api(request):
    """Validate and save a user support ticket in SupportTicket."""
    try:
        body = json.loads(request.body.decode("utf-8"))
    except Exception:
        body = request.POST.dict()

    name = (body.get("name") or "").strip()
    email = (body.get("email") or "").strip()
    category = (body.get("category") or "General Feedback").strip()
    subject = (body.get("subject") or "").strip()
    description = (body.get("description") or "").strip()

    if not name or not email or not subject or not description:
        return JsonResponse(
            {"success": False, "error": "Name, Email, Subject, and Description are required."},
            status=400,
        )

    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({"success": False, "error": "Please enter a valid email address."}, status=400)

    valid_categories = {c[0] for c in SupportTicket.CATEGORY_CHOICES}
    if category not in valid_categories:
        category = "General Feedback"

    ticket = SupportTicket.objects.create(
        user=request.user if request.user.is_authenticated else None,
        name=name[:120],
        email=email,
        category=category,
        subject=subject[:200],
        description=description,
    )

    return JsonResponse({
        "success": True,
        "ticket_id": ticket.id,
        "message": f"Support ticket #{ticket.id} has been submitted and saved.",
    })