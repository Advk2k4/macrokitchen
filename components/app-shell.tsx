"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChefHat } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSession } from "@/lib/auth/session-provider";
import { ALL_NAV, MORE_NAV, TAB_NAV } from "./nav-items";
import { OfflineBanner } from "./offline-banner";
import { CookingHost } from "./cooking/cooking-host";

/** Screens that use the full width on a Mac (the week grid). */
const WIDE = ["/plan"];

function isActive(pathname: string, href: string) {
  if (href === "/more") return MORE_NAV.some((i) => pathname.startsWith(i.href)) || pathname === "/more";
  return pathname === href || pathname.startsWith(href + "/");
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { household } = useSession();

  return (
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-surface px-3 py-5 md:flex">
        <Link href="/today" className="mb-6 flex items-center gap-2.5 px-2">
          <span className="flex size-9 items-center justify-center rounded-xl bg-brand text-white">
            <ChefHat className="size-5" strokeWidth={2.4} />
          </span>
          <span className="leading-tight">
            <span className="block font-bold">MacroKitchen</span>
            <span className="block max-w-36 truncate text-xs text-muted">{household?.name}</span>
          </span>
        </Link>
        <nav className="flex flex-1 flex-col gap-0.5">
          {ALL_NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                isActive(pathname, href) ? "bg-brand/10 text-brand" : "text-muted hover:bg-foreground/5 hover:text-foreground",
              )}
            >
              <Icon className="size-5" />
              {label}
            </Link>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-30 pt-safe bg-background/80 backdrop-blur md:pt-0">
          <OfflineBanner />
        </div>
        <main className={cn("mx-auto w-full flex-1 px-4 pb-28 pt-4 md:px-8 md:pb-10 md:pt-8", WIDE.some((p) => pathname.startsWith(p)) ? "max-w-6xl" : "max-w-3xl")}>{children}</main>
      </div>

      <CookingHost />

      {/* iPhone tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/90 pb-safe backdrop-blur-lg md:hidden">
        <ul className="grid grid-cols-5">
          {TAB_NAV.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  className={cn(
                    "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
                    active ? "text-brand" : "text-muted",
                  )}
                >
                  <Icon className="size-6" strokeWidth={active ? 2.4 : 1.9} />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
