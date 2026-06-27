import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import {
  Camera, ChevronLeft, Check, X, RotateCw, Sparkles, Loader2, Send, ArrowRight,
} from "lucide-react";
import { toast } from "sonner";

const STAGES = [
  { key: "forging_check", label: "Forging / Casting" },
  { key: "machining_check", label: "Machining" },
  { key: "polishing_check", label: "Polishing" },
  { key: "finishing_check", label: "Finishing" },
  { key: "assembly", label: "Assembly" },
  { key: "packing", label: "Packing" },
  { key: "final_checking", label: "Final Checking" },
];

// Steps: setup -> capture -> identify -> quantity -> done
export default function Scanner() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [step, setStep] = useState("setup");
  const [pos, setPos] = useState([]);
  const [poId, setPoId] = useState(params.get("po") || "");
  const [stage, setStage] = useState("forging_check");
  const [skuId, setSkuId] = useState("");
  const [skus, setSkus] = useState([]);

  const [imageBlob, setImageBlob] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [recognizing, setRecognizing] = useState(false);
  const [recognition, setRecognition] = useState(null);
  const [selectedComponent, setSelectedComponent] = useState(null);

  const [qty, setQty] = useState({ checked: "", accepted: "", rejected: "0", rework: "0", moved: "" });
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    (async () => {
      const [p, s] = await Promise.all([api.get("/pos"), api.get("/skus")]);
      setPos(p.data.filter((x) => x.status !== "completed"));
      setSkus(s.data);
    })();
  }, []);

  const currentPO = useMemo(() => pos.find((p) => p.id === poId), [pos, poId]);
  const skuCodesInPO = useMemo(() => new Set((currentPO?.items || []).map((i) => i.sku_code)), [currentPO]);
  const availableSkus = useMemo(() => skus.filter((s) => skuCodesInPO.has(s.code)), [skus, skuCodesInPO]);
  const currentSku = useMemo(() => skus.find((s) => s.id === skuId), [skus, skuId]);

  const startCapture = () => fileRef.current?.click();

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageBlob(file);
    setImageUrl(URL.createObjectURL(file));
    setStep("identify");
    setRecognizing(true);
    setRecognition(null);
    setSelectedComponent(null);
    try {
      const form = new FormData();
      form.append("file", file);
      if (poId) form.append("po_id", poId);
      const { data } = await api.post("/recognize", form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setRecognition(data);
      if (data.matches?.length > 0) {
        setSelectedComponent(data.matches[0]);
      }
    } catch (err) {
      toast.error(err.response?.data?.detail || "Recognition failed");
    } finally {
      setRecognizing(false);
    }
  };

  const retake = () => {
    setImageBlob(null);
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl(null);
    setRecognition(null);
    setSelectedComponent(null);
    setStep("capture");
  };

  const proceedToQty = () => {
    if (!selectedComponent) {
      toast.error("Select a component first");
      return;
    }
    setStep("quantity");
  };

  const submit = async () => {
    const checked = parseFloat(qty.checked) || 0;
    const accepted = parseFloat(qty.accepted) || 0;
    const rejected = parseFloat(qty.rejected) || 0;
    const rework = parseFloat(qty.rework) || 0;
    const moved = parseFloat(qty.moved) || accepted;

    if (checked <= 0) { toast.error("Enter quantity checked"); return; }
    if (accepted + rejected + rework > checked) {
      toast.error("Accepted + Rejected + Rework cannot exceed Checked");
      return;
    }
    if (!skuId) { toast.error("Select SKU"); return; }
    if (!selectedComponent) { toast.error("Select component"); return; }

    setSubmitting(true);
    try {
      await api.post("/production-entries", {
        po_id: poId,
        sku_id: skuId,
        component_id: selectedComponent.component_id,
        stage,
        qty_checked: checked,
        qty_accepted: accepted,
        qty_rejected: rejected,
        qty_rework: rework,
        qty_moved_forward: moved,
        photo_path: recognition?.photo_path,
        ai_suggestion: selectedComponent.component_code,
        ai_confidence: selectedComponent.confidence,
        remarks: "",
      });
      setStep("done");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Submit failed");
    } finally {
      setSubmitting(false);
    }
  };

  const resetForNext = () => {
    setImageBlob(null);
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl(null);
    setRecognition(null);
    setSelectedComponent(null);
    setQty({ checked: "", accepted: "", rejected: "0", rework: "0", moved: "" });
    setStep("capture");
  };

  // -------- RENDER --------
  return (
    <div className="dark min-h-screen bg-[#0A0B0D] text-white flex flex-col" data-testid="scanner-page">
      {/* Top bar */}
      <header className="px-4 py-3 border-b border-white/10 flex items-center justify-between sticky top-0 bg-[#0A0B0D] z-10">
        <button onClick={() => navigate("/")} data-testid="scanner-back" className="p-2 -ml-2">
          <ChevronLeft className="h-6 w-6" strokeWidth={2.5} />
        </button>
        <div className="text-center">
          <div className="mono text-[9px] uppercase tracking-[0.3em] text-slate-400">Scanner</div>
          <div className="display font-bold text-base tracking-tight">{user?.name}</div>
        </div>
        <div className="w-6" />
      </header>

      {/* SETUP */}
      {step === "setup" && (
        <div className="flex-1 p-5 space-y-5">
          <div>
            <h1 className="display text-3xl font-black tracking-tighter leading-none">
              Pick PO &<br />Stage.
            </h1>
            <p className="text-slate-400 text-sm mt-2">Select what you're checking before capturing photos.</p>
          </div>

          <div className="space-y-1">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-400">PO Number</div>
            <select
              data-testid="scanner-po-select"
              value={poId}
              onChange={(e) => { setPoId(e.target.value); setSkuId(""); }}
              className="w-full h-16 bg-[#1A1C23] border border-white/10 text-white px-4 mono text-base"
            >
              <option value="">Select a PO…</option>
              {pos.map((p) => (
                <option key={p.id} value={p.id}>{p.po_number} — {p.client_name || "—"}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-400">SKU</div>
            <select
              data-testid="scanner-sku-select"
              disabled={!poId}
              value={skuId}
              onChange={(e) => setSkuId(e.target.value)}
              className="w-full h-16 bg-[#1A1C23] border border-white/10 text-white px-4 mono text-base disabled:opacity-50"
            >
              <option value="">{poId ? "Select an SKU…" : "Pick PO first"}</option>
              {availableSkus.map((s) => (
                <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-400">Stage</div>
            <div className="grid grid-cols-2 gap-2">
              {STAGES.map((s) => (
                <button
                  key={s.key}
                  data-testid={`stage-${s.key}`}
                  onClick={() => setStage(s.key)}
                  className={`h-14 mono text-xs uppercase tracking-widest border ${
                    stage === s.key
                      ? "bg-[#0052CC] border-[#0052CC] text-white"
                      : "bg-[#1A1C23] border-white/10 text-slate-300"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-4">
            <button
              data-testid="scanner-start-btn"
              disabled={!poId || !skuId}
              onClick={() => setStep("capture")}
              className="w-full h-16 bg-[#FF4500] disabled:bg-slate-700 text-white text-base font-bold uppercase tracking-widest flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
            >
              Start Checking <ArrowRight className="h-5 w-5" strokeWidth={3} />
            </button>
          </div>
        </div>
      )}

      {/* CAPTURE */}
      {step === "capture" && (
        <div className="flex-1 flex flex-col">
          <div className="px-5 pt-4 pb-2">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
              PO {currentPO?.po_number} · {currentSku?.code} · {STAGES.find((s) => s.key === stage)?.label}
            </div>
            <h2 className="display text-2xl font-bold tracking-tight mt-1">Capture Component</h2>
            <p className="text-slate-400 text-sm mt-1">Take a clear photo of the part you're checking. AI will identify it.</p>
          </div>

          <div className="flex-1 flex items-center justify-center p-5">
            <button
              data-testid="scanner-capture-btn"
              onClick={startCapture}
              className="w-full max-w-sm aspect-square bg-[#1A1C23] border-2 border-dashed border-white/20 flex flex-col items-center justify-center gap-4 active:scale-95 transition-transform"
            >
              <div className="h-24 w-24 rounded-full bg-[#FF4500] flex items-center justify-center">
                <Camera className="h-12 w-12" strokeWidth={2.5} />
              </div>
              <div className="display text-xl font-bold">TAP TO CAPTURE</div>
              <div className="mono text-[10px] uppercase tracking-widest text-slate-400">Camera will open</div>
            </button>
          </div>

          <div className="px-5 pb-5">
            <button
              data-testid="scanner-setup-btn"
              onClick={() => setStep("setup")}
              className="w-full h-12 bg-[#1A1C23] border border-white/10 text-slate-300 mono text-xs uppercase tracking-widest"
            >
              Change PO / Stage
            </button>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={onFile}
            className="hidden"
            data-testid="scanner-file-input"
          />
        </div>
      )}

      {/* IDENTIFY */}
      {step === "identify" && (
        <div className="flex-1 flex flex-col">
          <div className="relative">
            {imageUrl && (
              <img src={imageUrl} alt="capture" className="w-full h-72 object-cover" />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0B0D] via-transparent to-transparent" />
          </div>

          <div className="flex-1 px-5 -mt-6 relative z-10 space-y-4">
            <div className="bg-[#1A1C23] border border-white/10 p-5 rounded-t-3xl">
              {recognizing ? (
                <div className="flex items-center gap-3 py-6">
                  <Loader2 className="h-6 w-6 animate-spin text-[#FF4500]" />
                  <div>
                    <div className="display font-bold text-lg">AI is identifying…</div>
                    <div className="mono text-xs text-slate-400 tracking-widest uppercase">Gemini Vision</div>
                  </div>
                </div>
              ) : recognition?.matches?.length > 0 ? (
                <>
                  <div className="flex items-center gap-2 text-[#FF4500]">
                    <Sparkles className="h-4 w-4" strokeWidth={2.5} />
                    <span className="mono text-[10px] uppercase tracking-[0.3em]">AI Suggests</span>
                  </div>

                  <div className="space-y-2 mt-3">
                    {recognition.matches.map((m, i) => {
                      const pct = Math.round(m.confidence * 100);
                      const isSelected = selectedComponent?.component_code === m.component_code;
                      const color = pct >= 80 ? "bg-emerald-500" : pct >= 50 ? "bg-amber-500" : "bg-red-500";
                      return (
                        <button
                          key={m.component_code}
                          data-testid={`match-${m.component_code}`}
                          onClick={() => setSelectedComponent(m)}
                          className={`w-full text-left p-3 border ${isSelected ? "border-[#FF4500] bg-[#FF4500]/10" : "border-white/10 bg-black/30"} transition-colors`}
                        >
                          <div className="flex items-center justify-between">
                            <div>
                              <div className="display font-bold text-base">{m.component_code}</div>
                              <div className="text-xs text-slate-300">{m.component_name}</div>
                            </div>
                            <div className="text-right">
                              <div className={`mono text-2xl font-bold tabular-nums ${pct >= 80 ? "text-emerald-400" : pct >= 50 ? "text-amber-400" : "text-red-400"}`}>
                                {pct}%
                              </div>
                              <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
                                {i === 0 ? "TOP MATCH" : `OPT ${i + 1}`}
                              </div>
                            </div>
                          </div>
                          <div className="mt-2 h-1 bg-white/10 overflow-hidden">
                            <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {recognition.matches[0].confidence < 0.7 && (
                    <div className="mt-3 mono text-[10px] uppercase tracking-widest text-amber-400 flex items-center gap-1">
                      ⚠ Low confidence — pick manually
                    </div>
                  )}
                </>
              ) : (
                <div className="py-6 text-center">
                  <div className="text-slate-400">No matches found.</div>
                  <div className="text-xs text-slate-500 mt-1 mono">Try a clearer photo, or pick manually below.</div>
                </div>
              )}
            </div>

            {/* Manual fallback selector */}
            <details className="bg-[#1A1C23] border border-white/10">
              <summary className="p-3 mono text-[10px] uppercase tracking-widest text-slate-400 cursor-pointer">
                Pick component manually
              </summary>
              <div className="p-3 pt-0">
                <select
                  data-testid="manual-component-select"
                  className="w-full h-12 bg-black border border-white/10 text-white px-3 mono text-sm"
                  value={selectedComponent?.component_code || ""}
                  onChange={(e) => {
                    const sku = currentSku;
                    if (!sku) return;
                    const bom = sku.bom.find((b) => b.component_code === e.target.value);
                    if (bom) {
                      setSelectedComponent({
                        component_id: bom.component_id,
                        component_code: bom.component_code,
                        component_name: bom.component_name,
                        confidence: 1.0,
                        reason: "Manual",
                      });
                    }
                  }}
                >
                  <option value="">Pick from SKU's BOM…</option>
                  {(currentSku?.bom || []).map((b) => (
                    <option key={b.component_id} value={b.component_code}>{b.component_code} — {b.component_name}</option>
                  ))}
                </select>
              </div>
            </details>
          </div>

          <div className="p-5 grid grid-cols-2 gap-3 sticky bottom-0 bg-[#0A0B0D] border-t border-white/10">
            <button
              data-testid="retake-btn"
              onClick={retake}
              className="h-14 border border-white/20 mono text-xs uppercase tracking-widest"
            >
              <RotateCw className="h-4 w-4 inline mr-1" /> Retake
            </button>
            <button
              data-testid="confirm-match-btn"
              disabled={!selectedComponent || recognizing}
              onClick={proceedToQty}
              className="h-14 bg-emerald-600 disabled:bg-slate-700 text-white font-bold uppercase tracking-widest"
            >
              <Check className="h-4 w-4 inline mr-1" strokeWidth={3} /> Confirm
            </button>
          </div>
        </div>
      )}

      {/* QUANTITY */}
      {step === "quantity" && selectedComponent && (
        <div className="flex-1 flex flex-col">
          <div className="px-5 py-4 border-b border-white/10">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
              {currentPO?.po_number} · {currentSku?.code} · {STAGES.find((s) => s.key === stage)?.label}
            </div>
            <div className="flex items-end gap-3 mt-2">
              <div>
                <div className="display font-bold text-xl">{selectedComponent.component_code}</div>
                <div className="text-sm text-slate-300">{selectedComponent.component_name}</div>
              </div>
              <div className="mono text-xs text-slate-400 ml-auto">
                AI: {Math.round((selectedComponent.confidence || 0) * 100)}%
              </div>
            </div>
          </div>

          <div className="flex-1 p-5 space-y-3">
            <QtyField testid="qty-checked" label="Total Checked" value={qty.checked} onChange={(v) => setQty({ ...qty, checked: v, moved: qty.moved || v })} accent="text-white" />
            <QtyField testid="qty-accepted" label="Accepted (OK)" value={qty.accepted} onChange={(v) => setQty({ ...qty, accepted: v, moved: v })} accent="text-emerald-400" />
            <QtyField testid="qty-rejected" label="Rejected (NG)" value={qty.rejected} onChange={(v) => setQty({ ...qty, rejected: v })} accent="text-red-400" />
            <QtyField testid="qty-rework" label="Rework" value={qty.rework} onChange={(v) => setQty({ ...qty, rework: v })} accent="text-amber-400" />
            <QtyField testid="qty-moved" label="Moved Forward" value={qty.moved} onChange={(v) => setQty({ ...qty, moved: v })} accent="text-blue-400" />
          </div>

          <div className="p-5 grid grid-cols-3 gap-2 sticky bottom-0 bg-[#0A0B0D] border-t border-white/10">
            <button
              data-testid="qty-back"
              onClick={() => setStep("identify")}
              className="h-14 border border-white/20 mono text-xs uppercase tracking-widest"
            >
              <ChevronLeft className="h-4 w-4 inline" /> Back
            </button>
            <button
              data-testid="qty-submit"
              onClick={submit}
              disabled={submitting}
              className="col-span-2 h-14 bg-[#FF4500] text-white font-bold uppercase tracking-widest flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" strokeWidth={3} />}
              Submit Entry
            </button>
          </div>
        </div>
      )}

      {/* DONE */}
      {step === "done" && (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <div className="h-24 w-24 rounded-full bg-emerald-500 flex items-center justify-center mb-6">
            <Check className="h-14 w-14 text-white" strokeWidth={3} />
          </div>
          <h2 className="display text-3xl font-black tracking-tighter">Entry Saved</h2>
          <p className="text-slate-400 mt-2 max-w-xs">
            WIP updated automatically. Ready for next component.
          </p>
          <div className="mt-10 w-full max-w-sm space-y-3">
            <button
              data-testid="scan-next-btn"
              onClick={resetForNext}
              className="w-full h-16 bg-[#FF4500] text-white font-bold uppercase tracking-widest flex items-center justify-center gap-2"
            >
              <Camera className="h-5 w-5" strokeWidth={3} /> Scan Next
            </button>
            <button
              onClick={() => navigate("/")}
              className="w-full h-12 border border-white/20 mono text-xs uppercase tracking-widest"
            >
              Back to Dashboard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function QtyField({ label, value, onChange, accent = "text-white", testid }) {
  return (
    <div className="flex items-center justify-between bg-[#1A1C23] border border-white/10 p-4">
      <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-300 leading-tight">
        {label}
      </div>
      <input
        data-testid={testid}
        type="number"
        inputMode="numeric"
        min="0"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`bg-transparent text-right outline-none mono tabular-nums text-3xl font-bold w-32 ${accent}`}
        placeholder="0"
      />
    </div>
  );
}
