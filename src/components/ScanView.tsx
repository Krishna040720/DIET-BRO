import { BrowserMultiFormatReader } from "@zxing/browser";
import {
  Barcode,
  Camera,
  Check,
  FileText,
  ImagePlus,
  KeyRound,
  MessageSquareText,
  RefreshCw,
  Save,
  Trash2,
  VideoOff,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type GeminiConfigStatus } from "../api";
import { round1, scaleMacros } from "../shared/nutritionEngine";
import type {
  FoodItem,
  FoodLogEntry,
  MacroValues,
  MealSlot,
  NutritionTargets,
  PlateReference,
  ScannedComponent,
  ScanResult,
  VerdictResponse,
} from "../shared/types";
import { canvasToBase64Jpeg, prepareImageForScan } from "../utils/image";
import { IndianUnitPicker } from "./IndianUnitPicker";
import { VerdictPanel } from "./VerdictPanel";

interface ScanViewProps {
  selectedDate: string;
  configStatus: GeminiConfigStatus | null;
  onConfigUpdated: (cfg: GeminiConfigStatus) => void;
  targets: NutritionTargets;
  consumed: MacroValues;
  onAddLogs: (entries: FoodLogEntry[]) => Promise<void>;
  onSaveCustomFood: (food: FoodItem) => Promise<void>;
  onGoToLog?: () => void;
}

type ScanTab = "photo" | "barcode" | "label" | "text";

type LastScanAttempt =
  | { mode: "photo" | "label"; imageBase64: string; mimeType: string }
  | { mode: "text"; description: string }
  | { mode: "barcode"; barcode: string };

function formatScanClientError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  if (/failed to fetch|networkerror|load failed/i.test(raw)) {
    return "Could not reach the scanner right now. Check your connection and try again, or log this food by search.";
  }
  return (
    raw ||
    "The scanner is busy right now. Try again in a minute, or log this food by search."
  );
}

const PLATE_OPTIONS: Array<{ id: PlateReference; label: string }> = [
  { id: "auto", label: "Auto scale" },
  { id: "standard_plate_26cm", label: "26cm Plate" },
  { id: "small_plate_20cm", label: "20cm Side Plate" },
  { id: "bowl_katori", label: "Bowl / Katori" },
  { id: "kitchen_scale", label: "Kitchen Scale" },
];

export function ScanView({
  selectedDate,
  configStatus,
  onConfigUpdated,
  targets,
  consumed,
  onAddLogs,
  onSaveCustomFood,
  onGoToLog,
}: ScanViewProps) {
  const [scanTab, setScanTab] = useState<ScanTab>("photo");
  const [plateRef, setPlateRef] = useState<PlateReference>("auto");
  const [userContext, setUserContext] = useState("");
  const [mealText, setMealText] = useState("");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [lastAttempt, setLastAttempt] = useState<LastScanAttempt | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [scanVerdict, setScanVerdict] = useState<VerdictResponse | null>(null);
  const [verdictLoading, setVerdictLoading] = useState(false);
  const [targetMeal, setTargetMeal] = useState<MealSlot>("lunch");
  const [logging, setLogging] = useState(false);
  const [loggedSuccess, setLoggedSuccess] = useState(false);
  const [savedFoodBanner, setSavedFoodBanner] = useState(false);

  const [inlineKey, setInlineKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [keyMsg, setKeyMsg] = useState<string | null>(null);

  const [cameraActive, setCameraActive] = useState<"photo" | "barcode" | null>(
    null
  );
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null);

  const hasGeminiKey = Boolean(configStatus?.hasApiKey);

  function stopAllCameras() {
    zxingControlsRef.current?.stop();
    zxingControlsRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(null);
  }

  useEffect(() => {
    return () => {
      stopAllCameras();
      if (previewUrlRef.current?.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  function updatePreviewUrl(nextUrl: string) {
    if (
      previewUrlRef.current &&
      previewUrlRef.current !== nextUrl &&
      previewUrlRef.current.startsWith("blob:")
    ) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  }

  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (scanTab !== "photo" && scanTab !== "label") return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            void runImageFileScan(blob, scanTab === "label" ? "label" : "photo");
          }
          break;
        }
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  async function handleSaveInlineKey(e: React.FormEvent) {
    e.preventDefault();
    if (!inlineKey.trim()) return;
    setSavingKey(true);
    setKeyMsg(null);
    setError(null);
    try {
      const updated = await api.saveConfig({ geminiApiKey: inlineKey.trim() });
      onConfigUpdated(updated);
      setInlineKey("");
      const tested = await api.testConfig();
      setKeyMsg(`Gemini connected (${tested.model}) on server.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingKey(false);
    }
  }

  async function executeImageScan(attempt: {
    mode: "photo" | "label";
    imageBase64: string;
    mimeType: string;
  }) {
    setLastAttempt(attempt);
    setError(null);
    setLoggedSuccess(false);
    setScanning(true);
    try {
      const res = await api.scanUnified({
        mode: attempt.mode,
        imageBase64: attempt.imageBase64,
        mimeType: attempt.mimeType,
        plateReference: plateRef,
        userContext: userContext.trim() || undefined,
      });
      setScanResult(res);
    } catch (err) {
      setError(formatScanClientError(err));
    } finally {
      setScanning(false);
    }
  }

  async function runImageFileScan(blob: Blob, mode: "photo" | "label") {
    stopAllCameras();
    setError(null);
    setLoggedSuccess(false);
    setScanning(true);
    try {
      const prepared = await prepareImageForScan(blob);
      updatePreviewUrl(prepared.previewUrl);
      await executeImageScan({
        mode,
        imageBase64: prepared.base64,
        mimeType: prepared.mimeType,
      });
    } catch (err) {
      setError(formatScanClientError(err));
      setScanning(false);
    }
  }

  async function executeTextScan(description: string) {
    setLastAttempt({ mode: "text", description });
    setError(null);
    setLoggedSuccess(false);
    setScanning(true);
    try {
      const res = await api.scanUnified({
        mode: "text",
        description,
      });
      setScanResult(res);
    } catch (err) {
      setError(formatScanClientError(err));
    } finally {
      setScanning(false);
    }
  }

  async function runTextMealScan(e: React.FormEvent) {
    e.preventDefault();
    if (mealText.trim().length < 2) return;
    await executeTextScan(mealText.trim());
  }

  async function handleRetryLastScan() {
    if (!lastAttempt || scanning) return;
    const attempt = lastAttempt;
    switch (attempt.mode) {
      case "photo":
      case "label":
        await executeImageScan(attempt);
        return;
      case "text":
        await executeTextScan(attempt.description);
        return;
      case "barcode":
        await lookupBarcode(attempt.barcode);
        return;
    }
  }

  async function startPhotoCamera() {
    stopAllCameras();
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive("photo");
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 40);
    } catch (err) {
      setError(
        `Camera unavailable (${(err as Error).message}). Upload or paste a photo instead.`
      );
    }
  }

  async function capturePhotoFrame() {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const captured = canvasToBase64Jpeg(canvas);
    stopAllCameras();
    updatePreviewUrl(captured.previewUrl);
    await executeImageScan({
      mode: scanTab === "label" ? "label" : "photo",
      imageBase64: captured.base64,
      mimeType: captured.mimeType,
    });
  }

  async function startBarcodeCamera() {
    stopAllCameras();
    setError(null);
    setCameraActive("barcode");
    try {
      const reader = new BrowserMultiFormatReader();
      setTimeout(async () => {
        if (!videoRef.current) return;
        try {
          const controls = await reader.decodeFromConstraints(
            { video: { facingMode: { ideal: "environment" } } },
            videoRef.current,
            (result) => {
              if (result) {
                const code = result.getText();
                stopAllCameras();
                setBarcodeInput(code);
                void lookupBarcode(code);
              }
            }
          );
          zxingControlsRef.current = controls;
        } catch (err) {
          stopAllCameras();
          setError(
            `Camera barcode scan unavailable (${(err as Error).message}). Upload a barcode image or type digits.`
          );
        }
      }, 50);
    } catch (err) {
      stopAllCameras();
      setError((err as Error).message);
    }
  }

  async function handleBarcodePhotoUpload(file: File) {
    setError(null);
    setScanning(true);
    const url = URL.createObjectURL(file);
    try {
      const reader = new BrowserMultiFormatReader();
      const result = await reader.decodeFromImageUrl(url);
      const code = result.getText();
      setBarcodeInput(code);
      await lookupBarcode(code);
    } catch {
      setError("No barcode found in image. Try cropping closer or typing digits.");
      setScanning(false);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function lookupBarcode(code: string) {
    setLastAttempt({ mode: "barcode", barcode: code });
    setError(null);
    setLoggedSuccess(false);
    setScanning(true);
    try {
      const res = await api.scanUnified({ mode: "barcode", barcode: code });
      setScanResult(res);
    } catch (err) {
      setError(formatScanClientError(err));
    } finally {
      setScanning(false);
    }
  }

  function updateComponent(
    id: string,
    updater: (comp: ScannedComponent) => ScannedComponent
  ) {
    setScanResult((prev) =>
      prev
        ? {
            ...prev,
            components: prev.components.map((c) => (c.id === id ? updater(c) : c)),
          }
        : null
    );
  }

  function removeComponent(id: string) {
    setScanResult((prev) =>
      prev
        ? {
            ...prev,
            components: prev.components.filter((c) => c.id !== id),
          }
        : null
    );
  }

  function addCookingFat(type: "ghee" | "oil") {
    const isGhee = type === "ghee";
    const fatItem: ScannedComponent = {
      id: crypto.randomUUID(),
      name: isGhee ? "Desi Ghee / Butter" : "Cooking Oil",
      cookingState: "cooked",
      estimatedGrams: 5,
      portionCue: "1 tsp (5g)",
      confidence: "high",
      isEstimated: true,
      estimateLabel: "estimated",
      dataSource: "IFCT 2017",
      per100g: isGhee
        ? { calories: 895, proteinG: 0, carbsG: 0, fatG: 99.5, fiberG: 0 }
        : { calories: 884, proteinG: 0, carbsG: 0, fatG: 100, fiberG: 0 },
      useDbMatch: false,
      reasoning: "Added cooking fat adjustment.",
    };
    setScanResult((prev) =>
      prev ? { ...prev, components: [...prev.components, fatItem] } : null
    );
  }

  const componentBreakdown = useMemo(() => {
    if (!scanResult) return { rows: [], totals: null as MacroValues | null };
    const rows = scanResult.components.map((comp) => {
      const activePer100 =
        comp.useDbMatch && comp.dbMatch ? comp.dbMatch.per100g : comp.per100g;
      const activeMicros =
        comp.useDbMatch && comp.dbMatch
          ? comp.dbMatch.microsPer100g
          : comp.microsPer100g;
      const macros = scaleMacros(activePer100, comp.estimatedGrams);
      return { comp, activePer100, activeMicros, macros };
    });
    const totals = rows.reduce(
      (acc, r) => ({
        calories: acc.calories + r.macros.calories,
        proteinG: round1(acc.proteinG + r.macros.proteinG),
        carbsG: round1(acc.carbsG + r.macros.carbsG),
        fatG: round1(acc.fatG + r.macros.fatG),
        fiberG: round1(acc.fiberG + r.macros.fiberG),
      }),
      { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 }
    );
    return { rows, totals };
  }, [scanResult]);

  // Keep "What you get" verdict updated whenever scan components or gram sliders move
  useEffect(() => {
    if (!scanResult || componentBreakdown.rows.length === 0) {
      setScanVerdict(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setVerdictLoading(true);
      api
        .getVerdict({
          scope: "scan",
          title: scanResult.dishTitle,
          items: componentBreakdown.rows.map(
            ({ comp, activeMicros, macros }) => ({
              name:
                comp.useDbMatch && comp.dbMatch
                  ? comp.dbMatch.name
                  : comp.name,
              grams: comp.estimatedGrams,
              ...macros,
              microsPer100g: activeMicros,
              isEstimated: Boolean(comp.isEstimated ?? scanResult.isEstimated),
            })
          ),
        })
        .then((res) => {
          if (active) setScanVerdict(res);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setVerdictLoading(false);
        });
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [scanResult, componentBreakdown]);

  async function handleLogAll() {
    if (!scanResult || componentBreakdown.rows.length === 0) return;
    setLogging(true);
    try {
      const entries: FoodLogEntry[] = componentBreakdown.rows.map(
        ({ comp, activePer100, activeMicros, macros }) => {
          const isRough =
            scanResult.isEstimated && !(comp.useDbMatch && comp.dbMatch);
          return {
            id: crypto.randomUUID(),
            date: selectedDate,
            meal: targetMeal,
            name:
              comp.useDbMatch && comp.dbMatch ? comp.dbMatch.name : comp.name,
            foodId: comp.useDbMatch ? comp.dbMatch?.foodId : undefined,
            grams: Math.max(1, Math.round(comp.estimatedGrams)),
            ...macros,
            per100g: activePer100,
            microsPer100g: activeMicros,
            dataSource:
              comp.useDbMatch && comp.dbMatch
                ? comp.dbMatch.dataSource
                : comp.dataSource ??
                  (scanResult.isEstimated ? "AI Estimate" : "Custom"),
            isEstimated: Boolean(scanResult.isEstimated),
            estimateLabel: isRough
              ? "rough"
              : scanResult.isEstimated
                ? "estimated"
                : "verified",
            source:
              scanResult.mode === "barcode"
                ? "barcode"
                : scanResult.mode === "label"
                  ? "label_ocr"
                  : scanResult.mode === "text"
                    ? "ai_text"
                    : comp.useDbMatch
                      ? "ai_db_matched"
                      : "ai_scan",
            confidence: comp.confidence,
            notes: scanResult.dishTitle,
            createdAt: new Date().toISOString(),
          };
        }
      );
      await onAddLogs(entries);
      setLoggedSuccess(true);
    } finally {
      setLogging(false);
    }
  }

  async function handleSaveToLibrary() {
    const first = componentBreakdown.rows[0];
    if (!first) return;
    const food: FoodItem = {
      id: `scanned-${crypto.randomUUID().slice(0, 8)}`,
      name: first.comp.name,
      aliases: [first.comp.name.toLowerCase()],
      category: "packaged",
      cuisine: "global",
      dietTags: ["omnivore", "eggetarian", "vegetarian", "vegan"],
      state: "packaged",
      per100g: first.activePer100,
      microsPer100g: first.activeMicros,
      servings: [
        {
          label: first.comp.portionCue || `${first.comp.estimatedGrams}g`,
          grams: first.comp.estimatedGrams,
        },
        { label: "100g", grams: 100 },
      ],
      source: "Custom",
      dataSource: "Custom",
      barcode: scanResult?.barcode,
    };
    await onSaveCustomFood(food);
    setSavedFoodBanner(true);
    setTimeout(() => setSavedFoodBanner(false), 2500);
  }

  return (
    <div className="stack-col">
      <div className="split-layout">
        {/* Left: Camera / Barcode / Label / Text */}
        <section className="ledger-card" aria-label="Scan food">
          <div className="card-head">
            <div>
              <h2>Scan Your Food</h2>
              <p className="sub">
                Camera, barcode, label, or meal text — photo guesses are always
                marked estimated
              </p>
            </div>
          </div>

          <div className="segmented" role="tablist" aria-label="Scan method">
            <button
              type="button"
              role="tab"
              aria-selected={scanTab === "photo"}
              className={`seg-tab ${scanTab === "photo" ? "active" : ""}`}
              onClick={() => {
                stopAllCameras();
                setScanTab("photo");
                setError(null);
              }}
            >
              <Camera size={14} />
              Photo
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scanTab === "barcode"}
              className={`seg-tab ${scanTab === "barcode" ? "active" : ""}`}
              onClick={() => {
                stopAllCameras();
                setScanTab("barcode");
                setError(null);
              }}
            >
              <Barcode size={14} />
              Barcode
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scanTab === "label"}
              className={`seg-tab ${scanTab === "label" ? "active" : ""}`}
              onClick={() => {
                stopAllCameras();
                setScanTab("label");
                setError(null);
              }}
            >
              <FileText size={14} />
              Label
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scanTab === "text"}
              className={`seg-tab ${scanTab === "text" ? "active" : ""}`}
              onClick={() => {
                stopAllCameras();
                setScanTab("text");
                setError(null);
              }}
            >
              <MessageSquareText size={14} />
              Describe
            </button>
          </div>

          {scanTab !== "barcode" && !hasGeminiKey && (
            <form
              onSubmit={handleSaveInlineKey}
              className="ledger-card sand"
              style={{ marginBottom: "0.85rem", padding: "0.85rem" }}
            >
              <div className="inline-row" style={{ marginBottom: "0.45rem" }}>
                <KeyRound size={14} />
                <strong style={{ fontSize: "0.84rem" }}>
                  Connect Gemini API Key on Server
                </strong>
              </div>
              <div className="inline-row">
                <input
                  type="password"
                  placeholder="Paste Gemini API key (AIza...)"
                  value={inlineKey}
                  onChange={(e) => setInlineKey(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button
                  type="submit"
                  className="btn-primary small"
                  disabled={savingKey || !inlineKey.trim()}
                >
                  {savingKey ? "Checking..." : "Save Key"}
                </button>
              </div>
            </form>
          )}

          {keyMsg && (
            <p className="notice-sage" style={{ marginBottom: "0.75rem" }}>
              {keyMsg}
            </p>
          )}

          {scanTab === "photo" && (
            <div className="stack-col" style={{ marginBottom: "0.8rem" }}>
              <div className="field">
                <span>Plate / Bowl Reference</span>
                <div className="chip-row">
                  {PLATE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`chip ${plateRef === opt.id ? "active" : ""}`}
                      onClick={() => setPlateRef(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="field">
                <span>Measurement Hint (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. 2 rotis, 150g cooked chicken, 1 tsp oil"
                  value={userContext}
                  onChange={(e) => setUserContext(e.target.value)}
                />
              </label>
            </div>
          )}

          {(scanTab === "photo" || scanTab === "label") && (
            <>
              <div className="inline-row" style={{ marginBottom: "0.75rem" }}>
                {cameraActive === "photo" ? (
                  <>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={capturePhotoFrame}
                    >
                      <Camera size={15} />
                      Capture & Scan
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={stopAllCameras}
                    >
                      <VideoOff size={15} />
                      Stop Camera
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={startPhotoCamera}
                    >
                      <Camera size={15} />
                      Open Camera
                    </button>
                    <label className="btn-outline file-label">
                      <ImagePlus size={15} />
                      Upload Photo
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) {
                            void runImageFileScan(
                              file,
                              scanTab === "label" ? "label" : "photo"
                            );
                          }
                        }}
                      />
                    </label>
                  </>
                )}
              </div>

              {cameraActive === "photo" ? (
                <div className="camera-viewport">
                  <video ref={videoRef} playsInline muted autoPlay />
                </div>
              ) : (
                <div
                  className="upload-box"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files?.[0];
                    if (file) {
                      void runImageFileScan(
                        file,
                        scanTab === "label" ? "label" : "photo"
                      );
                    }
                  }}
                >
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt="Scanned food preview"
                      className="scan-preview"
                    />
                  ) : (
                    <p className="sub">
                      Drop a meal or nutrition label photo here, or press{" "}
                      <kbd>Ctrl+V</kbd> to paste.
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          {scanTab === "barcode" && (
            <div className="stack-col">
              <div className="inline-row">
                {cameraActive === "barcode" ? (
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={stopAllCameras}
                  >
                    <VideoOff size={15} />
                    Stop Camera
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={startBarcodeCamera}
                  >
                    <Barcode size={15} />
                    Scan Barcode
                  </button>
                )}

                <label className="btn-outline file-label">
                  <ImagePlus size={15} />
                  Upload Barcode Photo
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleBarcodePhotoUpload(f);
                    }}
                  />
                </label>
              </div>

              {cameraActive === "barcode" && (
                <div className="camera-viewport">
                  <video ref={videoRef} playsInline muted autoPlay />
                  <div className="barcode-reticle" aria-hidden="true" />
                </div>
              )}

              <form
                className="inline-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (barcodeInput.trim()) void lookupBarcode(barcodeInput.trim());
                }}
              >
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter EAN / UPC barcode digits"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button
                  type="submit"
                  className="btn-outline"
                  disabled={scanning || !barcodeInput.trim()}
                >
                  Lookup
                </button>
              </form>
            </div>
          )}

          {scanTab === "text" && (
            <form onSubmit={runTextMealScan} className="stack-col">
              <label className="field">
                <span>Describe what you ate</span>
                <textarea
                  rows={4}
                  placeholder="e.g. 2 whole wheat rotis, 1 katori moong dal, 100g paneer bhurji"
                  value={mealText}
                  onChange={(e) => setMealText(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="btn-primary full"
                disabled={scanning || mealText.trim().length < 2}
              >
                {scanning ? "Estimating..." : "Estimate Meal"}
              </button>
            </form>
          )}

          {scanning && (
            <p className="notice-calm" style={{ marginTop: "0.75rem" }}>
              Analyzing portions and matching verified USDA / IFCT 2017 tables
              (retrying automatically if the scanner is busy)...
            </p>
          )}

          {error && (
            <div
              className="notice-calm"
              role="alert"
              style={{ marginTop: "0.75rem" }}
            >
              <p style={{ margin: 0 }}>{error}</p>
              <div className="inline-row" style={{ marginTop: "0.55rem" }}>
                {lastAttempt && lastAttempt.mode === scanTab && (
                  <button
                    type="button"
                    className="btn-primary small"
                    onClick={handleRetryLastScan}
                    disabled={scanning}
                  >
                    <RefreshCw size={14} />
                    {scanning ? "Trying again..." : "Try again"}
                  </button>
                )}
                {onGoToLog && (
                  <button
                    type="button"
                    className="btn-outline small"
                    onClick={onGoToLog}
                  >
                    Log by search
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Right: Scan Breakdown with Gram Sliders & Estimated/Rough Badges */}
        <section className="ledger-card" aria-label="Scan results and portion slider">
          <div className="card-head">
            <div>
              <h2>Portion & Macro Breakdown</h2>
              <p className="sub">
                Adjust each item&apos;s gram slider to match your plate
              </p>
            </div>
          </div>

          {!scanResult || !componentBreakdown.totals ? (
            <div className="ledger-card sand" style={{ textAlign: "center" }}>
              <p className="sub">
                Scan a food photo, barcode, label, or meal description on the left
                to calculate calories, protein, carbs, and micronutrient coverage.
              </p>
            </div>
          ) : (
            <div className="stack-col">
              <div className="diary-top">
                <div>
                  <h3 style={{ margin: 0 }}>{scanResult.dishTitle}</h3>
                  <p className="sub small">{scanResult.accuracyTip}</p>
                </div>
                {scanResult.isEstimated ? (
                  <span className="badge-estimated">Estimated from scan</span>
                ) : (
                  <span className="badge-verified">Verified pack data</span>
                )}
              </div>

              <div className="stat-pair tabular">
                <div className="stat-tile">
                  <span>Calories</span>
                  <strong>{componentBreakdown.totals.calories} kcal</strong>
                </div>
                <div className="stat-tile">
                  <span>Protein</span>
                  <strong>{componentBreakdown.totals.proteinG}g</strong>
                </div>
                <div className="stat-tile">
                  <span>Carbs</span>
                  <strong>{componentBreakdown.totals.carbsG}g</strong>
                </div>
                <div className="stat-tile">
                  <span>Fats</span>
                  <strong>{componentBreakdown.totals.fatG}g</strong>
                </div>
              </div>

              <p className="sub small tabular">
                After logging:{" "}
                <strong>
                  {consumed.calories + componentBreakdown.totals.calories}
                </strong>{" "}
                / {targets.calories} kcal ·{" "}
                <strong>
                  {round1(
                    consumed.proteinG + componentBreakdown.totals.proteinG
                  )}
                  g
                </strong>{" "}
                / {targets.proteinG}g Protein
              </p>

              <ul className="comp-list">
                {componentBreakdown.rows.map(({ comp, macros }) => {
                  const isRough =
                    scanResult.isEstimated && !(comp.useDbMatch && comp.dbMatch);

                  return (
                    <li key={comp.id} className="comp-row">
                      <div className="comp-top">
                        <div style={{ flex: 1 }}>
                          <input
                            type="text"
                            value={comp.name}
                            onChange={(e) =>
                              updateComponent(comp.id, (c) => ({
                                ...c,
                                name: e.target.value,
                              }))
                            }
                            style={{ width: "100%", fontWeight: 600 }}
                          />
                          <div className="inline-row" style={{ marginTop: 4 }}>
                            {isRough ? (
                              <span className="badge-rough">
                                Estimated · Rough
                              </span>
                            ) : scanResult.isEstimated ? (
                              <span className="badge-estimated">
                                Estimated portion
                              </span>
                            ) : (
                              <span className="badge-verified">Verified</span>
                            )}
                            <span className="sub small">
                              {comp.cookingState}
                              {comp.minGrams && comp.maxGrams
                                ? ` · ${comp.minGrams}–${comp.maxGrams}g`
                                : ""}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="icon-btn soft"
                          onClick={() => removeComponent(comp.id)}
                          aria-label={`Remove ${comp.name}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      {comp.dbMatch && (
                        <label className="inline-row sub small" style={{ cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={comp.useDbMatch}
                            onChange={(e) =>
                              updateComponent(comp.id, (c) => ({
                                ...c,
                                useDbMatch: e.target.checked,
                              }))
                            }
                          />
                          <span>
                            Match {comp.dbMatch.dataSource || comp.dbMatch.source}:{" "}
                            {comp.dbMatch.name}
                          </span>
                        </label>
                      )}

                      {comp.dbMatch && comp.dbMatch.servings.length > 0 && (
                        <div className="chip-row">
                          {comp.dbMatch.servings.map((s) => (
                            <button
                              key={s.label}
                              type="button"
                              className={`chip ${
                                comp.estimatedGrams === s.grams ? "active" : ""
                              }`}
                              onClick={() =>
                                updateComponent(comp.id, (c) => ({
                                  ...c,
                                  estimatedGrams: s.grams,
                                }))
                              }
                            >
                              {s.label}
                            </button>
                          ))}
                        </div>
                      )}

                      <div style={{ margin: "0.2rem 0" }}>
                        <IndianUnitPicker
                          compact
                          onSelectGrams={(g) =>
                            updateComponent(comp.id, (c) => ({
                              ...c,
                              estimatedGrams: g,
                            }))
                          }
                        />
                      </div>

                      <div className="inline-row">
                        <input
                          type="range"
                          min={5}
                          max={450}
                          step={5}
                          value={Math.min(450, comp.estimatedGrams)}
                          onChange={(e) =>
                            updateComponent(comp.id, (c) => ({
                              ...c,
                              estimatedGrams: Number(e.target.value),
                            }))
                          }
                          style={{ flex: 1 }}
                          aria-label={`Grams slider for ${comp.name}`}
                        />
                        <input
                          type="number"
                          min={1}
                          max={2500}
                          value={comp.estimatedGrams}
                          onChange={(e) =>
                            updateComponent(comp.id, (c) => ({
                              ...c,
                              estimatedGrams: Math.max(
                                1,
                                Number(e.target.value) || 1
                              ),
                            }))
                          }
                          style={{ width: 72 }}
                        />
                        <span>g</span>
                      </div>

                      <div className="inline-row tabular">
                        <strong>{macros.calories} kcal</strong>
                        <span className="sub small">{macros.proteinG}g P</span>
                        <span className="sub small">{macros.carbsG}g C</span>
                        <span className="sub small">{macros.fatG}g F</span>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {(scanResult.mode === "photo" || scanResult.mode === "text") && (
                <div className="inline-row">
                  <span className="sub small">Add cooking fat?</span>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => addCookingFat("ghee")}
                  >
                    + 1 tsp Ghee (5g)
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => addCookingFat("oil")}
                  >
                    + 1 tsp Oil (5g)
                  </button>
                </div>
              )}

              <div className="inline-row" style={{ justifyContent: "space-between" }}>
                <select
                  value={targetMeal}
                  onChange={(e) => setTargetMeal(e.target.value as MealSlot)}
                >
                  <option value="breakfast">Breakfast</option>
                  <option value="lunch">Lunch</option>
                  <option value="snack">Snack</option>
                  <option value="dinner">Dinner</option>
                </select>

                <div className="inline-row">
                  {(scanResult.mode === "label" ||
                    scanResult.mode === "barcode") && (
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={handleSaveToLibrary}
                    >
                      <Save size={14} />
                      {savedFoodBanner ? "Saved" : "Save Food"}
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn-primary"
                    disabled={logging || componentBreakdown.rows.length === 0}
                    onClick={handleLogAll}
                  >
                    {loggedSuccess ? (
                      <>
                        <Check size={15} /> Added to {targetMeal}
                      </>
                    ) : logging ? (
                      "Adding..."
                    ) : (
                      `Log ${componentBreakdown.totals.calories} kcal`
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {(scanVerdict || verdictLoading) && (
        <VerdictPanel verdict={scanVerdict} loading={verdictLoading} />
      )}
    </div>
  );
}
