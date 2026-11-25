import { FolderGit2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { StatusDot } from "@/components/StatusBadge";
import { cn } from "@/lib/utils";
import type { Project, Task } from "@/types";

interface Props {
  projects: Project[];
  tasks: Task[];
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
}

export function Sidebar({ projects, tasks, selectedTaskId, onSelectTask }: Props) {
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-11 items-center justify-between border-b px-3">
        <span className="text-sm font-semibold">Agent Orchestrator</span>
        <Button variant="ghost" size="icon" className="size-7" title="New task (coming in Phase 2)" disabled>
          <Plus className="size-4" />
        </Button>
      </div>

      <ScrollArea className="flex-1">
        <div className="space-y-4 p-2">
          {projects.map((project) => (
            <section key={project.id}>
              <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-muted-foreground">
                <FolderGit2 className="size-3.5" />
                {project.name}
              </div>
              <ul className="mt-0.5 space-y-0.5">
                {tasks
                  .filter((t) => t.projectId === project.id)
                  .map((task) => (
                    <li key={task.id}>
                      <button
                        onClick={() => onSelectTask(task.id)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-sidebar-accent",
                          selectedTaskId === task.id && "bg-sidebar-accent text-sidebar-accent-foreground",
                        )}
                      >
                        <StatusDot status={task.status} />
                        <span className={cn("flex-1 truncate", task.unread && "font-semibold")}>{task.title}</span>
                        {task.unread && <span className="size-1.5 rounded-full bg-primary" />}
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
