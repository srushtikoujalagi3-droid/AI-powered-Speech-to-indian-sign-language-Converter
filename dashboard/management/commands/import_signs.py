from pathlib import Path
import shutil

from django.conf import settings
from django.core.management.base import BaseCommand

from dashboard.models import Category, Sign, SignReference


VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov", ".m4v"}
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp"}

COMPOUND_ALIASES = {
    "college_school": ["college", "school"],
    "i_me_mine_my": ["i", "me", "mine", "my"],
    "like_love": ["like", "love"],
    "don't_care": ["don't care", "dont care"],
    "some_how": ["some how", "somehow"],
    "some_one": ["some one", "someone"],
    "thank": ["thank", "thanks"],
}


def _word_list_from_stem(stem):
    """Map a filename stem (e.g. 'Zebra_Crossing') to one or more English sign words."""
    normalized_key = stem.strip().lower()
    if normalized_key in COMPOUND_ALIASES:
        return COMPOUND_ALIASES[normalized_key]
    cleaned = " ".join(stem.replace("_", " ").split())
    return [cleaned] if cleaned else []


def _category_for_file(file_path, media_kind, word):
    """Determine a tidy Category name from the parent folder or sign word."""
    parent_name = file_path.parent.name.strip()
    if parent_name and parent_name.lower() not in {"videos", "images", "signs", "static", "media"}:
        return parent_name.upper() if len(parent_name) == 1 else parent_name
    if media_kind == "image":
        return "Common ISL Signs"
    first_char = word[:1].upper()
    if first_char.isalpha():
        return first_char
    return "General ISL Signs"


class Command(BaseCommand):
    help = (
        "Import English ISL sign videos and images into media/signs/ and register them "
        "in the Sign database without creating duplicates."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--source",
            type=str,
            default="",
            help="Optional folder path containing sign files or A-Z subfolders to import.",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Preview what would be imported or updated without modifying files or database.",
        )

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        custom_source = (options.get("source") or "").strip()

        base_dir = Path(settings.BASE_DIR)
        media_root = Path(settings.MEDIA_ROOT)
        video_dest_dir = media_root / "signs" / "videos"
        image_dest_dir = media_root / "signs" / "images"

        if not dry_run:
            video_dest_dir.mkdir(parents=True, exist_ok=True)
            image_dest_dir.mkdir(parents=True, exist_ok=True)

        if custom_source:
            source_path = Path(custom_source)
            if not source_path.is_absolute():
                source_path = base_dir / source_path
            if not source_path.exists():
                self.stdout.write(self.style.ERROR(f"Source path not found: {source_path}"))
                return
            scan_roots = [source_path]
        else:
            scan_roots = [
                base_dir / "dashboard" / "static" / "dashboard" / "images" / "signs",
                base_dir / "signs",
                media_root / "signs" / "videos",
                media_root / "signs" / "images",
            ]

        candidates = []
        seen_files = set()
        for root in scan_roots:
            if not root.exists():
                continue
            for file_path in sorted(root.rglob("*")):
                if not file_path.is_file():
                    continue
                ext = file_path.suffix.lower()
                if ext not in VIDEO_EXTENSIONS and ext not in IMAGE_EXTENSIONS:
                    continue
                resolved = file_path.resolve()
                if resolved in seen_files:
                    continue
                seen_files.add(resolved)
                candidates.append(file_path)

        if not candidates:
            self.stdout.write(self.style.WARNING("No sign video or image files found to import."))
            return

        created_count = 0
        updated_count = 0
        unchanged_count = 0
        copied_count = 0

        for src_file in candidates:
            ext = src_file.suffix.lower()
            is_video = ext in VIDEO_EXTENSIONS
            media_kind = "video" if is_video else "image"
            dest_dir = video_dest_dir if is_video else image_dest_dir
            rel_prefix = "signs/videos" if is_video else "signs/images"

            # Preserve subfolder structure inside media/signs/videos or images only if nested inside media,
            # otherwise place cleanly in media/signs/<videos|images>/<filename>
            try:
                src_rel_to_dest = src_file.resolve().relative_to(dest_dir.resolve())
                rel_media_path = f"{rel_prefix}/{src_rel_to_dest.as_posix()}"
                dest_file = src_file
            except ValueError:
                rel_media_path = f"{rel_prefix}/{src_file.name}"
                dest_file = dest_dir / src_file.name

            if dest_file.resolve() != src_file.resolve():
                needs_copy = (
                    not dest_file.exists()
                    or dest_file.stat().st_size != src_file.stat().st_size
                )
                if needs_copy:
                    if not dry_run:
                        dest_file.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(src_file, dest_file)
                    copied_count += 1

            words = _word_list_from_stem(src_file.stem)
            if not words:
                continue

            for word in words:
                category_name = _category_for_file(src_file, media_kind, word)

                sign = Sign.objects.filter(word__iexact=word, language="English").first()
                if sign is None and len(words) == 1:
                    if is_video:
                        sign = Sign.objects.filter(video=rel_media_path, language="English").first()
                    else:
                        sign = Sign.objects.filter(image=rel_media_path, language="English").first()

                if sign is None:
                    if not dry_run:
                        category, _ = Category.objects.get_or_create(name=category_name)
                        sign = Sign(
                            word=word,
                            meaning=f"ISL sign for {word}",
                            category=category,
                            language="English",
                        )
                        if is_video:
                            sign.video.name = rel_media_path
                        else:
                            sign.image.name = rel_media_path
                        sign.save()
                        SignReference.objects.get_or_create(
                            sign=sign,
                            source_name="Local Sign Asset",
                        )
                    created_count += 1
                else:
                    changed = False
                    if is_video and sign.video.name != rel_media_path:
                        sign.video.name = rel_media_path
                        changed = True
                    elif not is_video and sign.image.name != rel_media_path:
                        sign.image.name = rel_media_path
                        changed = True

                    if sign.category is None:
                        if not dry_run:
                            category, _ = Category.objects.get_or_create(name=category_name)
                            sign.category = category
                        changed = True

                    if changed:
                        if not dry_run:
                            sign.save()
                        updated_count += 1
                    else:
                        unchanged_count += 1

        prefix = "[DRY RUN] " if dry_run else ""
        self.stdout.write(
            self.style.SUCCESS(
                f"{prefix}Scanned {len(candidates)} asset(s): "
                f"{created_count} created, {updated_count} updated, "
                f"{unchanged_count} unchanged, {copied_count} copied to media/signs/."
            )
        )
