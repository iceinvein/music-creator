import { HardDrive } from "lucide-react";
import { EmptyState } from "@/components/empty-state";

export function SettingsPage() {
  return (
    <div className="page-frame">
      <header className="page-header">
        <div>
          <p className="eyebrow">Local workspace</p>
          <h1>Settings</h1>
        </div>
      </header>
      <EmptyState
        eyebrow="Storage"
        title="Your music stays on this Mac."
        description="Current local data directory: ./data"
        icon={HardDrive}
      />
    </div>
  );
}
