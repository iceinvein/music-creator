import { Library, Plus } from "lucide-react";
import { Link } from "react-router";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

export function CataloguePage() {
  return (
    <div className="page-frame">
      <header className="page-header">
        <div>
          <p className="eyebrow">Library</p>
          <h1>Catalogue</h1>
        </div>
      </header>
      <EmptyState
        eyebrow="No tracks yet"
        title="Your local catalogue starts with one idea."
        description="Generated tracks will appear here."
        icon={Library}
        action={
          <Button nativeButton={false} render={<Link to="/" />}>
            <Plus size={15} /> New track
          </Button>
        }
      />
    </div>
  );
}
