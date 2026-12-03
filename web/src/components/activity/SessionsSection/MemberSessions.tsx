"use client";

import { useEffect, useState } from "react";
import type { ActivityTypeSlug, Session } from "@/content/activity";
import { filterByType, newestFirst } from "@/lib/sessions";
import { upcomingMemberSessions } from "@/server/public/member-sessions-action";
import { SessionGrid } from "../SessionGrid/SessionGrid";

/** Cookie sesi member Supabase (sb-<project>-auth-token, bukan cookie admin) — tanpa cookie tidak perlu bertanya ke server. */
const hasMemberCookie = () => /(?:^|;\s*)sb-(?!soslay-admin-)[^=]*-auth-token/.test(document.cookie);

/**
 * Activity dengan visibilitas "Member": hanya tampil untuk member yang login. Dimuat di browser setelah
 * halaman tampil, jadi halaman Activity tetap statis & cepat untuk semua pengunjung.
 */
export function MemberSessions({ type }: { type?: ActivityTypeSlug }) {
  const [sessions, setSessions] = useState<Session[]>([]);

  useEffect(() => {
    if (!hasMemberCookie()) return;
    let live = true;
    upcomingMemberSessions()
      .then((list) => live && setSessions(newestFirst(filterByType(list, type))))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [type]);

  return <SessionGrid id="sessions-members" title="Members only" description="Activities for Soslay members — you can see these because you're signed in." sessions={sessions} />;
}
