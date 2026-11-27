# PaakkuCount AI — Local Windows & VS Code Installation Guide

## Prerequisites (100% Free & Offline — No Paid APIs)
1. **Python 3.10 or 3.11** (download from python.org and check "Add Python to PATH")
2. **Node.js 20+ LTS** (download from nodejs.org)
3. **Visual Studio Code** with the official **Python** extension installed

---

## Option A: Run the Complete Web App (Node.js + SQLite + Local Browser CV)
Open the project folder in **VS Code**, press `Ctrl + ~` to open the integrated terminal, and run:

```powershell
npm install
npm run dev
```

Open `http://localhost:3000` in Chrome or Edge. All counts are saved permanently in `data/paakkucount.db`.

---

## Option B: Run the Python Flask + OpenCV + YOLOv8 Backend on Windows
Open a PowerShell terminal inside VS Code:

```powershell
cd python_backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install -r requirements.txt
python app.py
```

The Flask API starts on `http://127.0.0.1:5000` with SQLite stored at `python_backend/paakkucount.db`.

---

## Custom-Training YOLOv8 on Your Shop's Exact Buckets
Generic COCO models do not have a dedicated "arecanut bucket" class. For >98% shop accuracy:
1. Capture 300–500 overhead photos of your shop's buckets (full, half-full, stacked, morning & evening lighting).
2. Label a single class `bucket` in Roboflow or LabelImg (YOLO format).
3. Train locally using Ultralytics:

```powershell
yolo detect train data=bucket_dataset.yaml model=yolov8n.pt epochs=80 imgsz=640
```

4. Copy `runs/detect/train/weights/best.pt` to `python_backend/models/paakku_bucket_best.pt` and set:

```powershell
$env:PAAKKU_YOLO_WEIGHTS="models/paakku_bucket_best.pt"
python app.py
```
