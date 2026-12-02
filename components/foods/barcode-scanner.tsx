"use client";

import { useEffect, useRef, useState } from "react";
import { CameraOff, Keyboard, Loader2 } from "lucide-react";
import { Sheet } from "@/components/sheet";

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"] as const;

interface Props {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
  busy?: boolean;
}

export function BarcodeScanner({ open, onClose, onDetected, busy }: Props) {
  return (
    <Sheet open={open} onClose={onClose} title="Scan a barcode">
      {open && <ScannerBody onDetected={onDetected} busy={busy} />}
    </Sheet>
  );
}

function ScannerBody({ onDetected, busy }: { onDetected: (code: string) => void; busy?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<"starting" | "scanning" | "denied" | "unsupported">("starting");
  const [manual, setManual] = useState("");
  const detectedRef = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus("unsupported");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch {
        setStatus("denied");
        return;
      }
      if (stopped || !videoRef.current) return;
      videoRef.current.srcObject = stream;
      await videoRef.current.play().catch(() => {});

      // Pure-JS/WASM detector (iOS Safari has no native BarcodeDetector). WASM is self-hosted for offline use.
      const { BarcodeDetector, prepareZXingModule } = await import("barcode-detector/ponyfill");
      prepareZXingModule({
        overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? `/wasm/${path}` : prefix + path) },
      });
      const detector = new BarcodeDetector({ formats: [...FORMATS] });
      setStatus("scanning");

      const tick = async () => {
        if (stopped || detectedRef.current || !videoRef.current) return;
        try {
          if (videoRef.current.readyState >= 2) {
            const codes = await detector.detect(videoRef.current);
            const hit = codes.find((c) => /^\d{8,14}$/.test(c.rawValue));
            if (hit) {
              detectedRef.current = true;
              navigator.vibrate?.(60);
              onDetected(hit.rawValue);
              return;
            }
          }
        } catch {
          /* frame not ready */
        }
        timer = setTimeout(tick, 200);
      };
      void tick();
    })();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onDetected]);

  return (
    <div className="space-y-4">
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-black">
        <video ref={videoRef} playsInline muted className="size-full object-cover" />
        {status === "scanning" && !busy && (
          <div className="pointer-events-none absolute inset-x-8 top-1/2 h-24 -translate-y-1/2 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
            <div className="absolute inset-x-3 top-1/2 h-0.5 animate-pulse bg-brand" />
          </div>
        )}
        {(status === "starting" || busy) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white/80">
            <Loader2 className="size-6 animate-spin" />
            {busy ? "Looking it up…" : "Starting camera…"}
          </div>
        )}
        {(status === "denied" || status === "unsupported") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-sm text-white/85">
            <CameraOff className="size-7" />
            {status === "denied"
              ? "Camera access was blocked. Allow it in Settings → Safari → Camera (or for the Home Screen app), or type the number below."
              : "This browser can't use the camera here. Type the barcode number below."}
          </div>
        )}
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const code = manual.replace(/\D/g, "");
          if (code.length >= 8) onDetected(code);
        }}
      >
        <div className="relative flex-1">
          <Keyboard className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            className="input pl-10 font-mono"
            inputMode="numeric"
            placeholder="Or type the number"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            aria-label="Barcode number"
          />
        </div>
        <button className="btn-primary" disabled={busy || manual.replace(/\D/g, "").length < 8}>
          Look up
        </button>
      </form>
    </div>
  );
}
