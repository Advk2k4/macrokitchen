"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { MORE_NAV } from "@/components/nav-items";

export default function MorePage() {
  return (
    <>
      <PageHeader title="More" />
      <ul className="card divide-y divide-border overflow-hidden">
        {MORE_NAV.map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <Link href={href} className="flex min-h-14 items-center gap-3 px-4 active:bg-foreground/5">
              <Icon className="size-5 text-brand" />
              <span className="flex-1 font-medium">{label}</span>
              <ChevronRight className="size-4 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
