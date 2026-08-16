import { Cpu } from "lucide-react";
import { EmptyState } from "@/components/empty-state";

export function ModelsPage() {
  return (
    <div className="page-frame">
      <header className="page-header">
        <div>
          <p className="eyebrow">Local inference</p>
          <h1>Models</h1>
        </div>
      </header>
      <EmptyState
        eyebrow="Setup required"
        title="Choose the sound engine for this machine."
        description="Install and benchmark a local music model."
        icon={Cpu}
      />
    </div>
  );
}
