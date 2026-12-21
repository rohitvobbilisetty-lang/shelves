"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { markRead } from "./actions";
import { Button } from "@/components/ui";

export function MarkAllRead() {
  const [pending, start] = useTransition();
  const router = useRouter();
  return <Button tone="outline" size="sm" disabled={pending} onClick={() => start(async () => { await markRead(null); router.refresh(); })}>{pending ? "Marking…" : "Mark all as read"}</Button>;
}

export function OpenAndMark({ id, unread, href, children }: { id: string; unread: boolean; href: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <a href={href} className="flex-1 hover:underline decoration-line-2 underline-offset-4"
      onClick={(e) => { e.preventDefault(); if (unread) void markRead([id]); router.push(href); }}>
      {children}
    </a>
  );
}
