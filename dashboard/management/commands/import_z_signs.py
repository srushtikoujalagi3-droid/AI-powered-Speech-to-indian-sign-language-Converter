from pathlib import Path
import shutil

from django.conf import settings
from django.core.management.base import BaseCommand

from dashboard.models import Sign, Category, SignReference


class Command(BaseCommand):
    help = "Import Z folder ISL videos into the Sign database"

    def handle(self, *args, **options):

        source_folder = (
            settings.BASE_DIR
            / "dashboard"
            / "static"
            / "dashboard"
            / "images"
            / "signs"
            / "Z"
        )

        destination_folder = Path(settings.BASE_DIR) / "media" / "signs" / "videos"

        if not source_folder.exists():
            self.stdout.write(
                self.style.ERROR("Z folder not found!")
            )
            return

        destination_folder.mkdir(
            parents=True,
            exist_ok=True
        )

        category, created = Category.objects.get_or_create(
            name="Z"
        )

        video_files = list(source_folder.glob("*.mp4"))

        if not video_files:
            self.stdout.write(
                self.style.WARNING("No MP4 files found.")
            )
            return

        imported = 0

        for video_file in video_files:

            word = video_file.stem.replace("_", " ")

            destination = destination_folder / video_file.name

            shutil.copy2(video_file, destination)

            sign, created = Sign.objects.get_or_create(
                word=word,
                language="English",
                defaults={
                    "meaning": f"ISL sign for {word}",
                    "category": category,
                }
            )

            sign.category = category
            sign.video.name = f"signs/videos/{video_file.name}"
            sign.save()

            SignReference.objects.get_or_create(
                sign=sign,
                source_name="ISLRT"
            )

            imported += 1

        self.stdout.write(
            self.style.SUCCESS(
                f"Successfully registered {imported} Z signs!"
            )
        )