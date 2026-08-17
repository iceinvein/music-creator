import {
  CirclePlus,
  Cpu,
  Library,
  Menu,
  Settings,
  Sparkles,
} from "lucide-react";
import { useState, type ComponentType } from "react";
import { NavLink, Outlet } from "react-router";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { ConversationList } from "@/features/conversations/conversation-list";
import { GlobalPlayer } from "@/features/player/global-player";
import { cn } from "@/lib/utils";

interface NavigationItem {
  label: string;
  href: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
  end?: boolean;
}

const primaryNavigation: NavigationItem[] = [
  { label: "New track", href: "/", icon: CirclePlus, end: true },
  { label: "Catalogue", href: "/catalogue", icon: Library },
];

const utilityNavigation: NavigationItem[] = [
  { label: "Models", href: "/models", icon: Cpu },
  { label: "Settings", href: "/settings", icon: Settings },
];

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const renderItems = (items: NavigationItem[]) =>
    items.map(({ label, href, icon: Icon, end }) => (
      <NavLink
        key={href}
        to={href}
        {...(end === undefined ? {} : { end })}
        {...(onNavigate === undefined ? {} : { onClick: onNavigate })}
        className={({ isActive }) => cn("rail-link", isActive && "is-active")}
      >
        <Icon size={16} strokeWidth={1.8} />
        <span>{label}</span>
      </NavLink>
    ));

  return (
    <nav className="rail-navigation" aria-label="Workspace">
      <div className="rail-navigation__group">
        {renderItems(primaryNavigation)}
      </div>
      <div className="rail-navigation__rule" />
      <div className="rail-navigation__group">
        <p className="rail-navigation__label">Workspace</p>
        {renderItems(utilityNavigation)}
      </div>
      <div className="rail-navigation__rule" />
      <div className="recent-conversations">
        <p className="rail-navigation__label">Recent</p>
        <ConversationList
          {...(onNavigate === undefined ? {} : { onNavigate })}
        />
      </div>
    </nav>
  );
}

function Brand() {
  return (
    <NavLink to="/" className="brand" aria-label="Music Creator home">
      <span className="brand__mark" aria-hidden="true">
        <Sparkles size={15} strokeWidth={1.8} />
      </span>
      <span>Music Creator</span>
    </NavLink>
  );
}

export function AppShell() {
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#workspace-content">
        Skip to workspace
      </a>
      <aside className="studio-rail">
        <Brand />
        <Navigation />
        <div className="local-status">
          <span className="local-status__light" />
          <span>Local session</span>
        </div>
      </aside>

      <header className="mobile-header">
        <Brand />
        <Sheet
          open={mobileNavigationOpen}
          onOpenChange={setMobileNavigationOpen}
        >
          <SheetTrigger className="mobile-menu" aria-label="Open navigation">
            <Menu size={19} />
          </SheetTrigger>
          <SheetContent side="left" className="mobile-sheet">
            <SheetHeader>
              <SheetTitle>Music Creator</SheetTitle>
              <SheetDescription>Local studio workspace</SheetDescription>
            </SheetHeader>
            <Navigation onNavigate={() => setMobileNavigationOpen(false)} />
          </SheetContent>
        </Sheet>
      </header>

      <main id="workspace-content" className="workspace-content" tabIndex={-1}>
        <Outlet />
      </main>

      <GlobalPlayer />
    </div>
  );
}
