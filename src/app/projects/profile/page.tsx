"use client";

import { clearUserData } from "@/lib/userScope";
import { useArtistAvatar } from "@/lib/artistAvatar";
import { useEffect, useState } from "react";
import { useCssParallax } from "@/lib/parallax";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import Navbar from "@/components/Navbar";
import AudioBackground from "@/components/AudioBackground";
import Journey from "@/components/sessions/Journey";
import Billing from "@/components/docs/Billing";
import { Shield, Crown, User as UserIcon, Music2, Mic2, Sparkles, HardDrive, Waves, Trash2, AudioLines } from "lucide-react";

interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: "admin" | "super_user" | "user";
  plan: "free" | "pro" | "studio";
  created_at: string;
}

interface ProjectStats {
  total: number;
  mixProjects: number;
  stemsProjects: number;
  decoderProjects: number;
  completed: number;
}

const PLAN_DISPLAY: Record<string, { projects: string; color: string }> = {
  free:   { projects: "2 total",   color: "#6B7280" },
  pro:    { projects: "5 / month", color: "#00B7FF" },
  studio: { projects: "Unlimited", color: "#F0A500" },
};

import { EGRESS_BUDGET, STORAGE_BUDGET, checkUsageSlabsAndNotify } from "@/lib/usageTracking";

function formatBytes(bytes: number) {
  if (bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function Meter({
  label, used, total, color, icon: Icon, note, isDarkMode,
}: { label: string; used: number; total: number; color: string; icon: any; note?: string; isDarkMode: boolean }) {
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const isHot  = pct >= 90;
  const isWarm = pct >= 70 && pct < 90;
  const barColor = isHot ? "#FF6B4A" : isWarm ? "#F0A500" : color;

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="flex items-center gap-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
          <Icon size={13} style={{ color: "var(--text-muted)" }} />
          {label}
        </span>
        <span className="text-xs" style={{ color: "var(--text)" }}>
          {formatBytes(used)} <span style={{ color: "var(--text-muted)" }}>/ {formatBytes(total)}</span>
        </span>
      </div>
      <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--background)" }}>
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: barColor }} />
      </div>
      {isHot && (
        <p className="text-[11px] mt-1" style={{ color: "#FF6B4A" }}>
          You're close to your {label.toLowerCase()} limit — consider upgrading or freeing up space.
        </p>
      )}
      {note && !isHot && <p className="text-[10px] mt-1" style={{ color: "var(--text-muted)" }}>{note}</p>}
    </div>
  );
}

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile]               = useState<Profile | null>(null);
  const [stats, setStats]                   = useState<ProjectStats>({ total: 0, mixProjects: 0, stemsProjects: 0, decoderProjects: 0, completed: 0 });
  const [recentProjects, setRecentProjects] = useState<any[]>([]);
  const [firstProjectAt, setFirstProjectAt] = useState<string | null>(null);
  // ?tab=journey opens the Studio journey tab directly (shareable, survives refresh)
  const [tab, setTab] = useState<"overview" | "journey" | "billing">("overview");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab"); if (t === "journey" || t === "billing") setTab(t);
    // the account menu's "Billing & subscription" while this page is already open
    const on = (e: Event) => { const k = (e as CustomEvent).detail; if (k === "overview" || k === "journey" || k === "billing") switchTab(k); };
    window.addEventListener("nokashi:profile-tab", on);
    return () => window.removeEventListener("nokashi:profile-tab", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const switchTab = (k: "overview" | "journey" | "billing") => {
    setTab(k);
    const u = new URL(window.location.href);
    if (k !== "overview") u.searchParams.set("tab", k); else u.searchParams.delete("tab");
    window.history.replaceState(null, "", u.toString());
  };
  const [loading, setLoading]               = useState(true);
  const [editingName, setEditingName]       = useState(false);
  const avatar = useArtistAvatar();                        // artist photo from Artist Home, if set
  const [avatarBroken, setAvatarBroken]     = useState(false);
  const [nameInput, setNameInput]           = useState("");
  const [storageUsedBytes, setStorageUsedBytes]           = useState(0);
  const [decoderStorageBytes, setDecoderStorageBytes]     = useState(0);
  const [egressUsedBytes, setEgressUsedBytes]             = useState(0);
  const [egressTrackingAvailable, setEgressTrackingAvailable] = useState(true);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [confirmText, setConfirmText]         = useState("");
  const [deleting, setDeleting]               = useState(false);

  // Theme — identical pattern to every other migrated page (see projects/page.tsx)
  const [isDarkMode, setIsDarkMode] = useState(true);
  useCssParallax();

  useEffect(() => {
    const saved = localStorage.getItem("nokashi-theme");
    setIsDarkMode(saved !== "light");
    const observer = new MutationObserver(() => {
      setIsDarkMode(!document.documentElement.classList.contains("theme-light"));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);


  useEffect(() => { loadProfile(); }, []);

  const loadProfile = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { router.push("/login"); return; }

    const { data: profileData, error } = await supabase
      .from("profiles").select("*").eq("id", user.id).single();

    if (error || !profileData) { console.error(error); setLoading(false); return; }

    setProfile(profileData);
    setNameInput(profileData.full_name || "");

    const { data: projects } = await supabase
      .from("projects").select("id, workflow, status, created_at, name")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    const decoderIds = new Set((projects ?? []).filter(p => p.workflow === "decoder").map(p => p.id));

    if (projects) {
      const mixProjects     = projects.filter(p => p.workflow === "ai_assisted" || p.workflow === "producer_mode").length;
      const stemsProjects   = projects.filter(p => p.workflow === "ai_assisted_stems" || p.workflow === "producer_mode_stems").length;
      const decoderProjects = decoderIds.size;
      const completed       = projects.filter(p => p.status === "completed").length;
      setStats({ total: projects.length, mixProjects, stemsProjects, decoderProjects, completed });
      setRecentProjects(projects.slice(0, 5));
      setFirstProjectAt(projects.length ? projects[projects.length - 1].created_at : null);
    }

    // Decoder songs live in the same two tables, so they're already inside the
    // total — the split below is only for showing the breakdown.
    const [{ data: mixFiles }, { data: stemFiles }] = await Promise.all([
      supabase.from("project_files").select("file_size, project_id").eq("user_id", user.id),
      supabase.from("project_stems").select("file_size, project_id").eq("user_id", user.id),
    ]);
    const allFiles  = [...(mixFiles ?? []), ...(stemFiles ?? [])] as { file_size: number | null; project_id: string }[];
    const totalBytes   = allFiles.reduce((sum, f) => sum + (f.file_size ?? 0), 0);
    const decoderBytes = allFiles.filter(f => decoderIds.has(f.project_id)).reduce((sum, f) => sum + (f.file_size ?? 0), 0);
    setStorageUsedBytes(totalBytes);
    setDecoderStorageBytes(decoderBytes);

    // Same server-side sum the budget gate uses — meter and gate can never disagree
    const { data: egressSum, error: eventsErr } = await supabase.rpc("egress_used_this_month");

    if (eventsErr) {
      setEgressTrackingAvailable(false);
    } else {
      setEgressUsedBytes(Number(egressSum ?? 0));
    }

    checkUsageSlabsAndNotify();
    setLoading(false);
  };

  const saveName = async () => {
    if (!profile) return;
    const { error } = await supabase.from("profiles").update({ full_name: nameInput.trim() || null }).eq("id", profile.id);
    if (!error) {
      setProfile({ ...profile, full_name: nameInput.trim() || null });
      setEditingName(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (confirmText !== "DELETE") return;
    setDeleting(true);
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch("/api/account/delete", {
      method: "POST",
      headers: { Authorization: `Bearer ${session?.access_token}` },
    });
    const data = await res.json();
    if (data.error) {
      setDeleting(false);
      alert(data.error);
      return;
    }
    // Account is gone — clear the local session and leave
    await supabase.auth.signOut();
    clearUserData();
    window.location.href = "/";
  };

  const accentColor = "#00B7FF";

  const roleBadge = (role: string) => {
    switch (role) {
      case "admin":      return { label: "Admin",      color: "#FF6B4A", icon: Shield };
      case "super_user": return { label: "Super User", color: "#F0A500", icon: Crown  };
      default:           return null;
    }
  };

  if (loading || !profile) {
    return (
      <div className="min-h-screen relative" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
        <AudioBackground cssParallax lightMode={!isDarkMode} />
        <Navbar accentColor={accentColor} />
        <div className="relative z-10 flex items-center justify-center h-[60vh]" style={{ color: "var(--text-muted)" }}>
          Loading profile...
        </div>
      </div>
    );
  }

  const badge            = roleBadge(profile.role);
  const planDisplay      = PLAN_DISPLAY[profile.plan];
  const planStorageBytes = STORAGE_BUDGET[profile.plan];
  const storageNote = decoderStorageBytes > 0
    ? `Includes ${formatBytes(decoderStorageBytes)} of DeMixed tracks (original songs + stems).`
    : undefined;
  const egressBudget     = EGRESS_BUDGET[profile.plan];
  const initials         = (profile.full_name || profile.email).slice(0, 2).toUpperCase();
  const isUnlimited      = profile.role === "admin" || profile.role === "super_user";
  const inputBg          = isDarkMode ? "#081619" : "#f8fbfc";

  return (
    <div className="min-h-screen relative" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <AudioBackground cssParallax lightMode={!isDarkMode} />
      <div className="relative z-50">
        <Navbar accentColor={accentColor} />
      </div>

      <div className="relative z-10 max-w-5xl xl:max-w-6xl mx-auto px-4 sm:px-8 py-8 sm:py-12">

        {/* Identity card */}
        <div className="backdrop-blur-sm rounded-2xl p-5 sm:p-8 mb-6 flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-6 border"
          style={{ backgroundColor: isDarkMode ? "rgba(14,39,43,0.8)" : "rgba(248,251,252,0.85)", borderColor: "var(--border)" }}>
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full flex items-center justify-center text-xl sm:text-2xl font-bold flex-shrink-0 overflow-hidden"
            style={{ backgroundColor: accentColor + "20", color: accentColor, boxShadow: avatar && !avatarBroken ? `0 0 0 2px ${accentColor}55` : undefined }}
            title={avatar && !avatarBroken ? "Your artist photo from Artist Home" : undefined}>
            {avatar && !avatarBroken
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={avatar} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" onError={() => setAvatarBroken(true)} />
              : initials}
          </div>

          <div className="flex-1 min-w-0 w-full">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-1">
              {editingName ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text" value={nameInput} onChange={e => setNameInput(e.target.value)}
                    placeholder="Your name"
                    className="rounded-lg px-3 py-1.5 text-xl font-bold focus:outline-none border transition min-w-0 w-full sm:w-auto"
                    style={{ backgroundColor: inputBg, borderColor: "var(--border)", color: "var(--text)" }}
                    onFocus={e => (e.currentTarget.style.borderColor = accentColor)}
                    onBlur={e => (e.currentTarget.style.borderColor = "var(--border)")}
                    autoFocus
                  />
                  <button onClick={saveName} className="px-3 py-1.5 rounded-lg text-sm font-semibold" style={{ backgroundColor: accentColor, color: "#000" }}>Save</button>
                  <button onClick={() => { setEditingName(false); setNameInput(profile.full_name || ""); }}
                    className="px-3 py-1.5 rounded-lg border text-sm transition"
                    style={{ borderColor: "var(--border)", color: "var(--text)" }}>Cancel</button>
                </div>
              ) : (
                <>
                  <h2 className="text-xl sm:text-2xl font-bold break-words" style={{ color: "var(--text)" }}>{profile.full_name || "Add your name"}</h2>
                  <button onClick={() => setEditingName(true)} className="text-xs transition" style={{ color: "var(--text-muted)" }}>Edit</button>
                </>
              )}

              {badge && (
                <span className="flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-1 rounded-full"
                  style={{ backgroundColor: badge.color + "20", color: badge.color }}>
                  <badge.icon size={11} />
                  {badge.label}
                </span>
              )}
            </div>
            <p className="text-sm break-all" style={{ color: "var(--text-muted)" }}>{profile.email}</p>
            <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
              Member since {new Date(profile.created_at).toLocaleDateString("en-US", { month: "long", year: "numeric" })}
            </p>
          </div>
        </div>

        {/* Tabs: your account overview, and your journey with the studio */}
        <div role="tablist" aria-label="Profile" className="inline-flex rounded-xl border p-1 gap-1 mb-6" style={{ borderColor: "var(--border)", backgroundColor: isDarkMode ? "rgba(14,39,43,0.8)" : "rgba(248,251,252,0.85)" }}>
          {([["overview", "Overview"], ["journey", "Studio journey"], ["billing", "Billing"]] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => switchTab(k)}
              className="h-9 px-4 rounded-lg text-sm font-semibold transition-colors"
              style={tab === k
                ? { backgroundColor: k === "journey" ? (isDarkMode ? "rgba(163,230,53,0.14)" : "rgba(77,124,15,0.1)") : `${accentColor}1f`, color: k === "journey" ? (isDarkMode ? "#A3E635" : "#4d7c0f") : accentColor }
                : { color: "var(--text-muted)" }}>
              {l}
            </button>
          ))}
        </div>

        {tab === "billing" && <Billing plan={profile.plan ?? null} role={profile.role ?? null} dark={isDarkMode} />}

        {tab === "journey" && (
          <Journey memberSince={profile.created_at} firstProjectAt={firstProjectAt} platformProjects={stats.total} dark={isDarkMode} />
        )}

        {tab === "overview" && (<>
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.4fr] gap-6 mb-6">

          {/* Plan card */}
          <div className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border"
            style={{ backgroundColor: isDarkMode ? "rgba(14,39,43,0.8)" : "rgba(248,251,252,0.85)", borderColor: "var(--border)" }}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold" style={{ color: "var(--text)" }}>Current Plan</h3>
              {isUnlimited ? (
                <span className="text-[10px] font-bold uppercase px-2 py-1 rounded-full"
                  style={{ backgroundColor: "#F0A50020", color: "#F0A500" }}>
                  Unlimited Access
                </span>
              ) : (
                <button onClick={() => router.push("/projects/upgrade")}
                  className="flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg transition"
                  style={{ backgroundColor: "#F0A50020", color: "#F0A500" }}>
                  <Sparkles size={12} />
                  Upgrade
                </button>
              )}
            </div>

            {isUnlimited ? (
              <>
                <div className="text-center py-4">
                  <Crown size={32} className="mx-auto mb-2" style={{ color: "#F0A500" }} />
                  <p className="text-lg font-bold" style={{ color: "#F0A500" }}>
                    {profile.role === "admin" ? "Administrator" : "Super User"}
                  </p>
                  <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Unlimited feature access — generous resource ceiling still applies</p>
                </div>
                <div className="space-y-4 pt-4" style={{ borderTop: "1px solid var(--border)" }}>
                  <Meter label="Project storage" used={storageUsedBytes} total={25 * 1024 * 1024 * 1024} color="#F0A500" icon={HardDrive} isDarkMode={isDarkMode} note={storageNote} />
                  {egressTrackingAvailable ? (
                    <Meter label="Preview & playback (this month)" used={egressUsedBytes} total={20 * 1024 * 1024 * 1024} color="#F0A500" icon={Waves} isDarkMode={isDarkMode}
                      note="Real bytes transferred this month — admin/super_user are capped at the same ceiling as Studio, not literal infinity." />
                  ) : (
                    <div>
                      <span className="flex items-center gap-1.5 text-xs mb-1.5" style={{ color: "var(--text-muted)" }}>
                        <Waves size={13} style={{ color: "var(--text-muted)" }} />
                        Preview & playback
                      </span>
                      <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>Usage tracking not set up yet for this account.</p>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="text-3xl font-bold capitalize mb-4" style={{ color: planDisplay.color }}>{profile.plan}</p>
                <div className="space-y-3 mb-5">
                  <div className="flex justify-between text-sm">
                    <span style={{ color: "var(--text-muted)" }}>Storage limit</span>
                    <span style={{ color: "var(--text)" }}>{formatBytes(planStorageBytes)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span style={{ color: "var(--text-muted)" }}>Projects</span>
                    <span style={{ color: "var(--text)" }}>{planDisplay.projects}</span>
                  </div>
                </div>
                <div className="space-y-4 pt-4" style={{ borderTop: "1px solid var(--border)" }}>
                  <Meter label="Project storage" used={storageUsedBytes} total={planStorageBytes} color={planDisplay.color} icon={HardDrive} isDarkMode={isDarkMode} note={storageNote} />
                  {egressTrackingAvailable ? (
                    <Meter label="Preview & playback (this month)" used={egressUsedBytes} total={egressBudget} color={planDisplay.color} icon={Waves} isDarkMode={isDarkMode}
                      note="Real bytes transferred this month — not your exact Supabase bill (cached egress is billed cheaper by Supabase but counted at full size here)." />
                  ) : (
                    <div>
                      <span className="flex items-center gap-1.5 text-xs mb-1.5" style={{ color: "var(--text-muted)" }}>
                        <Waves size={13} style={{ color: "var(--text-muted)" }} />
                        Preview & playback
                      </span>
                      <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>Usage tracking not set up yet for this account.</p>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Stats grid */}
          <div className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border"
            style={{ backgroundColor: isDarkMode ? "rgba(14,39,43,0.8)" : "rgba(248,251,252,0.85)", borderColor: "var(--border)" }}>
            <h3 className="text-lg font-semibold mb-4" style={{ color: "var(--text)" }}>Your Activity</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="rounded-xl p-4" style={{ backgroundColor: "var(--background)" }}>
                <p className="text-3xl font-bold" style={{ color: accentColor }}>{stats.total}</p>
                <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Total Projects</p>
              </div>
              <div className="rounded-xl p-4" style={{ backgroundColor: "var(--background)" }}>
                <p className="text-3xl font-bold" style={{ color: "#14D8C4" }}>{stats.completed}</p>
                <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Completed</p>
              </div>
              <div className="rounded-xl p-4 flex items-center gap-3" style={{ backgroundColor: "var(--background)" }}>
                <Music2 size={20} style={{ color: "var(--text-muted)" }} />
                <div>
                  <p className="text-xl font-bold" style={{ color: "var(--text)" }}>{stats.mixProjects}</p>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>Mix Projects</p>
                </div>
              </div>
              <div className="rounded-xl p-4 flex items-center gap-3" style={{ backgroundColor: "var(--background)" }}>
                <Mic2 size={20} style={{ color: "var(--text-muted)" }} />
                <div>
                  <p className="text-xl font-bold" style={{ color: "var(--text)" }}>{stats.stemsProjects}</p>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>Stems Projects</p>
                </div>
              </div>
              <div className="col-span-2 rounded-xl p-4 flex items-center gap-3" style={{ backgroundColor: "var(--background)" }}>
                <AudioLines size={20} style={{ color: "var(--text-muted)" }} />
                <div className="flex-1">
                  <p className="text-xl font-bold" style={{ color: "var(--text)" }}>{stats.decoderProjects}</p>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>DeMixed Tracks</p>
                </div>
                <span className="text-xs" style={{ color: "var(--text-muted)" }}>{formatBytes(decoderStorageBytes)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Recent projects */}
        <div className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border"
          style={{ backgroundColor: isDarkMode ? "rgba(14,39,43,0.8)" : "rgba(248,251,252,0.85)", borderColor: "var(--border)" }}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold" style={{ color: "var(--text)" }}>Recent Projects</h3>
            <button onClick={() => router.push("/projects/list")} className="text-xs transition"
              style={{ color: "var(--text-muted)" }}
              onMouseEnter={e => (e.currentTarget.style.color = "var(--text)")}
              onMouseLeave={e => (e.currentTarget.style.color = "var(--text-muted)")}>
              View all
            </button>
          </div>

          {recentProjects.length === 0 ? (
            <p className="text-sm text-center py-8" style={{ color: "var(--text-muted)" }}>No projects yet. Start creating!</p>
          ) : (
            <div className="space-y-2">
              {recentProjects.map((p, i) => {
                const isProducer = p.workflow?.includes("producer");
                const isDecoder = p.workflow === "decoder";
                const color = isDecoder ? "#F0A500" : isProducer ? "#14D8C4" : "#00B7FF";
                const isStems = p.workflow?.includes("stems");
                return (
                  <div key={i} className="flex items-center justify-between gap-3 px-3 sm:px-4 py-3 rounded-lg border transition"
                    style={{ borderColor: "var(--border)" }}
                    onMouseEnter={e => (e.currentTarget.style.borderColor = isDarkMode ? "#374151" : "#9ab3ae")}
                    onMouseLeave={e => (e.currentTarget.style.borderColor = "var(--border)")}>
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex-shrink-0">{isDecoder ? <AudioLines size={16} style={{ color }} /> : isStems ? <Mic2 size={16} style={{ color }} /> : <Music2 size={16} style={{ color }} />}</span>
                      <span className="text-sm truncate" style={{ color: "var(--text)" }}>{p.name}</span>
                    </div>
                    <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
                      <span className="hidden sm:inline text-xs whitespace-nowrap" style={{ color: "var(--text-muted)" }}>
                        {new Date(p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                      <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: p.status === "completed" ? "#14D8C420" : "#F0A50020", color: p.status === "completed" ? "#14D8C4" : "#F0A500" }}>
                        {p.status}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Danger zone */}
        <div className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 mt-6 border"
          style={{ backgroundColor: isDarkMode ? "rgba(14,39,43,0.8)" : "rgba(248,251,252,0.85)", borderColor: "#FF6B4A40" }}>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <h3 className="text-lg font-semibold mb-1" style={{ color: "#FF6B4A" }}>Danger Zone</h3>
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                Permanently delete your account, all projects, and all audio files. This cannot be undone.
              </p>
            </div>
            <button onClick={() => { setShowDeleteModal(true); setConfirmText(""); }}
              className="flex items-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-semibold transition"
              style={{ borderColor: "#FF6B4A", color: "#FF6B4A" }}
              onMouseEnter={e => { e.currentTarget.style.backgroundColor = "#FF6B4A"; e.currentTarget.style.color = "#000"; }}
              onMouseLeave={e => { e.currentTarget.style.backgroundColor = "transparent"; e.currentTarget.style.color = "#FF6B4A"; }}>
              <Trash2 size={14} />
              Delete Account
            </button>
          </div>
        </div>
        </>)}
      </div>

      {/* Delete account modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 flex items-center justify-center z-50 px-4" style={{ backgroundColor: "rgba(0,0,0,0.7)" }}>
          <div className="rounded-2xl p-6 w-full max-w-md border" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ backgroundColor: "#FF6B4A20" }}>
                <Trash2 size={18} style={{ color: "#FF6B4A" }} />
              </div>
              <h3 className="text-lg font-bold" style={{ color: "var(--text)" }}>Delete your account?</h3>
            </div>
            <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
              This permanently deletes your account, {stats.total} project{stats.total === 1 ? "" : "s"}, and all
              uploaded audio. There is no way to recover it.
            </p>
            <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>
              Type <span className="font-bold" style={{ color: "#FF6B4A" }}>DELETE</span> to confirm:
            </p>
            <input
              type="text" value={confirmText} onChange={e => setConfirmText(e.target.value)}
              placeholder="DELETE"
              className="w-full rounded-lg px-3 py-2.5 text-sm focus:outline-none border transition mb-5"
              style={{ backgroundColor: inputBg, borderColor: "var(--border)", color: "var(--text)" }}
              onFocus={e => (e.currentTarget.style.borderColor = "#FF6B4A")}
              onBlur={e => (e.currentTarget.style.borderColor = "var(--border)")}
            />
            <div className="flex gap-3">
              <button onClick={() => setShowDeleteModal(false)} disabled={deleting}
                className="flex-1 py-2.5 rounded-lg border text-sm transition"
                style={{ borderColor: "var(--border)", color: "var(--text)" }}>Cancel</button>
              <button onClick={handleDeleteAccount} disabled={deleting || confirmText !== "DELETE"}
                className="flex-1 py-2.5 rounded-lg font-semibold text-sm disabled:opacity-40"
                style={{ backgroundColor: "#FF6B4A", color: "#000" }}>
                {deleting ? "Deleting..." : "Delete Forever"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}