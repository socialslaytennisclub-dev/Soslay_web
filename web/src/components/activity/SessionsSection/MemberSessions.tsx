"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { ActivityTypeSlug, Session } from "@/content/activity";
import { readCookieValue } from "@/hooks/useMemberUser";
import { filterByType, newestFirst } from "@/lib/sessions";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { upcomingMemberSessions } from "@/server/public/member-sessions-action";
import { SessionGrid } from "../SessionGrid/SessionGrid";


/**
 * Activity mendatang dengan visibilitas "Member" — hanya untuk member yang login. Dimuat di browser
 * setelah halaman tampil, jadi halaman publik tetap statis & cepat untuk semua pengunjung. [] = tidak ada / tidak login.
 */
export function useMemberSessions(): Session[] {
  const [sessions, setSessions] = useState<Session[]>([]);
  useEffect(() => {
    // Tanpa cookie sesi member (sama dengan navbar) tidak perlu bertanya ke server.
    if (!isSupabaseConfigured || !readCookieValue()) return;
    let live = true;
    upcomingMemberSessions()
      .then((list) => live && setSessions(list))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return sessions;
}

/**
 * Grid "Members only" di halaman Activity. `empty` (pesan "belum ada jadwal") hanya tampil bila tidak ada
 * sesi Member untuk member ini — supaya tidak muncul tepat di atas daftar yang berisi.
 */
export function MemberSessions({ type, empty }: { type?: ActivityTypeSlug; empty?: ReactNode }) {
  const sessions = newestFirst(filterByType(useMemberSessions(), type));
  if (sessions.length === 0) return empty ?? null;
  return <SessionGrid id="sessions-members" title="Members only" description="Activities for Soslay members — you can see these because you're signed in." sessions={sessions} />;
}
