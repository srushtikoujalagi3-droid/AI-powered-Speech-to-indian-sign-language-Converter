# AI-Powered Speech to Indian Sign Language (ISL) Converter

A Django web application for bidirectional English ↔ Indian Sign Language (ISL) communication, featuring:

- **Speech & Text to ISL:** Web Speech API + NLTK NLP processing + ISLRTC sign video visualization.
- **ISL to Text & Speech:** Live webcam and video upload recognition using MediaPipe + Bidirectional LSTM (`ml_models/`).
- **ISL Learning & Practice:** Interactive sign browser, Daily Learning Goal, Timed Quiz (Sign Recognition & Meaning Challenge), and Quiz Completion History.
- **Personalization & Support:** Conversion History timeline, Favorites, Emergency Communication phrases, Profile, Settings, and Help & Support.

## Setup
```bash
python -m venv venv314
venv314\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

## Deployment (Render / Railway)
- `Procfile` and `requirements.txt` are included for Python/Django hosts (Render, Railway).
- Set environment variables from `.env.example` (`SECRET_KEY`, `DEBUG=False`, `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`).
- **Note on Vercel:** Vercel serverless functions do not support persistent SQLite databases or large `media/` ISL video batches (>50–100 MB), which is why a bare Vercel deployment shows 404. Use Render or Railway for the live Django server.
