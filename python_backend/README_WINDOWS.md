# PaakkuCount AI — Live Camera Setup Guide (Windows & VS Code)

## 1. Prerequisites (100% Local — No Paid APIs)
1. **Python 3.10 or 3.11** (during installation, check **"Add Python to PATH"**)
2. **Node.js 20+ LTS** (for running the web UI + local SQLite server on `localhost:3000`)
3. **Visual Studio Code** with the **Python** extension installed
4. **A connected USB webcam or built-in laptop camera**

---

## 2. Run the Live Webcam Web App in VS Code (Localhost)
Open this project folder in **VS Code**, press `Ctrl + ~` to open PowerShell, and run:

```powershell
npm install
npm run dev
```

Open `http://localhost:3000` in Chrome or Microsoft Edge.
- Browsers treat `http://localhost` as a secure context, so live webcam access (`getUserMedia`) works directly without SSL certificates.
- Click **Start Camera** and click **Allow** when the browser prompts for camera permission.
- All saved sessions and overall cumulative totals are stored permanently in `data/paakkucount.db`.

---

## 3. Run the Python Flask + OpenCV + YOLOv8 Live Camera Server
In VS Code PowerShell:

```powershell
cd python_backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install -r requirements.txt
python app.py
```

- Flask runs on `http://127.0.0.1:5000`.
- Live camera endpoints:
  - `POST /api/camera/start` — opens webcam `0` (`cv2.VideoCapture(0, cv2.CAP_DSHOW)`)
  - `GET /video_feed` — real-time MJPEG stream with bounding boxes, counting line, and overlays
  - `GET /api/live-stats` — real-time session & overall totals
  - `POST /api/count/refresh` — resets current session counter to 0
  - `POST /api/sessions` — saves session permanently to `python_backend/paakkucount.db`
  - `POST /api/totals/reset` — resets overall totals after confirmation (keeps history)

---

## 4. Fixing Webcam Permission & Access Errors on Windows
- **Browser blocked camera**: Click the lock/camera icon in the Chrome/Edge address bar next to `localhost:3000`, set Camera to **Allow**, and reload.
- **Windows Privacy Settings**: Open **Windows Settings → Privacy & security → Camera** and ensure **Camera access** and **Let desktop apps access your camera** are turned ON.
- **Camera busy (`NotReadableError`)**: Close Zoom, Teams, OBS, or another browser tab that is currently holding the webcam.

---

## 5. Honest Accuracy Note & Training a Custom YOLOv8 Bucket Model
Real-world detection accuracy has NOT been pre-verified on your specific shop environment. Generic motion/contour tracking and COCO-pretrained YOLO models do not include a dedicated "arecanut bucket" class and can miscount when workers walk past, shadows shift, or buckets overlap.

To train a custom YOLOv8 model specifically for your shop's buckets:
1. Mount your camera at the exact height and angle you will use in production (overhead 60°–90° works best).
2. Capture 400–600 frames containing your buckets (full, empty, different lighting times, hands carrying buckets).
3. Annotate every bucket with a single class name `bucket` in YOLO format using **Roboflow** or **LabelImg**.
4. Create `bucket_dataset.yaml`:
```yaml
path: ./dataset
train: images/train
val: images/val
names:
  0: bucket
```
5. Train locally on Windows:
```powershell
yolo detect train data=bucket_dataset.yaml model=yolov8n.pt epochs=80 imgsz=640
```
6. Copy `runs/detect/train/weights/best.pt` to `python_backend/models/paakku_bucket_best.pt` and restart `python app.py`. Test it on at least 50 real bucket passes in your shop and compare against a manual count before relying on unattended counting.
