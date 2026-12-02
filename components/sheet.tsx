"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

// Sheets can stack (e.g. food picker over the recipe editor): Escape closes only the top one.
const stack: symbol[] = [];

/** Bottom sheet on iPhone, centered dialog on desktop. */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  size = "md",
  headerAction,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "md" | "lg";
  headerAction?: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const me = Symbol("sheet");
    stack.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && stack[stack.length - 1] === me) onClose();
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        aria-label="Close"
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        className={cn(
          "relative flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-surface shadow-2xl md:rounded-3xl",
          size === "lg" ? "md:max-w-2xl" : "md:max-w-lg",
        )}
      >
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-foreground/15 md:hidden" />
        <header className="flex items-center justify-between gap-3 px-5 pb-2 pt-3">
          <h2 className="truncate text-lg font-bold">{title}</h2>
          <div className="flex shrink-0 items-center gap-1">
            {headerAction}
            <button
              onClick={onClose}
              className="-mr-2 flex size-10 items-center justify-center rounded-full text-muted hover:bg-foreground/5"
              aria-label="Close"
            >
              <X className="size-5" />
            </button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-5">
          {children}
        </div>
        {footer && (
          <footer className="border-t border-border px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
}
