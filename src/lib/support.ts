// Support chats — shared types and labels (client + server).
export type SupportStatus = "open" | "in_progress" | "resolved" | "closed";
export type SupportCategory = "technical" | "billing" | "account" | "feedback" | "other";
export type SupportMessage = { id: string; ticket_id: string; from_admin: boolean; body: string; created_at: string; author?: string | null };
export type SupportTicket = {
  id: string; user_id: string; email: string | null; category: SupportCategory; subject: string; status: SupportStatus;
  created_at: string; last_message_at: string; user_unread: number; admin_unread: number;
  name?: string | null; plan?: string | null; messages?: SupportMessage[]; lastText?: string | null; lastFromAdmin?: boolean;
};
export const STATUS: Record<SupportStatus, { label: string; color: string }> = {
  open: { label: "Open", color: "#00B7FF" },
  in_progress: { label: "In progress", color: "#F0A500" },
  resolved: { label: "Resolved", color: "#2DD4BF" },
  closed: { label: "Closed", color: "#9CA3AF" },
};
export const CATEGORY_LABEL: Record<SupportCategory, string> = {
  technical: "Technical issue", billing: "Billing", account: "Account", feedback: "Feedback", other: "Other",
};
export const CATEGORIES = Object.keys(CATEGORY_LABEL) as SupportCategory[];
