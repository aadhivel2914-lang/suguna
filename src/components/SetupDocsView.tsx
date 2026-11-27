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
    title: '1. Install Free Local Prerequisites on Windows',
    description:
      'Install Python 3.10 or 3.11 (check "Add Python to PATH"), Node.js 20+ LTS, and Visual Studio Code with the official Python extension. No cloud accounts or paid API keys are required.',
    command: 'python --version && node --version',
  },
  {
    title: '2. Run the Full-Stack Web App + SQLite Locally in VS Code',
    description:
      'Open the PaakkuCount AI workspace folder in VS Code, press Ctrl + ~ to open the PowerShell terminal, install packages, and start the local server on port 3000.',
    command: 'npm install\nnpm run dev',
  },
  {
    title: '3. Run the Python Flask + OpenCV + YOLOv8 Engine',
    description:
      'Set up an isolated Python virtual environment inside python_backend/, install Flask, OpenCV, and Ultralytics YOLOv8, and run the Flask backend locally.',
    command:
      'cd python_backend\npython -m venv .venv\n.\\.venv\\Scripts\\Activate.ps1\npip install -r requirements.txt\npython app.py',
  },
  {
    title: '4. Train Custom YOLOv8 Weights on Your Exact Shop Buckets',
    description:
      'Label 300–500 overhead frames of your shop buckets (single class: "bucket") in YOLO format, train locally, and point PAAKKU_YOLO_WEIGHTS to best.pt.',
    command:
      'yolo detect train data=bucket_dataset.yaml model=yolov8n.pt epochs=80 imgsz=640\n$env:PAAKKU_YOLO_WEIGHTS="models/paakku_bucket_best.pt"\npython app.py',
  },
];

const MODEL_LIMITATIONS = [
  {
    heading: 'Occluded & Stacked Buckets',
    body: 'If two buckets are carried tightly touching or stacked vertically so the lower bucket is hidden from the camera, both motion-blob tracking and YOLO can merge them into a single bounding box. Keep a clear 15–20 cm gap across the counting corridor.',
  },
  {
    heading: 'Sudden Lighting & Shadow Shifts',
    body: 'Direct sunlight glares, flickering fluorescent tubes, or workers casting dark shadows across the tripwire line can trigger false foreground blobs. Mount the camera overhead (60°–90°) with steady diffused shop lighting.',
  },
  {
    heading: 'Pretrained COCO vs Custom Bucket Weights',
    body: 'Standard COCO-pretrained YOLOv8 weights do not include an "arecanut bucket" class—they approximate buckets as bowls or potted plants. For 98%+ unattended shop accuracy, fine-tune YOLOv8 on 300+ photos of your actual shop buckets.',
  },
  {
    heading: 'Browser AVI Codec Support & Manual Verification',
    body: 'Web browsers natively decode MP4 (H.264) and WebM, whereas older DivX/XviD AVI files require OpenCV (handled natively by the included Python Flask backend). Always verify large wholesale orders using the Manual Count Correction control before confirming.',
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
      // Clipboard blocked in restricted context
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
      {/* AI Model Limitations */}
      <section className="rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="flex items-center gap-2.5 border-b border-[#1A2B20] px-6 py-4">
          <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#F0F7F2]">
              AI Model Limitations &amp; Shop Deployment Guidelines
            </h2>
            <p className="mt-0.5 text-xs text-[#7E9887]">
              Practical computer vision constraints to account for during wholesale counting
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 divide-y divide-[#1A2B20] md:grid-cols-2 md:divide-y-0">
          {MODEL_LIMITATIONS.map((item, idx) => (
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

      {/* Windows & VS Code Installation Instructions */}
      <section className="rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="flex items-center gap-2.5 border-b border-[#1A2B20] px-6 py-4">
          <Terminal className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#F0F7F2]">
              Windows &amp; VS Code Local Installation Guide
            </h2>
            <p className="mt-0.5 text-xs text-[#7E9887]">
              Runs 100% locally offline without paid APIs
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

      {/* Python Flask + OpenCV + YOLOv8 + SQLite Source Code Browser */}
      <section className="overflow-hidden rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1A2B20] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Code2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F0F7F2]">
                Python Flask, OpenCV, YOLOv8 &amp; SQLite Source Files
              </h2>
              <p className="mt-0.5 text-xs text-[#7E9887]">
                Included directly in the project under python_backend/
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

        {/* File Tabs */}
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
