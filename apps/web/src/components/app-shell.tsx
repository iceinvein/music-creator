import {
  CirclePlus,
  Cpu,
  Library,
  Menu,
  Settings,
  Sparkles,
} from "lucide-react";
import {
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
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

const sidebarWidth = {
  default: 272,
  min: 200,
  max: 360,
  storageKey: "music-creator.sidebar-width",
} as const;

function clampSidebarWidth(width: number): number {
  return Math.min(sidebarWidth.max, Math.max(sidebarWidth.min, width));
}

function storedSidebarWidth(): number {
  if (typeof window === "undefined") return sidebarWidth.default;
  try {
    const storedWidth = Number(window.localStorage.getItem(sidebarWidth.storageKey));
    return Number.isFinite(storedWidth) && storedWidth > 0
      ? clampSidebarWidth(storedWidth)
      : sidebarWidth.default;
  } catch {
    return sidebarWidth.default;
  }
}

function persistSidebarWidth(width: number): void {
  try {
    window.localStorage.setItem(sidebarWidth.storageKey, String(width));
  } catch {
    // The sidebar remains adjustable when browser storage is unavailable.
  }
}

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
  const [railWidth, setRailWidth] = useState(storedSidebarWidth);
  const [railResizing, setRailResizing] = useState(false);
  const railWidthRef = useRef(railWidth);
  const resizeOrigin = useRef<{ pointerX: number; width: number } | null>(null);

  const updateRailWidth = (width: number, persist = false) => {
    const nextWidth = clampSidebarWidth(Math.round(width));
    railWidthRef.current = nextWidth;
    setRailWidth(nextWidth);
    if (persist) persistSidebarWidth(nextWidth);
  };

  const beginRailResize = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeOrigin.current = {
      pointerX: event.clientX,
      width: railWidthRef.current,
    };
    setRailResizing(true);
  };

  const moveRailResize = (event: PointerEvent<HTMLDivElement>) => {
    const origin = resizeOrigin.current;
    if (!origin) return;
    updateRailWidth(origin.width + event.clientX - origin.pointerX);
  };

  const finishRailResize = (event: PointerEvent<HTMLDivElement>) => {
    if (!resizeOrigin.current) return;
    resizeOrigin.current = null;
    setRailResizing(false);
    persistSidebarWidth(railWidthRef.current);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const resizeRailWithKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 24 : 8;
    let nextWidth: number | undefined;
    if (event.key === "ArrowLeft") nextWidth = railWidthRef.current - step;
    if (event.key === "ArrowRight") nextWidth = railWidthRef.current + step;
    if (event.key === "Home") nextWidth = sidebarWidth.min;
    if (event.key === "End") nextWidth = sidebarWidth.max;
    if (nextWidth === undefined) return;
    event.preventDefault();
    updateRailWidth(nextWidth, true);
  };

  return (
    <div
      className={cn("app-shell", railResizing && "is-resizing-rail")}
      style={{ "--studio-rail-width": `${railWidth}px` } as CSSProperties}
    >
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
        <div
          className="studio-rail__resize-handle"
          role="separator"
          aria-label="Resize sidebar"
          aria-controls="workspace-content"
          aria-orientation="vertical"
          aria-valuemin={sidebarWidth.min}
          aria-valuemax={sidebarWidth.max}
          aria-valuenow={railWidth}
          aria-valuetext={`${railWidth} pixels wide`}
          tabIndex={0}
          onDoubleClick={() => updateRailWidth(sidebarWidth.default, true)}
          onKeyDown={resizeRailWithKeyboard}
          onPointerDown={beginRailResize}
          onPointerMove={moveRailResize}
          onPointerUp={finishRailResize}
          onPointerCancel={finishRailResize}
        />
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
