"use client";

import { useEffect, useState } from "react";

// Browser bits for cooking mode: keep the screen awake, and a beep that works on iPhone (audio has to be
// unlocked by a tap first, so starting a timer does that).

let ctx: AudioContext | null = null;

export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    /* no Web Audio: vibration and the on-screen alert still work */
  }
}

/** Two short high beeps. */
export function beep() {
  if (!ctx) return;
  const t0 = ctx.currentTime;
  for (const at of [0, 0.25]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "square";
    o.frequency.value = 1046;
    g.gain.setValueAtTime(0.0001, t0 + at);
    g.gain.exponentialRampToValueAtTime(0.25, t0 + at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.18);
    o.connect(g).connect(ctx.destination);
    o.start(t0 + at);
    o.stop(t0 + at + 0.2);
  }
  try {
    navigator.vibrate?.([200, 100, 200]);
  } catch {
    /* iOS has no vibrate */
  }
}

/** Holds a screen wake lock while `on`, re-taking it when you come back to the app. Returns whether it's held. */
export function useWakeLock(on: boolean): "on" | "off" | "unsupported" {
  const [held, setHeld] = useState(false);
  const supported = typeof navigator !== "undefined" && "wakeLock" in navigator;

  useEffect(() => {
    if (!on || !supported) return;
    let lock: WakeLockSentinel | null = null;
    let dead = false;
    const get = async () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (dead) return void lock.release();
        setHeld(true);
        lock.addEventListener("release", () => !dead && setHeld(false));
      } catch {
        setHeld(false);
      }
    };
    void get();
    document.addEventListener("visibilitychange", get);
    return () => {
      dead = true;
      document.removeEventListener("visibilitychange", get);
      void lock?.release().catch(() => {});
      setHeld(false);
    };
  }, [on, supported]);

  return !supported ? "unsupported" : held ? "on" : "off";
}

/** Current time, ticking twice a second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);
  return now;
}
