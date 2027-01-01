import os
import shutil
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "speech_to_isl.settings")

if os.environ.get("VERCEL"):
    src_db = BASE_DIR / "db.sqlite3"
    tmp_db = Path("/tmp/db.sqlite3")
    if src_db.exists() and not tmp_db.exists():
        shutil.copy2(src_db, tmp_db)

from speech_to_isl.wsgi import application

app = application
