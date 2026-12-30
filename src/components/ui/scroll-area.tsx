"use client";

import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import { cn } from "@/lib/utils";

export const ScrollArea = (props: ScrollAreaPrimitive.Root.Props) => {
  const { className, children, ...rest } = props;

  return (
    <ScrollAreaPrimitive.Root
      className={cn("relative flex flex-col", className)}
      data-slot="scroll-area"
      {...rest}
    >
      <ScrollAreaPrimitive.Viewport
        className="not-data-scope:outline-none not-data-scope:transition-[color,box-shadow] not-data-scope:focus-visible:outline-1 not-data-scope:focus-visible:ring-[3px] not-data-scope:focus-visible:ring-ring/50 size-full min-h-0 rounded-[inherit] outline-none transition-[color,box-shadow] focus-visible:outline-1 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        data-slot="scroll-area-viewport"
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
};

export const ScrollBar = (props: ScrollAreaPrimitive.Scrollbar.Props) => {
  const { className, orientation = "vertical", ...rest } = props;

  return (
    <ScrollAreaPrimitive.Scrollbar
      className={cn(
        "data-horizontal:h-2.5 data-horizontal:flex-col data-horizontal:border-t data-horizontal:border-t-transparent data-vertical:h-full data-vertical:w-2.5 data-vertical:border-s data-vertical:border-s-transparent flex touch-none select-none p-px transition-colors",
        className
      )}
      data-orientation={orientation}
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      {...rest}
    >
      <ScrollAreaPrimitive.Thumb
        className="rounded-full not-data-scope:bg-border relative flex-1 bg-border"
        data-slot="scroll-area-thumb"
      />
    </ScrollAreaPrimitive.Scrollbar>
  );
};
