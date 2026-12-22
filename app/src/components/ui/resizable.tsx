import { cn } from "@/lib/utils"
import * as ResizablePrimitive from "react-resizable-panels"

// Dividers are easy to grab: the pointer counts as on one within 10 px either side of the line
// (16 on a touch screen), not the library's default of 5. Next to a browser page only the app's
// side works (the page is a native view above the app), so the wider zone matters most there.
// The handle itself is as wide as the zone (its ::before), so nothing beside it takes the press:
// a scrollbar there did, and the drag never started. (The chat keeps its scrollbar clear of it.)
const GRAB = { fine: 20, coarse: 32 }

function ResizablePanelGroup({
  className,
  ...props
}: ResizablePrimitive.GroupProps) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      resizeTargetMinimumSize={GRAB}
      className={cn(
        "flex h-full w-full aria-[orientation=vertical]:flex-col",
        className
      )}
      {...props}
    />
  )
}

function ResizablePanel({ ...props }: ResizablePrimitive.PanelProps) {
  return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} />
}

function ResizableHandle({
  withHandle,
  className,
  ...props
}: ResizablePrimitive.SeparatorProps & {
  withHandle?: boolean
}) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      className={cn(
        "relative z-30 flex w-px items-center justify-center bg-border ring-offset-background before:absolute before:inset-y-0 before:-inset-x-2.5 before:content-[''] aria-[orientation=horizontal]:before:-inset-y-2.5 aria-[orientation=horizontal]:before:inset-x-0 after:absolute after:inset-y-0 after:left-1/2 after:w-[3px] after:-translate-x-1/2 after:rounded-full after:transition-colors after:duration-700 data-[separator=hover]:after:bg-sky-500/50 data-[separator=hover]:after:duration-150 data-[separator=active]:after:bg-sky-500 data-[separator=active]:after:duration-150 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:h-[3px] aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 [&[aria-orientation=horizontal]>div]:rotate-90",
        className
      )}
      {...props}
    >
      {withHandle && (
        <div className="z-10 flex h-6 w-1 shrink-0 rounded-lg bg-border" />
      )}
    </ResizablePrimitive.Separator>
  )
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup }
