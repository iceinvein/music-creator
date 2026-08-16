import {
  AudioLines,
  CirclePlus,
  Cpu,
  Library,
  Menu,
  Pause,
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ConversationList } from "@/features/conversations/conversation-list";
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

function SignalRibbon() {
  return (
    <svg
      className="signal-ribbon"
      viewBox="0 0 640 36"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        className="signal-ribbon__shadow"
        d="M0 18 C22 18 24 8 40 8 S59 27 76 27 98 13 114 13 134 23 151 23 174 4 192 4 210 31 228 31 251 12 269 12 289 25 307 25 330 7 349 7 368 29 387 29 410 15 430 15 451 22 470 22 491 5 511 5 531 30 550 30 572 12 591 12 615 18 640 18"
      />
      <path
        className="signal-ribbon__line"
        d="M0 18 C22 18 24 8 40 8 S59 27 76 27 98 13 114 13 134 23 151 23 174 4 192 4 210 31 228 31 251 12 269 12 289 25 307 25 330 7 349 7 368 29 387 29 410 15 430 15 451 22 470 22 491 5 511 5 531 30 550 30 572 12 591 12 615 18 640 18"
      />
    </svg>
  );
}

function GlobalPlayer() {
  return (
    <section className="global-player" aria-label="Now playing">
      <div className="player-track">
        <div className="player-track__art" aria-hidden="true">
          <AudioLines size={18} />
        </div>
        <div className="player-track__copy">
          <span>Nothing playing</span>
          <small>Your generated tracks stay ready here</small>
        </div>
      </div>
      <Tooltip>
        <TooltipTrigger className="player-control" aria-label="Play" disabled>
          <Pause size={16} fill="currentColor" />
        </TooltipTrigger>
        <TooltipContent>Choose a track to play</TooltipContent>
      </Tooltip>
      <div className="player-signal">
        <SignalRibbon />
        <span className="timecode">0:00</span>
      </div>
    </section>
  );
}

export function AppShell() {
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);

  return (
    <div className="app-shell">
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

      <main className="workspace-content">
        <Outlet />
      </main>

      <GlobalPlayer />
    </div>
  );
}
