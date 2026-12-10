// src/components/common/ResponsiveSheet.tsx
// Responsive overlay for CityMap district details & map layer controls.
//
// Mobile (< 768px): renders a bottom Sheet (drawer) — easy to tap with a thumb.
// Desktop (>= 768px): renders a centered Dialog modal.
//
// Built exclusively on existing, free-tier primitives:
//   - src/components/ui/sheet.tsx  (@radix-ui/react-dialog based)
//   - src/components/ui/dialog.tsx (@radix-ui/react-dialog based)
//   - src/hooks/use-mobile.tsx     (window.matchMedia, jsdom-safe)
//
// No `vaul` install is required because `vaul` (^0.9.9) plus the Radix
// Sheet/Dialog primitives are already present in package.json. No external
// API keys or paid providers are used — $0/month.
import * as React from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export interface ResponsiveSheetProps {
  /** Controlled open state */
  open?: boolean;
  /** Uncontrolled initial open state */
  defaultOpen?: boolean;
  /** Open-state change callback */
  onOpenChange?: (open: boolean) => void;
  /** Sheet/Dialog body content */
  children: React.ReactNode;
  /** Optional trigger element (wrapped in SheetTrigger/DialogTrigger via asChild) */
  trigger?: React.ReactNode;
  /** Accessible title (always rendered when open) */
  title?: string;
  /** Accessible description (always rendered when open) */
  description?: string;
  /** Mobile sheet slide-in side */
  mobileSide?: "bottom" | "top" | "left" | "right";
  className?: string;
  contentClassName?: string;
}

export function ResponsiveSheet({
  open,
  defaultOpen,
  onOpenChange,
  children,
  trigger,
  title,
  description,
  mobileSide = "bottom",
  className,
  contentClassName,
}: ResponsiveSheetProps) {
  const isMobile = useIsMobile();

  const commonSheetProps = {
    open,
    defaultOpen,
    onOpenChange,
    className,
  };

  const sheetContent = (
    <SheetContent side={mobileSide} className={cn("w-full sm:max-w-md", contentClassName)}>
      {title || description ? (
        <SheetHeader className="space-y-1">
          {title && <SheetTitle>{title}</SheetTitle>}
          {description && <SheetDescription>{description}</SheetDescription>}
        </SheetHeader>
      ) : null}
      {children}
    </SheetContent>
  );

  const dialogContent = (
    <DialogContent className={cn("w-full max-w-md", contentClassName)}>
      <DialogHeader className="space-y-1">
        {title && <DialogTitle>{title}</DialogTitle>}
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      {children}
    </DialogContent>
  );

  const renderTrigger = (node: React.ReactNode) => React.Children.only(node);

  return (
    <>
      {isMobile ? (
        <Sheet {...commonSheetProps}>
          {trigger ? (
            <SheetTrigger asChild>{renderTrigger(trigger)}</SheetTrigger>
          ) : null}
          {sheetContent}
        </Sheet>
      ) : (
        <Dialog {...commonSheetProps}>
          {trigger ? (
            <DialogTrigger asChild>{renderTrigger(trigger)}</DialogTrigger>
          ) : null}
          {dialogContent}
        </Dialog>
      )}
    </>
  );
}
