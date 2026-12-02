"use client";

import { useCallback, useRef, useState } from "react";

interface ToastState {
  msg: string;
  undo?: () => void | Promise<void>;
}

/** Small toast with optional Undo. Render `node` once per page. */
export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback((msg: string, undo?: ToastState["undo"]) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ msg, undo });
    timer.current = setTimeout(() => setToast(null), undo ? 6000 : 2500);
  }, []);

  const node = toast ? (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4 md:bottom-8">
      <span className="pointer-events-auto flex items-center gap-3 rounded-full bg-foreground px-4 py-2.5 text-sm font-medium text-background shadow-lg">
        {toast.msg}
        {toast.undo && (
          <button
            className="font-bold text-brand"
            onClick={async () => {
              const u = toast.undo!;
              setToast(null);
              await u();
            }}
          >
            Undo
          </button>
        )}
      </span>
    </div>
  ) : null;

  return { flash, node };
}
