from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand

from dashboard.models import Category, Sign, SignReference


COMPOUND_ALIASES = {
    "college_school": ["college", "school"],
    "i_me_mine_my": ["i", "me", "mine", "my"],
    "like_love": ["like", "love"],
    "don't_care": ["don't care", "dont care"],
    "some_how": ["some how", "somehow"],
    "some_one": ["some one", "someone"],
    "thank": ["thank", "thanks"],
}


class Command(BaseCommand):
    help = "Import Sign-Speak ISL images from media/signs/images/ into the Sign database"

    def handle(self, *args, **options):
        images_dir = Path(settings.MEDIA_ROOT) / "signs" / "images"

        if not images_dir.exists():
            self.stdout.write(self.style.ERROR(f"Images directory not found: {images_dir}"))
            return

        image_files = sorted(images_dir.glob("*.jpg"))
        if not image_files:
            self.stdout.write(self.style.WARNING("No JPG files found in media/signs/images/."))
            return

        category, _ = Category.objects.get_or_create(name="Common ISL Signs")
        imported = 0

        for img_file in image_files:
            stem = img_file.stem
            words = COMPOUND_ALIASES.get(stem, [stem.replace("_", " ")])

            for word in words:
                sign, _ = Sign.objects.get_or_create(
                    word=word,
                    language="English",
                    defaults={
                        "meaning": f"ISL sign for {word}",
                        "category": category,
                    },
                )
                if not sign.category:
                    sign.category = category
                sign.image.name = f"signs/images/{img_file.name}"
                sign.save()

                SignReference.objects.get_or_create(
                    sign=sign,
                    source_name="Sign-Speak",
                )
                imported += 1

        self.stdout.write(
            self.style.SUCCESS(
                f"Successfully registered {imported} ISL sign image entries from {len(image_files)} files!"
            )
        )
