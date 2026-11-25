import { useEffect, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/Sidebar";
import { ChatPane } from "@/components/ChatPane";
import { TerminalDrawer } from "@/components/TerminalDrawer";
import { chat, projects, tasks } from "@/mock";

export default function App() {
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>("t2");
  const [terminalOpen, setTerminalOpen] = useState(true);
  const terminalRef = usePanelRef();

  const task = tasks.find((t) => t.id === selectedTaskId) ?? null;

  const toggleTerminal = () => {
    const panel = terminalRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
  };

  // ⌘J toggles the terminal drawer, like VS Code.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggleTerminal();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <TooltipProvider>
      <div className="h-screen w-screen overflow-hidden bg-background text-foreground">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel
            defaultSize={260}
            minSize={200}
            maxSize={420}
            groupResizeBehavior="preserve-pixel-size"
          >
            <Sidebar
              projects={projects}
              tasks={tasks}
              selectedTaskId={selectedTaskId}
              onSelectTask={setSelectedTaskId}
            />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel minSize={400}>
            <ResizablePanelGroup orientation="vertical">
              <ResizablePanel minSize={200}>
                <ChatPane
                  task={task}
                  items={task ? (chat[task.id] ?? []) : []}
                  terminalOpen={terminalOpen}
                  onToggleTerminal={toggleTerminal}
                />
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel
                panelRef={terminalRef}
                defaultSize="35"
                minSize={120}
                collapsible
                collapsedSize={0}
                onResize={() => setTerminalOpen(!terminalRef.current?.isCollapsed())}
              >
                <TerminalDrawer task={task} />
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </TooltipProvider>
  );
}
