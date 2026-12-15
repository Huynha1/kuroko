// xterm.js answers the questions a program asks the terminal ("which terminal are you?",
// "do you support synchronised output?") by typing the answers back in. tmux asks them
// when it attaches, and when its answers come back after it has stopped waiting (the app
// busy opening a task), it takes them for keys and types them into the pane:
// "1;2c0;276;0c2026;2$y" piling up at the shell prompt, once per attach. tmux answers the
// programs in its panes itself, so these never need to reach it.

/** Device attributes (primary `ESC[?…c`, secondary `ESC[>…c`), mode reports (`ESC[?…;…$y`),
 *  and the version report (`ESC P >| … ESC \`). */
const REPLIES = /\x1b\[[?>][\d;]*c|\x1b\[\??[\d;]*\$y|\x1bP>\|[^\x1b]*\x1b\\/g;

/** What xterm sends the pane, without its answers to terminal questions (keys are left alone). */
export function withoutTerminalReplies(data: string): string {
  return data.includes("\x1b") ? data.replace(REPLIES, "") : data;
}
