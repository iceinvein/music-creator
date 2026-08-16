import type { LucideIcon } from "lucide-react";

interface EmptyStateProps {
  eyebrow: string;
  title: string;
  description: string;
  icon: LucideIcon;
  action?: React.ReactNode;
}

export function EmptyState({
  eyebrow,
  title,
  description,
  icon: Icon,
  action,
}: EmptyStateProps) {
  return (
    <section className="empty-state">
      <div className="empty-state__mark" aria-hidden="true">
        <Icon size={18} strokeWidth={1.7} />
      </div>
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      <p className="empty-state__description">{description}</p>
      {action ? <div className="empty-state__action">{action}</div> : null}
    </section>
  );
}
