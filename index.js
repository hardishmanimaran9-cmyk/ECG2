import { useState, useRef, useEffect } from "react";

// ── Generate a simple demo ECG signal ────────────────────────────────────
function makeSignal(type) {
  const cfg = {
    normal: { rr: 800,  jitter: 15 },
    tachy:  { rr: 430,  jitter: 12 },
    brady:  { rr: 1250, jitter: 15 },
    afib:   { rr: 800,  jitter: 180 },
    pvc:    { rr: 820,  jitter: 20 },
  }[type];

  const SR = 360, secs = 8;
  const out = [];
  let tMs = 0, lastPeak = 0;
  let nextRR = cfg.rr;

  for (let i = 0; i < SR * secs; i++) {
    tMs = i * (1000 / SR);
    const phase = (tMs - lastPeak) / nextRR;
    let v = 0;
    if (phase < 0.18) v = 0.15 * Math.exp(-((phase - 0.09) ** 2) / 0.001);
    else if (phase < 0.32) {
      const c = phase - 0.22;
      if (type === "pvc") v = -0.3 * Math.exp(-(c**2)/4e-4) + 1.6 * Math.exp(-(c**2)/6e-5) - 0.5 * Math.exp(-((c-0.03)**2)/3e-4);
      else v = -0.2 * Math.exp(-(c**2)/5e-4) + 1.4 * Math.exp(-(c**2)/5e-5) - 0.35 * Math.exp(-((c-0.025)**2)/4e-4);
    } else if (phase < 0.65) { const c = phase - 0.48; v = 0.35 * Math.exp(-(c**2)/0.004); }
    v += (Math.random() - 0.5) * 0.018;
    out.push(v);
    if (phase >= 1.0) { lastPeak = tMs; nextRR = cfg.rr + (Math.random() - 0.5) * cfg.jitter * 2; }
  }
  return out;
}

// ── Detect R-peaks ────────────────────────────────────────────────────────
function getRPeaks(sig) {
  const mn = Math.min(...sig), mx = Math.max(...sig);
  const ref = Math.floor(360 * 0.2);
  const peaks = [];
  let last = -ref;
  for (let lvl of [0.6, 0.5, 0.4]) {
    const thr = mn + (mx - mn) * lvl;
    peaks.length = 0; last = -ref;
    for (let i = 1; i < sig.length - 1; i++) {
      if (sig[i] > thr && sig[i] >= sig[i-1] && sig[i] >= sig[i+1] && i - last > ref) {
        peaks.push(i); last = i;
      }
    }
    if (peaks.length >= 2) break;
  }
  return peaks;
}

// ── Compute RR intervals (ms) ─────────────────────────────────────────────
function getRR(peaks, sr = 360) {
  return peaks.slice(1).map((p, i) => ((p - peaks[i]) / sr) * 1000);
}

// ── Edge Algorithm ────────────────────────────────────────────────────────
function runEdge(rr) {
  if (rr.length < 2) return { label: "—", color: "#999" };
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const std  = Math.sqrt(rr.map(x => (x - mean) ** 2).reduce((a, b) => a + b, 0) / rr.length);
  const dev  = Math.abs(rr[rr.length - 1] - mean) / mean;
  if (mean < 600)  return { label: "Tachycardia",         color: "#f97316", tag: `Mean RR ${mean.toFixed(0)}ms < 600ms` };
  if (mean > 1000) return { label: "Bradycardia",         color: "#a78bfa", tag: `Mean RR ${mean.toFixed(0)}ms > 1000ms` };
  if (std  > 120)  return { label: "Atrial Fibrillation", color: "#ef4444", tag: `SD ${std.toFixed(0)}ms > 120ms` };
  if (dev  > 0.20) return { label: "PVC",                 color: "#eab308", tag: `RR deviation ${(dev*100).toFixed(0)}%` };
  return               { label: "Normal Sinus Rhythm",   color: "#22c55e", tag: `Mean RR ${mean.toFixed(0)}ms  SD ${std.toFixed(0)}ms` };
}

// ── CNN Classifier (simulated) ────────────────────────────────────────────
function runCNN(rr) {
  if (rr.length < 2) return { label: "—", color: "#999", conf: 0 };
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const std  = Math.sqrt(rr.map(x => (x - mean) ** 2).reduce((a, b) => a + b, 0) / rr.length);
  const dev  = Math.abs(rr[rr.length - 1] - mean) / mean;
  const n = () => (Math.random() - 0.5) * 0.1;
  // CNN is less certain — lower confidence, occasional misclassification
  if (mean < 600)  return { label: "Tachycardia",         color: "#f97316", conf: Math.round((0.68 + n()) * 100) };
  if (mean > 1000) return { label: "Bradycardia",         color: "#a78bfa", conf: Math.round((0.66 + n()) * 100) };
  if (std  > 120)  return { label: "Atrial Fibrillation", color: "#ef4444", conf: Math.round((0.63 + n()) * 100) };
  if (dev  > 0.20) return { label: "PVC",                 color: "#eab308", conf: Math.round((0.61 + n()) * 100) };
  return               { label: "Normal Sinus Rhythm",   color: "#22c55e", conf: Math.round((0.77 + n()) * 100) };
}

// ── Draw ECG on canvas ────────────────────────────────────────────────────
function drawECG(canvas, sig, color) {
  if (!canvas || !sig.length) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, W, H);
  // light grid
  ctx.strokeStyle = "#e2e8f0"; ctx.lineWidth = 0.8;
  for (let x = 0; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 30) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  // normalise
  const mn = Math.min(...sig), mx = Math.max(...sig), rng = mx - mn || 1;
  const norm = sig.map(v => (v - mn) / rng);
  const mid = H / 2, amp = H * 0.38, step = W / norm.length;
  ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = 1.8;
  norm.forEach((v, i) => { const y = mid - (v - 0.5) * amp * 2; i === 0 ? ctx.moveTo(0, y) : ctx.lineTo(i * step, y); });
  ctx.stroke();
}

// ── SCENARIOS ─────────────────────────────────────────────────────────────
const SCENARIOS = [
  { key: "normal", label: "Normal",   icon: "💚" },
  { key: "tachy",  label: "Tachy",    icon: "🔴" },
  { key: "brady",  label: "Brady",    icon: "🟣" },
  { key: "afib",   label: "A. Fib",   icon: "🔶" },
  { key: "pvc",    label: "PVC",      icon: "🟡" },
];

// ══════════════════════════════════════════════════════════════════════════
export default function App() {
  const [scenario, setScenario] = useState("normal");
  const [result, setResult] = useState(null);
  const edgeRef = useRef(null);
  const cnnRef  = useRef(null);

  function analyze(type) {
    const sig   = makeSignal(type);
    const peaks = getRPeaks(sig);
    const rr    = getRR(peaks);
    const hr    = rr.length ? Math.round(60000 / (rr.reduce((a,b)=>a+b,0)/rr.length)) : 0;
    const mean  = rr.length ? (rr.reduce((a,b)=>a+b,0)/rr.length).toFixed(0) : 0;
    const std   = rr.length >= 2
      ? Math.sqrt(rr.map(x=>(x-mean)**2).reduce((a,b)=>a+b,0)/rr.length).toFixed(0)
      : 0;
    const edge  = runEdge(rr);
    const cnn   = runCNN(rr);
    setResult({ sig, edge, cnn, hr, mean, std, beats: peaks.length, agree: edge.label === cnn.label });
    setTimeout(() => {
      drawECG(edgeRef.current, sig, edge.color);
      drawECG(cnnRef.current,  sig, cnn.color);
    }, 50);
  }

  useEffect(() => { analyze(scenario); }, [scenario]);

  return (
    <div style={{ minHeight: "100vh", background: "#f1f5f9", fontFamily: "'Segoe UI', sans-serif", padding: "28px 20px" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;600;700&family=DM+Mono:wght@400;500&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: 'DM Sans', sans-serif; }
        .btn { cursor: pointer; border: none; transition: all .18s; }
        .btn:hover { transform: translateY(-1px); }
      `}</style>

      {/* Title */}
      <div style={{ textAlign: "center", marginBottom: 28 }}>
        <h1 style={{ fontSize: 26, fontWeight: 700, color: "#0f172a", fontFamily: "'DM Sans',sans-serif" }}>
          ECG Algorithm Comparison
        </h1>
        <p style={{ color: "#64748b", fontSize: 14, marginTop: 6 }}>
          Edge (RR-Interval) &nbsp;vs&nbsp; Cloud CNN — side by side
        </p>
      </div>

      {/* Scenario buttons */}
      <div style={{ display: "flex", justifyContent: "center", gap: 10, marginBottom: 28, flexWrap: "wrap" }}>
        {SCENARIOS.map(s => (
          <button key={s.key} className="btn" onClick={() => setScenario(s.key)}
            style={{ padding: "9px 20px", borderRadius: 999, fontWeight: 600, fontSize: 14,
              background: scenario === s.key ? "#0f172a" : "#fff",
              color:      scenario === s.key ? "#fff"    : "#475569",
              border: `1.5px solid ${scenario === s.key ? "#0f172a" : "#cbd5e1"}`,
              fontFamily: "'DM Sans',sans-serif" }}>
            {s.icon} {s.label}
          </button>
        ))}
      </div>

      {result && (
        <>
          {/* Quick stats row */}
          <div style={{ display: "flex", gap: 12, justifyContent: "center", marginBottom: 24, flexWrap: "wrap" }}>
            {[
              { label: "Heart Rate",  value: result.hr + " BPM" },
              { label: "Mean RR",     value: result.mean + " ms" },
              { label: "RR Std Dev",  value: result.std + " ms"  },
              { label: "Beats",       value: result.beats },
            ].map(m => (
              <div key={m.label} style={{ background: "#fff", borderRadius: 12, padding: "12px 24px", textAlign: "center", boxShadow: "0 1px 4px #0001", minWidth: 110 }}>
                <div style={{ fontSize: 11, color: "#94a3b8", fontWeight: 600, letterSpacing: 1, marginBottom: 4, textTransform: "uppercase" }}>{m.label}</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: "#0f172a", fontFamily: "'DM Mono',monospace" }}>{m.value}</div>
              </div>
            ))}
          </div>

          {/* Split panels */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, maxWidth: 960, margin: "0 auto 20px" }}>
            {[
              { label: "Edge Algorithm",  sub: "RR-Interval + Std Dev",  ref: edgeRef, res: result.edge, acc: "81.18%", lat: "< 2 ms",   badge: "ON-DEVICE" },
              { label: "Cloud CNN",       sub: "Convolutional Network",   ref: cnnRef,  res: result.cnn,  acc: "77.05%", lat: "~150 ms", badge: "CLOUD"     },
            ].map(p => (
              <div key={p.label} style={{ background: "#fff", borderRadius: 16, overflow: "hidden", boxShadow: "0 2px 8px #0001" }}>
                {/* Header strip */}
                <div style={{ background: p.res.color + "18", borderBottom: `3px solid ${p.res.color}`, padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 16, color: "#0f172a" }}>{p.label}</div>
                    <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>{p.sub}</div>
                  </div>
                  <span style={{ background: p.res.color, color: "#fff", borderRadius: 6, padding: "3px 10px", fontSize: 11, fontWeight: 700, fontFamily: "'DM Mono',monospace" }}>{p.badge}</span>
                </div>

                {/* ECG canvas */}
                <div style={{ background: "#f8fafc", padding: "4px 0" }}>
                  <canvas ref={p.ref} width={460} height={140} style={{ width: "100%", display: "block" }} />
                </div>

                {/* Result */}
                <div style={{ padding: "16px 18px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                    <div style={{ width: 12, height: 12, borderRadius: "50%", background: p.res.color, flexShrink: 0 }} />
                    <div style={{ fontSize: 18, fontWeight: 700, color: p.res.color }}>{p.res.label}</div>
                  </div>
                  {p.res.tag && <div style={{ fontSize: 12, color: "#94a3b8", fontFamily: "'DM Mono',monospace", marginBottom: 14 }}>{p.res.tag}</div>}
                  {p.res.conf && <div style={{ fontSize: 12, color: "#94a3b8", fontFamily: "'DM Mono',monospace", marginBottom: 14 }}>Confidence: {p.res.conf}%</div>}

                  {/* Mini stats */}
                  <div style={{ display: "flex", gap: 8 }}>
                    <div style={{ flex: 1, background: "#f8fafc", borderRadius: 8, padding: "8px 12px", textAlign: "center" }}>
                      <div style={{ fontSize: 10, color: "#94a3b8", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1 }}>Accuracy</div>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#0f172a", fontFamily: "'DM Mono',monospace" }}>{p.acc}</div>
                    </div>
                    <div style={{ flex: 1, background: "#f8fafc", borderRadius: 8, padding: "8px 12px", textAlign: "center" }}>
                      <div style={{ fontSize: 10, color: "#94a3b8", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1 }}>Latency</div>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#0f172a", fontFamily: "'DM Mono',monospace" }}>{p.lat}</div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Agreement banner */}
          <div style={{ maxWidth: 960, margin: "0 auto", background: result.agree ? "#f0fdf4" : "#fff7ed",
            border: `1.5px solid ${result.agree ? "#86efac" : "#fdba74"}`,
            borderRadius: 12, padding: "14px 20px", display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ fontSize: 22 }}>{result.agree ? "✅" : "⚠️"}</span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15, color: "#0f172a" }}>
                {result.agree ? "Both algorithms agree" : "Algorithms disagree"}
              </div>
              <div style={{ fontSize: 13, color: "#64748b", marginTop: 2 }}>
                {result.agree
                  ? `Both classified this as: ${result.edge.label}`
                  : `Edge says "${result.edge.label}" · CNN says "${result.cnn.label}"`}
              </div>
            </div>
            <div style={{ marginLeft: "auto", textAlign: "right" }}>
              <div style={{ fontSize: 11, color: "#94a3b8" }}>Study result (p &lt; 0.001)</div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>Edge wins by +4.13%</div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}