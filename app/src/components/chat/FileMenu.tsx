import { useContext, type ReactNode } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { ImageTaskContext } from "@/components/chat/ReplyImage";
import { daemon } from "@/lib/daemon";
import { parseFileLink } from "@/lib/docLinks";
import { useOpenLink } from "@/lib/links";

/**
 * Where a linked file is on this Mac: a relative path (`app/src/App.tsx`) is looked for in
 * the task's folder and its repos, as its side panel tab does; ~/ and absolute paths as they are.
 */
export async function resolveLinkedPath(taskId: string | null, path: string): Promise<string> {
  if (path.startsWith("/")) return path;
  if (!taskId) throw new Error("Not in a task");
  return (await daemon.readLinkedFile(taskId, path)).path;
}

/** Right-click on a file a chat links or names: open it in the side panel, show it in Finder, copy its path. */
export function FileMenu({ link, children }: { link: string; children: ReactNode }) {
  const taskId = useContext(ImageTaskContext);
  const openLink = useOpenLink();
  const { path } = parseFileLink(link);
  const reveal = () => void resolveLinkedPath(taskId, path).then((full) => revealItemInDir(full)).catch(() => {});
  const copy = () =>
    void resolveLinkedPath(taskId, path)
      .catch(() => path)
      .then((full) => navigator.clipboard.writeText(full));
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => openLink(link)}>Open in the side panel</ContextMenuItem>
        <ContextMenuItem onSelect={reveal}>Show in Finder</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={copy}>Copy path</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
