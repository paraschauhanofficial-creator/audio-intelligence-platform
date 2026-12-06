// small "v1.0" chip shown next to an engine's name — numbers live in src/lib/versions.ts
import { vLabel, type EngineId } from "@/lib/versions";

export default function VersionTag({ id, color, className = "" }: { id: EngineId; color?: string; className?: string }) {
  const v = vLabel(id);
  if (!v) return null;
  return (
    <span className={`inline-flex items-center align-middle font-mono font-semibold text-[10.5px] leading-none px-1.5 py-[3px] rounded-md border tracking-normal normal-case ${className}`}
      title={`${v} — minor updates add 0.1, major updates add 1.0`}
      style={{ color: color ?? "var(--text-muted)", borderColor: color ? `${color}55` : "var(--border)", background: color ? `${color}12` : "transparent" }}>
      {v}
    </span>
  );
}
