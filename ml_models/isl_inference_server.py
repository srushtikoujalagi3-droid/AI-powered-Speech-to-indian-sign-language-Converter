import base64
import os
import sys
import time
import uuid
import threading
from collections import deque
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
os.environ.setdefault("KERAS_HOME", str(BASE_DIR / ".keras"))

import cv2
import joblib
import mediapipe as mp
import numpy as np
import tensorflow as tf
from flask import Flask, Response, jsonify, request
from werkzeug.utils import secure_filename

try:
    import pyttsx3
except ImportError:
    pyttsx3 = None


MODEL_FILE = BASE_DIR / "sign_lstm_model.keras"
ENCODER_FILE = BASE_DIR / "label_encoder.joblib"
UPLOAD_FOLDER = BASE_DIR / "tmp_uploads"
UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)

PORT = int(os.environ.get("ISL_ML_PORT", "5001"))

FRAMES_PER_SAMPLE = 30
FEATURES_PER_FRAME = 126
CONFIDENCE_THRESHOLD = 0.75

app = Flask(__name__)

model = None
label_encoder = None
model_loaded = False

camera = None
camera_active = False
camera_lock = threading.Lock()
prediction_lock = threading.Lock()
tts_lock = threading.Lock()

live_detector_lock = threading.Lock()
live_hands_detector = None
client_sequences = {}
client_lock = threading.Lock()

current_prediction = {
    "sign": "Waiting...",
    "confidence": 0.0,
    "timestamp": time.time(),
}

mp_hands = mp.solutions.hands
mp_drawing = mp.solutions.drawing_utils


def get_hands_detector():
    global live_hands_detector
    if live_hands_detector is None:
        live_hands_detector = mp_hands.Hands(
            static_image_mode=False,
            max_num_hands=2,
            min_detection_confidence=0.6,
            min_tracking_confidence=0.6,
        )
    return live_hands_detector


def load_model():
    global model, label_encoder, model_loaded
    try:
        if MODEL_FILE.exists() and ENCODER_FILE.exists():
            model = tf.keras.models.load_model(str(MODEL_FILE))
            label_encoder = joblib.load(str(ENCODER_FILE))
            model_loaded = True
            print(f"[ML Service] Loaded model with {len(label_encoder.classes_)} classes.", flush=True)
            return True
        print("[ML Service] Model or encoder file missing.", flush=True)
    except Exception as exc:
        print(f"[ML Service] Error loading model: {exc}", flush=True)
    model_loaded = False
    return False


def normalize_landmarks(landmarks):
    if not landmarks:
        return None
    points = np.array([[lm.x, lm.y, lm.z] for lm in landmarks])
    wrist = points[0]
    points = points - wrist
    max_dist = np.max(np.linalg.norm(points, axis=1))
    if max_dist > 0:
        points = points / max_dist
    return points.flatten()


def extract_features(multi_hand_landmarks):
    features = []
    if multi_hand_landmarks:
        for i in range(2):
            if i < len(multi_hand_landmarks):
                normalized = normalize_landmarks(multi_hand_landmarks[i].landmark)
                features.extend(normalized)
            else:
                features.extend([0] * 63)
    else:
        features.extend([0] * 126)
    return np.array(features)


def update_prediction(sign, confidence):
    global current_prediction
    if confidence >= CONFIDENCE_THRESHOLD:
        with prediction_lock:
            current_prediction = {
                "sign": str(sign),
                "confidence": float(confidence),
                "timestamp": time.time(),
            }


def generate_frames():
    global camera, camera_active
    sequence = deque(maxlen=FRAMES_PER_SAMPLE)
    frame_count = 0
    prediction_interval = 10
    last_predicted_sign = None
    last_predicted_confidence = 0.0
    hand_detection_buffer = deque(maxlen=5)

    with mp_hands.Hands(
        static_image_mode=False,
        max_num_hands=2,
        min_detection_confidence=0.7,
        min_tracking_confidence=0.7,
    ) as hands:
        while camera_active:
            with camera_lock:
                if camera is None or not camera_active:
                    break
                success, frame = camera.read()

            if not success:
                time.sleep(0.02)
                continue

            frame_count += 1
            frame = cv2.flip(frame, 1)
            current_hand_detected = False

            if frame_count % 2 == 0:
                img_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                results = hands.process(img_rgb)
                current_hand_detected = results.multi_hand_landmarks is not None
                hand_detection_buffer.append(current_hand_detected)
                features = extract_features(results.multi_hand_landmarks)
                sequence.append(features)

                if results.multi_hand_landmarks:
                    for hand_landmarks in results.multi_hand_landmarks:
                        mp_drawing.draw_landmarks(
                            frame,
                            hand_landmarks,
                            mp_hands.HAND_CONNECTIONS,
                            mp_drawing.DrawingSpec(color=(0, 255, 0), thickness=2, circle_radius=2),
                            mp_drawing.DrawingSpec(color=(255, 255, 255), thickness=2),
                        )

            hand_detected_smooth = sum(hand_detection_buffer) >= 2
            display_label = "No hand detected"
            display_confidence = 0.0

            if hand_detected_smooth:
                if (
                    len(sequence) == FRAMES_PER_SAMPLE
                    and model is not None
                    and frame_count % prediction_interval == 0
                ):
                    x_input = np.array(sequence).reshape(1, FRAMES_PER_SAMPLE, FEATURES_PER_FRAME)
                    pred_probs = model.predict(x_input, verbose=0)[0]
                    pred_index = int(np.argmax(pred_probs))
                    confidence = float(pred_probs[pred_index])

                    if confidence >= CONFIDENCE_THRESHOLD:
                        predicted_label = str(label_encoder.inverse_transform([pred_index])[0])
                        display_label = predicted_label
                        display_confidence = confidence

                        if predicted_label != last_predicted_sign:
                            update_prediction(predicted_label, confidence)
                            last_predicted_sign = predicted_label
                            last_predicted_confidence = confidence
                    else:
                        display_label = "Detecting..."
                        display_confidence = confidence
                elif last_predicted_sign:
                    display_label = last_predicted_sign
                    display_confidence = last_predicted_confidence
                else:
                    display_label = "Detecting..."
            else:
                display_label = "No hand detected"
                display_confidence = 0.0

            overlay_height = 100
            cv2.rectangle(frame, (0, 0), (frame.shape[1], overlay_height), (0, 0, 0), -1)

            if hand_detected_smooth and display_confidence >= CONFIDENCE_THRESHOLD:
                text_color = (0, 255, 0)
            elif hand_detected_smooth:
                text_color = (0, 165, 255)
            else:
                text_color = (160, 160, 160)

            cv2.putText(frame, f"Sign: {display_label}", (10, 35), cv2.FONT_HERSHEY_SIMPLEX, 1.0, text_color, 2)
            cv2.putText(
                frame,
                f"Confidence: {display_confidence * 100:.1f}%",
                (10, 70),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.7,
                (255, 255, 255),
                2,
            )

            buffer_text = f"Buffer: {len(sequence)}/{FRAMES_PER_SAMPLE}"
            cv2.putText(
                frame,
                buffer_text,
                (frame.shape[1] - 200, 35),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.6,
                (200, 200, 200),
                1,
            )

            cv2.circle(frame, (frame.shape[1] - 30, 70), 8, (0, 0, 255), -1)
            cv2.putText(frame, "LIVE", (frame.shape[1] - 75, 75), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 255), 2)

            ret, buffer = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
            if not ret:
                continue

            yield (
                b"--frame\r\n"
                b"Content-Type: image/jpeg\r\n\r\n" + buffer.tobytes() + b"\r\n"
            )


@app.route("/health")
def health():
    classes = label_encoder.classes_.tolist() if label_encoder is not None else []
    return jsonify({
        "status": "ok",
        "model_loaded": model_loaded,
        "camera_active": camera_active,
        "signs_count": len(classes),
        "classes": classes,
    })


@app.route("/current_prediction")
def get_current_prediction():
    with prediction_lock:
        return jsonify(current_prediction)


@app.route("/clear_prediction", methods=["POST"])
def clear_prediction():
    global current_prediction
    with prediction_lock:
        current_prediction = {
            "sign": "Waiting...",
            "confidence": 0.0,
            "timestamp": time.time(),
        }
    return jsonify({"success": True})


@app.route("/start_camera", methods=["POST"])
def start_camera():
    global camera, camera_active, current_prediction

    if not model_loaded:
        return jsonify({"success": False, "error": "LSTM model is not loaded."}), 500

    with camera_lock:
        if camera is not None and camera_active:
            return jsonify({"success": True, "already_running": True})

        camera = cv2.VideoCapture(0)
        if not camera.isOpened() and os.name == "nt":
            camera.release()
            camera = cv2.VideoCapture(0, cv2.CAP_DSHOW)
        if not camera.isOpened():
            camera = None
            camera_active = False
            return jsonify({"success": False, "error": "Could not open webcam (index 0). Allow browser camera permission or check Windows Camera privacy settings."})

        camera.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        camera.set(cv2.CAP_PROP_FPS, 30)
        camera_active = True

        with prediction_lock:
            current_prediction = {
                "sign": "Waiting...",
                "confidence": 0.0,
                "timestamp": time.time(),
            }

        return jsonify({"success": True})


@app.route("/stop_camera", methods=["POST"])
def stop_camera():
    global camera, camera_active
    with camera_lock:
        camera_active = False
        if camera is not None:
            camera.release()
            camera = None
    return jsonify({"success": True})


@app.route("/video_feed")
def video_feed():
    if not camera_active:
        return "Camera not started", 400
    return Response(generate_frames(), mimetype="multipart/x-mixed-replace; boundary=frame")


@app.route("/predict_frame", methods=["POST"])
def predict_frame():
    global model, label_encoder, model_loaded
    if not model_loaded:
        return jsonify({"success": False, "error": "Model not loaded"}), 500

    data = request.get_json(silent=True) or {}
    image_data = data.get("image")
    if not image_data:
        return jsonify({"success": False, "error": "No image data"}), 400

    session_id = data.get("session_id", "default")

    if "," in image_data:
        image_data = image_data.split(",", 1)[1]

    try:
        raw_bytes = base64.b64decode(image_data)
        np_arr = np.frombuffer(raw_bytes, np.uint8)
        frame = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
        if frame is None:
            return jsonify({"success": False, "error": "Failed to decode frame"}), 400
    except Exception as exc:
        return jsonify({"success": False, "error": str(exc)}), 400

    with live_detector_lock:
        detector = get_hands_detector()
        img_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        results = detector.process(img_rgb)

    features = extract_features(results.multi_hand_landmarks)

    with client_lock:
        if session_id not in client_sequences:
            client_sequences[session_id] = deque(maxlen=FRAMES_PER_SAMPLE)
        seq = client_sequences[session_id]
        seq.append(features)
        seq_snapshot = list(seq)

    hand_detected = bool(results.multi_hand_landmarks and len(results.multi_hand_landmarks) > 0)
    landmarks_data = []
    if hand_detected:
        for hand_lms in results.multi_hand_landmarks:
            landmarks_data.append([{"x": float(lm.x), "y": float(lm.y), "z": float(lm.z)} for lm in hand_lms.landmark])

    sign = "Detecting..."
    confidence = 0.0

    if hand_detected and len(seq_snapshot) == FRAMES_PER_SAMPLE:
        x_input = np.array(seq_snapshot, dtype=np.float32).reshape(1, FRAMES_PER_SAMPLE, FEATURES_PER_FRAME)
        pred_probs = model(x_input, training=False).numpy()[0]
        pred_index = int(np.argmax(pred_probs))
        confidence = float(pred_probs[pred_index])

        if confidence >= CONFIDENCE_THRESHOLD:
            sign = str(label_encoder.inverse_transform([pred_index])[0])
            update_prediction(sign, confidence)
        else:
            sign = "Detecting..."
    elif not hand_detected:
        sign = "No hand detected"
        confidence = 0.0
    else:
        sign = f"Buffering ({len(seq_snapshot)}/{FRAMES_PER_SAMPLE})..."
        confidence = 0.0

    return jsonify({
        "success": True,
        "hand_detected": hand_detected,
        "sign": sign,
        "confidence": confidence,
        "buffer_length": len(seq_snapshot),
        "landmarks": landmarks_data,
    })


@app.route("/reset_sequence", methods=["POST"])
def reset_sequence():
    data = request.get_json(silent=True) or {}
    session_id = data.get("session_id", "default")
    with client_lock:
        if session_id in client_sequences:
            client_sequences[session_id].clear()
    return jsonify({"success": True})


@app.route("/upload", methods=["POST"])
def upload_video():
    if not model_loaded:
        return jsonify({"success": False, "error": "LSTM model is not loaded."}), 500

    if "video" not in request.files:
        return jsonify({"success": False, "error": "No video file provided."}), 400

    file = request.files["video"]
    if not file.filename:
        return jsonify({"success": False, "error": "No selected file."}), 400

    safe_name = f"{uuid.uuid4().hex}_{secure_filename(file.filename)}"
    filepath = UPLOAD_FOLDER / safe_name
    file.save(str(filepath))

    cap = None
    try:
        cap = cv2.VideoCapture(str(filepath))
        if not cap.isOpened():
            return jsonify({"success": False, "error": "Unable to read uploaded video file."}), 400

        total_video_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        frame_stride = 2 if (total_video_frames <= 0 or total_video_frames >= 60) else 1

        sequence = deque(maxlen=FRAMES_PER_SAMPLE)
        windows = []
        window_frames = []
        detected_signs = []
        deduped_words = []
        frame_count = 0
        had_hand_in_video = False

        with mp_hands.Hands(
            static_image_mode=False,
            max_num_hands=2,
            min_detection_confidence=0.6,
            min_tracking_confidence=0.6,
        ) as hands:
            while cap.isOpened():
                ret, frame = cap.read()
                if not ret:
                    break

                frame_count += 1
                if frame_stride > 1 and frame_count % frame_stride != 0:
                    continue

                img_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                results = hands.process(img_rgb)
                has_hand = bool(results.multi_hand_landmarks)
                if has_hand:
                    had_hand_in_video = True
                    features = extract_features(results.multi_hand_landmarks)
                    sequence.append(features)

                if len(sequence) == FRAMES_PER_SAMPLE and has_hand:
                    if not window_frames or (frame_count - window_frames[-1]) >= 4:
                        windows.append(np.array(sequence, dtype=np.float32))
                        window_frames.append(frame_count)

        # Require at least 5 hand-detected frames before running LSTM inference
        if not windows and had_hand_in_video and len(sequence) >= 5 and frame_count >= 5:
            padded = list(sequence)
            while len(padded) < FRAMES_PER_SAMPLE:
                padded.append(padded[-1])
            windows.append(np.array(padded[:FRAMES_PER_SAMPLE], dtype=np.float32))
            window_frames.append(frame_count)

        if windows:
            batch_x = np.stack(windows, axis=0)
            batch_probs = model(batch_x, training=False).numpy()
            num_classes = batch_probs.shape[1] if batch_probs.ndim == 2 else 1
            max_entropy = float(np.log(max(num_classes, 2)))
            for idx, pred_probs in enumerate(batch_probs):
                pred_index = int(np.argmax(pred_probs))
                confidence = float(pred_probs[pred_index])
                entropy = float(-np.sum(pred_probs * np.log(np.clip(pred_probs, 1e-9, 1.0))))
                norm_entropy = entropy / max_entropy if max_entropy > 0 else 0.0
                if confidence >= CONFIDENCE_THRESHOLD and norm_entropy <= 0.45:
                    sign = str(label_encoder.inverse_transform([pred_index])[0])
                    detected_signs.append({
                        "sign": sign,
                        "confidence": confidence,
                        "frame": window_frames[idx],
                    })
                    if not deduped_words or deduped_words[-1] != sign:
                        deduped_words.append(sign)

        translation = " ".join(deduped_words)
        unrecognized = len(deduped_words) == 0
        return jsonify({
            "success": True,
            "translation": translation,
            "detected_signs": detected_signs,
            "total_frames": frame_count,
            "unrecognized": unrecognized,
            "message": "Unrecognized / Outside 35-sign model" if unrecognized else "",
        })
    except Exception as exc:
        return jsonify({"success": False, "error": str(exc)}), 500
    finally:
        if cap is not None:
            cap.release()
        if filepath.exists():
            try:
                filepath.unlink()
            except OSError:
                pass


@app.route("/speak", methods=["POST"])
def speak_text():
    if pyttsx3 is None:
        return jsonify({"success": False, "error": "pyttsx3 not installed"})
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()
    if not text:
        return jsonify({"success": False, "error": "No text provided"})

    def _run():
        with tts_lock:
            try:
                engine = pyttsx3.init()
                engine.setProperty("rate", 150)
                engine.setProperty("volume", 0.9)
                engine.say(text)
                engine.runAndWait()
                engine.stop()
                del engine
            except Exception as exc:
                print(f"[ML Service] TTS error: {exc}", flush=True)

    threading.Thread(target=_run, daemon=True).start()
    return jsonify({"success": True})


if __name__ == "__main__":
    load_model()
    print(f"[ML Service] Listening on http://127.0.0.1:{PORT}", flush=True)
    app.run(host="127.0.0.1", port=PORT, debug=False, threaded=True)
