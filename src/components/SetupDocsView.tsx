import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  Terminal,
} from 'lucide-react';
import type { PythonSourceFile } from '../types';
import { fetchPythonSourceFiles } from '../utils/api';

const WINDOWS_STEPS = [
  {
    title: '1. Prerequisites on Windows (Free & Local)',
    description:
      'Install Python 3.10 or 3.11 (check "Add Python to PATH"), Node.js 20+ LTS, Visual Studio Code, and connect a USB or built-in webcam. No paid APIs are needed.',
    command: 'python --version && node --version',
  },
  {
    title: '2. Run the Live Webcam Web App in VS Code (Localhost)',
    description:
      'Open the project folder in VS Code, open PowerShell (Ctrl + ~), install dependencies, and start the local server on http://localhost:3000. Browsers allow live webcam access directly on localhost.',
    command: 'npm install\nnpm run dev',
  },
  {
    title: '3. Run the Python Flask + OpenCV + YOLOv8 Live Camera Server',
    description:
      'Create a Python virtual environment inside python_backend/, install Flask, OpenCV, and Ultralytics YOLOv8, and run app.py to stream live webcam detection over /video_feed with SQLite persistence.',
    command:
      'cd python_backend\npython -m venv .venv\n.\\.venv\\Scripts\\Activate.ps1\npip install --upgrade pip\npip install -r requirements.txt\npython app.py',
  },
  {
    title: '4. Train a Custom YOLOv8 Bucket Detection Model on Your Shop Camera',
    description:
      'Collect 400–600 overhead webcam frames of your exact shop buckets, label one class "bucket" in YOLO format (Roboflow or LabelImg), train locally, and place best.pt at python_backend/models/paakku_bucket_best.pt.',
    command:
      'yolo detect train data=bucket_dataset.yaml model=yolov8n.pt epochs=80 imgsz=640\nCopy-Item runs\\detect\\train\\weights\\best.pt python_backend\\models\\paakku_bucket_best.pt\npython python_backend\\app.py',
  },
];

const ACCURACY_AND_TRAINING_NOTES = [
  {
    heading: 'No Untested Accuracy Claims',
    body: 'Detection reliability depends directly on your shop camera angle, lighting, bucket shape, and how workers carry buckets. Always run a real-world test pass (for example, 50 real buckets in your shop) and compare the automatic count against a manual count before relying on unattended counting.',
  },
  {
    heading: 'Why Pretrained Models Can Miscount Buckets',
    body: 'Generic motion/blob tracking reacts to any moving object (such as hands, feet, or shadows) crossing the line, and COCO-pretrained YOLOv8 weights do not have a dedicated "arecanut bucket" class. Training a custom single-class YOLOv8 bucket model on images from your own shop camera eliminates most false detections.',
  },
  {
    heading: 'Recommended Overhead Camera Placement',
    body: 'Mount the webcam 1.5–2.2 meters directly above a fixed, plain-colored counting corridor (60°–90° downward view) with steady non-flickering lighting. Keep a 15–20 cm gap between consecutive buckets so two buckets do not merge into one bounding box.',
  },
  {
    heading: 'Webcam Permission Troubleshooting on Windows',
    body: 'If "Start Camera" reports Permission Denied or NotReadableError: (1) open via http://localhost:3000, (2) click the camera icon in Chrome/Edge address bar and set Camera to Allow, (3) enable Camera access in Windows Settings → Privacy & security → Camera, and (4) close Zoom/Teams/OBS.',
  },
];

export function SetupDocsView() {
  const [files, setFiles] = useState<PythonSourceFile[]>([]);
  const [activeFile, setActiveFile] = useState<string>('app.py');
  const [loading, setLoading] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchPythonSourceFiles()
      .then((loaded) => {
        if (!mounted) return;
        setFiles(loaded);
        if (loaded.length > 0) setActiveFile(loaded[0].filename);
      })
      .catch(() => {
        if (mounted) setFiles([]);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard restricted
    }
  };

  const downloadFile = (file: PythonSourceFile) => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const selectedFile = files.find((f) => f.filename === activeFile) ?? files[0];

  return (
    <div className="space-y-8">
      {/* Honest Accuracy & Custom Bucket Training Guidance */}
      <section className="rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="flex items-center gap-2.5 border-b border-[#1A2B20] px-6 py-4">
          <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#F0F7F2]">
              Detection Limitations, Calibration &amp; Custom Bucket Training
            </h2>
            <p className="mt-0.5 text-xs text-[#7E9887]">
              Practical engineering guidance for achieving reliable live counting in your shop
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 divide-y divide-[#1A2B20] md:grid-cols-2 md:divide-y-0">
          {ACCURACY_AND_TRAINING_NOTES.map((item, idx) => (
            <div
              key={item.heading}
              className={`p-6 ${idx >= 2 ? 'md:border-t md:border-[#1A2B20]' : ''} ${
                idx % 2 === 1 ? 'md:border-l md:border-[#1A2B20]' : ''
              }`}
            >
              <h3 className="font-display text-sm font-semibold text-[#E8F4EC]">
                {item.heading}
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#92AC9A]">
                {item.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Windows & VS Code Localhost Webcam Instructions */}
      <section className="rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="flex items-center gap-2.5 border-b border-[#1A2B20] px-6 py-4">
          <Terminal className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#F0F7F2]">
              Running the Live Webcam Project in VS Code on Windows
            </h2>
            <p className="mt-0.5 text-xs text-[#7E9887]">
              Works directly on localhost with zero paid APIs
            </p>
          </div>
        </div>

        <div className="divide-y divide-[#1A2B20]">
          {WINDOWS_STEPS.map((step) => (
            <div key={step.title} className="p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-2xl">
                  <h3 className="font-display text-sm font-semibold text-[#EDF7F0]">
                    {step.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#90AA98]">
                    {step.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(step.title, step.command)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#24392A] bg-[#121F17] px-3 py-1.5 text-xs font-medium text-[#D5E6DA] hover:bg-[#192B20]"
                >
                  {copiedKey === step.title ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="mt-3 overflow-x-auto rounded-lg border border-[#1A2B20] bg-[#070B08] p-3.5 font-mono text-xs leading-relaxed text-emerald-300">
                <code>{step.command}</code>
              </pre>
            </div>
          ))}
        </div>
      </section>

      {/* Python Flask + OpenCV + YOLOv8 + SQLite Live Camera Source Code */}
      <section className="overflow-hidden rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1A2B20] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Code2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F0F7F2]">
                Python Flask, OpenCV Live Webcam, YOLOv8 &amp; SQLite Source Files
              </h2>
              <p className="mt-0.5 text-xs text-[#7E9887]">
                Complete backend files located in python_backend/
              </p>
            </div>
          </div>

          {selectedFile && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyText(selectedFile.filename, selectedFile.content)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#24392A] bg-[#121F17] px-3 py-1.5 text-xs font-medium text-[#D5E6DA] hover:bg-[#192B20]"
              >
                {copiedKey === selectedFile.filename ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy File</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => downloadFile(selectedFile)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto border-b border-[#1A2B20] bg-[#09100B] px-4 py-2">
          {files.map((file) => (
            <button
              key={file.filename}
              type="button"
              onClick={() => setActiveFile(file.filename)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                selectedFile?.filename === file.filename
                  ? 'bg-[#192D20] text-emerald-300'
                  : 'text-[#849D8C] hover:text-[#E2EFE6]'
              }`}
            >
              {file.filename}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="p-6 text-xs text-[#7E9887]">Loading source files...</div>
        ) : selectedFile ? (
          <div>
            <div className="border-b border-[#16251B] bg-[#0A120D] px-6 py-2.5 text-xs text-[#8DA695]">
              <span className="font-mono text-[#D5E6DA]">{selectedFile.path}</span>
              <span className="mx-2 text-[#35523E]" aria-hidden="true">·</span>
              <span>{selectedFile.description}</span>
            </div>
            <pre className="max-h-[460px] overflow-auto bg-[#060907] p-6 font-mono text-xs leading-relaxed text-[#CFE3D6]">
              <code>{selectedFile.content}</code>
            </pre>
          </div>
        ) : (
          <div className="p-6 text-xs text-[#7E9887]">
            No Python source files found in python_backend/.
          </div>
        )}
      </section>
    </div>
  );
}
