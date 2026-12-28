# Changelog

Every release of Kuroko, newest first. Versions follow [semantic versioning](https://semver.org):
**major** for changes that break how you use it, **minor** for new features,
**patch** for fixes. Add each change under **Unreleased** as you make it;
`node scripts/version.mjs <version>` turns that section into the release's notes.
Start each entry with a short **bold headline.** Kuroko's What's new shows just the headlines; the
full entries are the GitHub release notes.

## Unreleased

## v0.1.70 (2026-12-29)

- **Open a task in its own window.** Right-click a task in the sidebar and choose Open in new window: its chat, terminals and side panel, without the sidebar, say for a second screen. Several tasks can have one. The sidebar marks them, and clicking one brings its window forward and lights up its edge. Close the window (there, with the ✕ on its row in the sidebar, or with Move back to this window) and the task is back in the main one, with your unsent text and side chats; its agent carries on throughout. Windows come back where they were after a restart.

- **Work on two chats at once.** With a task open, right-click another in the sidebar and choose Open to the side. Both chats show next to each other, each with its own terminals; drag the divider to resize, or double-click it for half and half. Both tasks have an icon in the sidebar showing which side they're on. Shortcuts go to the chat you're in, and picking another task in the sidebar replaces that one. Opening a side panel covers the other chat, which shrinks to a strip showing its name and whether it's working, has replied or needs you; click it to bring the chat back. The split is remembered after a restart.

- **Typing goes to the chat when you switch tasks.** A task with a blank browser tab in its closed side panel took the keyboard for that hidden tab's address bar, so what you typed didn't appear in the chat.

## v0.1.68 (2026-12-28)

- **Agents no longer stop when Claude Code can't be started for a moment.** While Claude Code was being updated, a routine check of your plan limits could end Kuroko's background process and every running agent with it, again and again until the update was done.

- **Less battery used while open.** Kuroko redrew its window non-stop just to time itself, and the moving "Working…" text took more work than everything else on screen.

- **Zoom in on images.** Click a picture to open it, then pinch, ⌘-scroll, press + and −, or click it to zoom. Drag or scroll to move around. It's the same for every picture in a chat, and pictures you pasted into a side chat now open too.

- **Shortcuts no longer reach behind an open picture.** ⌘W closed the tab behind it and ⌘⌫ asked to delete the task. ⌘W now closes the picture.

- **See the images Claude looks at.** A step where Claude read a screenshot, or a tool sent one back, now shows it as a thumbnail when you open the step. Click it to see it full size. Steps with images have a small picture icon, and it works in older chats too.

- **The left sidebar opens and closes more smoothly.** It takes its full width in one step and fades in, and it closes at once. It also stays loaded while hidden, so it keeps its place and its titles don't blink. Before, everything beside it was laid out again on every frame.

## v0.1.67 (2026-12-23)

- **Settings opens in one go over a web page.** It showed for a moment, vanished, then faded in again. Dialogs and menus did the same.

- **A new split only offers what isn't open yet.** Ticket, Pull request, Spotify, Agents and others that can only be open once are left out of New when they already have a tab.

- **Changing a setting no longer stops background work.** Changing the compacting point, a gateway or an MCP server ended an idle chat's subagents and dev servers. Those chats now pick the change up afterwards.

- **Messaging a completed task brings its files back first.** The task reopened but its working copies didn't, so Claude started in an empty folder.

- **Every repo in a task gets the same branch name.** When Claude named the branch itself, a second repo got a different, made-up name.

- **Tabs drag straight down into a split.** A drag only started after some sideways movement.

- **The split survives opening what's already in it.** A shortcut or link to the tab in the second half closed the split; the halves now swap.

- **Chats no longer miss a message that arrives while loading.** It stayed missing until the next one came.

- **Fixes for tasks:** a completed task can move to another project, one unreadable repo no longer stops other tasks getting branches, a folder called .env no longer stops a task being made, and cancelling a delete keeps the task's linked pull requests.

- **Fixes for the side panel:** ⌘⇧T no longer opens a second copy of a tab, closing a tab keeps full screen, and Changes shows file names with accents.

- **Stopping Claude mid-check no longer leaves an approval waiting.** And looking through a repo from its top folder no longer asks first.

## v0.1.66 (2026-12-23)

- **The sidebar's animation is back.** The last version's new slide didn't show when hiding or showing the sidebar, so it opens and closes as it did before.

- **Removed the Smoother animations setting.** Kuroko draws at the usual rate again, whatever it was set to.

- **Web pages no longer flash over Settings.** Opening Settings, a dialog or a menu over a web page showed the page on top for a moment. It now waits until the page has stepped aside, at most a quarter of a second.

- **Side by side tabs each have their own top row.** In a split beside, the tab bar ran across both halves, over the right one's header. It now stops at the divider, and the panel's buttons sit at the right half's corner.

- **Drag a split tab back to fill the panel.** Drag the second half's header (or its tab) onto the main half: the split closes and that tab takes the whole panel.

- **Split below and Split beside are their own buttons.** At the top of the side panel, in place of the menu. The lit one closes the split; the other moves it.

## v0.1.65 (2026-12-23)

- **The Spotify queue opens inside the player.** In the small player it unfolds under the buttons; with the large cover it lies over the picture, which shows through. Either way it's as wide as your sidebar.

- **Drag a side panel tab to split it.** Drag any tab down over the panel: drop it low to split below, or on the right to split beside. The split button and a tab's right-click menu offer both too. A panel has one split at a time, so choosing the other way moves it.

- **Dividers stay visible beside web pages.** The blue line could disappear under the page, above all while dragging.

- **The git bar has room when it wraps.** With a narrow chat, its second line (the checks, say) sat too close to the first.

- **No half-hidden blue outline around Spotify.** Clicking its tab flashed one that the page mostly covered. Other web pages already went without.

- **"Copied" shows when you click code to copy it.** It appears by the pointer for a moment, along with the blue edge, and says so if copying failed.

- **The sidebar slides smoothly.** Hiding or showing it laid out the whole window again on every frame, and drew the open task again too. Now it does that once and slides. It also comes back at the width you left it; it could shrink a little each time.

- **Up to 120 frames a second.** A setting for MacBook Pro screens and fast monitors: Settings → Appearance → Smoother animations. It shows the rate it's really drawing at.

- **Pick the Spotify player's colour.** Spotify green, Kuroko blue or white, in Settings → Spotify.

## v0.1.64 (2026-12-22)

- **See what's coming up on Spotify.** A queue button on the player lists the songs you queued, then what plays after them. It's for looking only; change the queue on Spotify's page.

- **Dividers resize every time.** A drag could stop as soon as it began, or not start when you pressed beside the line or on the chat's scrollbar. The scrollbar now sits clear of the divider.

- **Jump around in a song.** Click or drag along the Spotify player's bar; it jumps when you let go. Not during ads, which Spotify doesn't allow.

- **Larger cover in the small Spotify player.**

- **See when your budget runs out.** When you're ahead of pace, Settings → Usage says when the Portkey budget, or a Claude limit, runs out at this rate. It used to show only on hover.

- **Leave files out of the git bar.** Files that aren't your work, like ones a dev server writes when it starts, kept the bar saying "Commit and push". Open the bar and choose Leave out (or Leave all out): they're no longer counted, in any task of that repo, and Claude is told to keep them out of commits. Put them back any time.

- **The pull request always shows in the git bar.** Its number and checks used to disappear while there was something to commit, push or rebase.

- **The git bar's branch name opens its pull request.** It opens in the side panel's Pull request tab, like the number beside it; with no pull request yet, the branch opens on GitHub. In a task with several repos, the tab shows the pull request you clicked.

- **Click code to copy it.** Anything a reply writes as `code` (a name, a command, a password) copies with a click. A web address opens with ⌘-click. File paths still open the file.

- **Rebase branch.** A pull request's Update branch button now rebases onto the latest base, as GitHub's does, instead of adding a merge commit. The task's own copy follows, when it has nothing unpushed or uncommitted.

- **Wide tables show there's more.** A table that scrolls sideways fades at the edge with more past it, and its scrollbar is thin, so there's no blank strip under the last row. Pull request comments also have more room between them.

- **Tidier bot comments on pull requests.** Icons and badges sit in the line with their text, at their own size, instead of each taking a line. Line breaks show as GitHub shows them, and `[!WARNING]`-style notes are coloured boxes.

## v0.1.63 (2026-12-22)

- **Spotify player reacts at once.** Playing or pausing with the keyboard's media keys, Control Centre or Spotify itself shows in the sidebar straight away, not up to a second later.

- **Spotify player grows and shrinks smoothly.** Expanding or collapsing it animates the cover and the player's height.

- **Spotify fits its panel.** Spotify's page won't lay itself out narrower than 800 px, so in a side panel its right side was cut off and resizing seemed to do nothing. It now zooms out until all of it fits, and follows as you resize.

- **Larger text in the Spotify player.** The track, artist and times are each a step bigger.

- **Browser pages resize live.** Dragging a divider next to a browser page now re-lays out the page as you go, instead of stretching a picture of it until you let go.

- **Up next in the Spotify player.** For a song's last 15 seconds, the player shows the next song in place of the artist. Settings → Spotify turns it off.

- **Hide the cover art hides it completely.** The Spotify player no longer puts a Spotify logo where the cover was.

- **Simpler Spotify tab.** Its address is shown but locked, and the phone view, favourite and open-in-browser buttons are gone. Back, forward and reload stay.

- **Lighter play button.** The Spotify player's play / pause is no longer a solid white disc: a plain icon in the small player, and see-through dark glass over the cover.

- **Spotify player shows the right time.** On tracks with a looping background video, the sidebar player could time the video (a few seconds, over and over) instead of the song. It now uses the time in Spotify's own player bar, and play / pause goes by the song itself, so it no longer shows Play while music is playing.

## v0.1.62 (2026-12-22)

- **Epic, reporter and acceptance criteria with Atlassian sign-in.** Signed in with Atlassian, Jira sends a ticket's custom fields as one bundle, by name. Kuroko now looks there for the epic ("Epic Link" or "Parent"), the reporter and the acceptance criteria when the usual fields are missing. daemon.log lists the bundle's field names (names only).

- **Checks list opens and closes smoothly.** It grows from the first few checks to the full list (which scrolls) and shrinks back. A "Hide checks" bar at its bottom folds it, and the "Scroll for more" line is gone.

- **Shorter What's new.** Settings → About lists each change as one short line (its headline, or for older versions its first sentence), with a link to the full notes on GitHub.

- **Pick pace days on the chart.** On a weekly Portkey budget, the day names under the "Each day" chart are the switches. The days that count are underlined, and a click counts or skips one. A line above it says what's counted, with a weekdays-only / every-day switch. A monthly budget keeps the small picker.

- **GitHub formatting in pull request comments.** A pull request's description and comments show HTML the way GitHub does. Bot comments (approval lists in collapsible sections, code, tables) were showing as raw tags. Only safe tags are kept; scripts, styles and hidden notes are dropped.

- **Open a pull request's task, or link it to one.** On the Pull requests page, the open pull request shows its task above it:
  - **Open task** opens the task with the pull request beside its chat.
  - **Link to a task…** ties a pull request no task matches by branch to one of your open tasks, so it shows in that task's Pull request tab. A link made this way can be undone.

- **Merge button matches GitHub.** The Merge button matches GitHub's: purple "Merge…" once the pull request can merge, and "Merge when ready…" (outlined) while checks or reviews are still due, with merge-when-ready first in its menu and "Try to merge now" second.

- **Dividers fade out slowly.** A divider's blue line now fades out slowly when the pointer leaves it or a drag ends, instead of vanishing at once. It still lights up straight away.

- **Git bar opens the Pull request tab.** The git bar's pull request opens its Pull request tab in the side panel (checks, reviews, merge) instead of the page. An earlier branch's pull request still opens on GitHub. The opened bar no longer ends an open pull request's pill with "Open", which read like a button; Draft, Merged and Closed still show.

- **Address bar completion fixed.** A browser tab's address bar no longer loses its completion while you type. Typing the suggestion's next letter (say "git" towards a GitHub address) left the rest of the address unselected, so what you typed next went after it, and the box got muddled. The part you haven't typed now stays selected after every key.

- **No black flash under menus.** Opening a menu over a browser page (right-clicking a link, any of Kuroko's menus or dialogs) no longer flashes the page black. The page is now hidden only once its stand-in picture is on screen.

- **Spotify in Kuroko.**
  - **Spotify tab.** The new Spotify button at the bottom left (or Spotify in the side panel's + menu) opens Spotify in the task's side panel. Sign in once and it opens on your home page after that. It's one Spotify for the whole app: every task that has its tab open shows the same page, and it keeps playing while hidden or when you switch tasks.
  - **Links stay out of it.** Links to other sites open in a normal tab beside it, so the Spotify page never leaves Spotify.
  - **Sidebar player.** Once something plays, a player takes the button's place: cover, track, artist, time, previous, play/pause and next. Expand it to fill the sidebar's width with the cover, with the buttons over it on hover. Click it to open Spotify in the task you're in. Its ✕ stops the music and closes Spotify.
  - **Settings → Spotify** turns the feature off or hides the cover art.

## v0.1.61 (2026-12-22)

- A pull request now says whether it can be merged, from GitHub's own verdict: ready to merge (even when only optional checks haven't passed), can't merge yet and why (a required check failed or isn't through, or it needs an approving review), or still a draft. Checks the repo requires are tagged "required", and the Checks summary goes by those ("12/12 required passing · 3 optional not passing"), so optional checks no longer turn it amber or red. A repo that requires none shows it in grey. The Merge button's "not ready" warning and the git bar's badge use the same verdict.

- In a task's Pull request tab, Open on GitHub, a check's log and a line comment's link open in the side panel's browser, as Open in Jira does. On the Pull requests page they still open in your web browser.

- A pull request's Checks line is coloured by where things stand: red with a failure, amber while any check isn't through yet (running, needing approval, cancelled), green once all passed. It also counts skipped checks. Folded, it now shows the first few checks (failures and approvals first) with a "Show all N checks" line. Opened, a fade and "Scroll for more" show there are more below.

- Settings → Usage: choose which days the Portkey budget's pace counts, say weekdays only for a work budget. Skipped days don't count as time going by, so a quiet weekend no longer reads as "under pace" and Monday as "ahead", and "runs out around…" is projected over the days that count. Applies to the status line too. Remembered on this Mac.

- Hovering a task in the sidebar shows its full name (long names are cut short in the row), above its status, repos and branch.

- Settings → MCP servers: choose whether turning a server off (or on) applies to the task it's done in, all its chats (as before), or to every task, new ones too. In "All tasks" mode, each server has a switch in Settings, a chat's /mcp switches it everywhere, and each chat applies the list to its task when it starts. The chat's MCP dialog now says which of the two applies.

- Split the side panel to see two tabs at once, say the ticket above and Agents below. Use the new split button in the panel's toolbar, or right-click a tab → Open in split. The split pane has its own header: pick which tab it shows, put it beside instead of below (or back), or close the split. Drag the divider to resize; double-click it to share evenly. Clicking the split's tab in the tab bar swaps the panes. A new split sits beside when the panel is wider than tall, else below, and the split is remembered with the panel.

- Dragging a terminal onto the side panel now offers two places to drop: most of the panel opens it as a tab, as before, and its lower part (or right part, when the panel is wide) opens it in a split.

- Typing in a terminal after scrolling back, selecting text or searching no longer gets caught by tmux's copy mode (where letters are commands: "f" showed "(jump to forward)" and swallowed what was typed). The first key typed leaves copy mode, then goes to the shell.

- Paste images into a side chat (⌘V a screenshot or a copied image). They show above the box until sent, and in your question afterwards. They go to Claude with the question and, like the rest of a side chat, aren't saved. Up to 6 at a time; PNG, JPEG, GIF or WebP up to 5 MB each.

- A ticket's status menu is grouped the way boards usually are (To do, In progress, In review, Testing, Done) and is narrower, without the arrow on every move. A move to the status the ticket is already in shows ticked.

- A ticket's page shows who reported it. Its epic now also comes from the ticket's own read, which asks Jira for every field, so it shows on sites where the ticket list leaves the epic out. A row in the list picks up its epic once that ticket has been opened. daemon.log names the fields Jira returns for a ticket (names only).

- The git bar shows the pull request's checks beside its number: failing, needing approval, running, or passed. Hover to see which; click to open the Pull request tab with Checks open. While checks run, Kuroko re-checks every 30 seconds instead of every 2 minutes.

- Fix failing checks: when a GitHub Actions job on the task's pull request fails, the git bar offers to have Claude read its log and fix it. Claude fixes only failures caused by the code; if the cause is outside it (an approval, permissions, a secret, a flaky runner), Claude says so and changes nothing.

- Checks are sorted by what you can do about them. One waiting for someone's approval shows amber as "needs approval" (with an Approve link), not as a failure, and doesn't offer a fix. A cancelled or timed-out check is grey, and Re-run now re-runs it too. A failed check from outside GitHub Actions only offers to open it.

## v0.1.60 (2026-12-22)

- Right-click a link in a browser tab for Open in default browser, Open in new tab, or Copy link. ⇧ right-click still gives WebKit's own menu, and right-clicking anything that isn't a link is unchanged.

- Dividers are easier to grab: the pointer catches one within 10 px of the line (it was 5), and the line turns blue while you're on it and while dragging.

- Pull requests page shows only pull requests about you: reviews requested of you by name (not of a team you're in, which in a big org was nearly every pull request), yours, ones assigned to you, ones you've reviewed or commented on, and yours merged this week.

- Picking a pull request on the Pull requests page shows it beside the list, as Issues shows a ticket: checks, reviewers, description, conversation, and the same actions as a task's Pull request tab (ready or draft, merge, update branch, re-run failed checks, request reviewers, comment, close or reopen). Double-click a pull request to open it on GitHub.

- The git bar could offer "Open pull request" for a branch that already had one. If GitHub didn't answer (busy, rate-limited, offline), Kuroko took that as "no pull request"; now it keeps the one it knew and doesn't offer the button. A branch pushed under another name on GitHub now finds its pull request too, in the git bar and in the Pull request tab. daemon.log notes a failed lookup (its HTTP code only).

## v0.1.59 (2026-12-22)

- Claude Agent SDK updated to 0.3.354.

- Browser tabs could all go black (new ones) or freeze on an old picture that Reload didn't change, after a drag whose release Kuroko missed (let go over a page or outside the window): pages stayed hidden as if the drag were still going. A drag now only hides pages while a button is really down, and moving the pointer ends a stuck one. A menu left behind fully faded no longer hides pages either. If pages stay hidden or a new page never starts loading, daemon.log says why (kind of cause only).

- Removed the Sprint view from Issues: Issues now shows only the tickets assigned to you. Signed in with Atlassian, Jira's answers leave out the Sprint field, so the view couldn't find a sprint.

- Open in Jira in a task's Ticket tab now opens the ticket in the side panel's browser, beside the chat, instead of your web browser. Its epic link does too. The Issues page still opens Jira in your web browser.

- The Pull requests page could fail with "gh: HTTP 502" in big GitHub orgs, because GitHub gave up on its one large search. The four groups are now asked separately, side by side, each one asked again once if GitHub doesn't answer. Any that still fail are named in a note, and the rest still show.

- A pull request's Checks list is folded to one line by default, showing passing, failing and running counts, with any failing checks listed under it. Opened, the full list (failing first) sits in its own scrolling box, so a long list no longer pushes the reviewers, description and conversation far down.

- Issues and Pull requests moved out of the sidebar's crowded footer, which now holds only Settings, Usage, the gateway switcher and the status dot. They're named rows under the search box, highlighted while open. In the collapsed rail, they sit under New project.

## v0.1.58 (2026-12-21)

- New Pull request tab in a task's side panel (offered in + once the task's branch has one): the description, every check (a failed one opens its log), reviewers and their verdicts, and the conversation with line comments. From it: mark ready for review or back to draft, merge (squash, merge commit or rebase, or merge when ready), cancel auto-merge, update the branch, re-run failed checks, request reviewers, comment, close (confirmed first) or reopen.

- New Pull requests page, next to Issues in the sidebar: your pull requests on GitHub across every repo, read through `gh`. Groups: waiting on your review, yours, others' you're involved in, and yours merged this week. Each shows its review and checks, opens on GitHub, and links to its task (by branch) and its Jira ticket (a key in the title or branch).

- Sprint view: when Jira's answer doesn't carry the Sprint field Kuroko expected, it now asks for every field and finds the Sprint field by its value, so sites where the field has a different id (or Atlassian sends sprints in a shorter form) find their active sprint.

- v0.1.57 wasn't published (its release build stopped on two new tests that didn't set up their own state folder); its changes ship here.

## v0.1.57 (2026-12-21)

- New Pull request tab in a task's side panel (offered in + once the task's branch has one): the description, every check (a failed one opens its log), reviewers and their verdicts, and the conversation with line comments. From it: mark ready for review or back to draft, merge (squash, merge commit or rebase, or merge when ready), cancel auto-merge, update the branch, re-run failed checks, request reviewers, comment, close (confirmed first) or reopen.

- New Pull requests page, next to Issues in the sidebar: your pull requests on GitHub across every repo, read through `gh`. Groups: waiting on your review, yours, others' you're involved in, and yours merged this week. Each shows its review and checks, opens on GitHub, and links to its task (by branch) and its Jira ticket (a key in the title or branch).

- Sprint view: when Jira's answer doesn't carry the Sprint field Kuroko expected, it now asks for every field and finds the Sprint field by its value, so sites where the field has a different id (or Atlassian sends sprints in a shorter form) find their active sprint.

## v0.1.56 (2026-12-21)

- Issues has a Status filter beside the search box, in Mine and in Sprint: tick the statuses to show (In Progress, In Review, To Do…), with how many tickets each has. Each view remembers its own.

- Issues → Sprint finds the Sprint field when Atlassian's tools don't send field names: by its value (a list of sprints, or older sites' text form), and otherwise where Jira Cloud usually keeps it. daemon.log records each step (counts only).

- The side panel's Ticket tab icon is a blue ticket outline. The darkened Jira logo from v0.1.55 showed as a black square, because Jira's icon is a solid tile.

- "Mark as completed" is now "Move to completed" (task menu, the task header's button and its confirmation), since it moves the task to Completed rather than marking work as finished.

## v0.1.55 (2026-12-21)

- The side panel's Ticket tab shows Jira's logo dark with a blue outline, so it isn't confused with a browser tab showing Jira.

- Issues has a **Sprint** view (Mine | Sprint, at the top): every ticket in your team's active sprint, with who each is assigned to (you highlighted), grouped To do / In progress / Done. A card at the top shows the sprint's name, days left, goal and how much is done; you pick the sprint there if you're in more than one. Kuroko finds the sprint from your own tickets, so there's nothing to set up.

- The Issues filter moved to the top of the ticket list. In Sprint it also matches people's names.

- Issues shows each ticket's epic: in the list (with a purple bolt) and above the ticket's title, in Issues and the Ticket tab. Click it to open the epic in Jira. Search matches epic names too. Subtasks show their parent ticket the same way.

- The sidebar shows a task's ticket key under its title, not before it, so the title has the row's full width.

- Tables in tickets and chats no longer crush a short column to one letter per line: cells wrap at spaces.

## v0.1.54 (2026-12-21)

- Signed in with Atlassian, Issues lists your tickets again: Atlassian's answers come wrapped in `{ data: … }`, which Kuroko now unwraps for every tool (search, ticket, moves, comments). If the search still finds no list, daemon.log says what it got (its shape only).

- After you sign in to Jira (Atlassian) or an MCP server in your browser, Kuroko comes back to the front on its own.

## v0.1.53 (2026-12-21)

- ⌘F in a browser tab uses the same find box as chats and terminals: a floating card at the top right, in a strip above the page.

- Atlassian sign-in finds your Jira site when Atlassian wraps the list in `{ data: … }` (as an object or a JSON string), at any depth. daemon.log now shows one level inside a wrapper.

- Atlassian sign-in: if Atlassian doesn't list your Jira site, Settings → Jira asks for the site's address and looks it up (no second trip to the browser). The error now says what Atlassian sent back (its shape only), so you don't need to dig through daemon.log.

## v0.1.52 (2026-12-21)

- ⌘W on a task's chat no longer offers to remove the task. It still closes other tabs, and ⌘⌫ removes the task (asking first).

- Jira: Sign in with Atlassian no longer ends with "Your Atlassian account has no Jira site Kuroko can use". Kuroko now reads Atlassian's answers whether they come as text or in the structured form, which wraps lists. If it still can't find a site, it notes the answer's shape, never its content, in daemon.log.

- A **Ticket** tab in the side panel, for a task with a Jira ticket: read the ticket beside the chat (description, acceptance criteria, comments), post a comment, and change its status. Open it from the side panel's + menu, or **Show ticket** in the menu of the ticket chip by the task's title.

- Browser tabs: a link that a page opens through its own script (as Jira, Google and many apps do), or a new-window link inside an embedded frame, now opens in a new tab. Before, nothing happened.

## v0.1.51 (2026-12-21)

- The Issues button (bottom left), the Issues page and Settings → Jira show Jira's logo once Jira is connected, taken from your Jira site like a browser tab's icon. Before that, the ticket icon stays.

- Jira: Sign in with Atlassian no longer fails at the end with "The Keychain didn't save the key". Atlassian's sign-in is longer than macOS's Keychain tool takes in one go, so it's now kept in pieces.

- An MCP server added outside Kuroko (a company marketplace page, `claude mcp add` in a terminal, a plugin) now shows in chats that are already open, not only in new ones: they pick it up on their next message or when you open /mcp, keeping their history.

## v0.1.50 (2026-12-21)

- Jira: **Sign in with Atlassian**. Settings → Jira opens Atlassian in your browser to approve Kuroko, as you would for other AI tools, so there's no API token to make or paste. Kuroko then works through Atlassian's MCP server. If your account has more than one Jira site, pick it there. The API token stays as a fallback, for companies that block the sign-in.

- Tooltips are dark with a thin border, like menus and popups, instead of a bright white box.

- A tab's tooltip is no longer partly hidden under the web page below it.

## v0.1.49 (2026-12-21)

- A web page's tab leaves off the site's name at the end of its title ("… - Jira", "… | GitHub"), which its icon already shows, so more of the name fits. Hover for the full title.

- Side panel tabs show their full name on hover much sooner (after a fifth of a second, then straight away as you move along the bar), with where each one is underneath: a page's site, a file's path, or what kind of tab it is.

- Click the context figure on the status line to see what fills the window, as /context shows it: the system prompt, tools, MCP tools, memory files, skills, messages, the compaction reserve and what's free, each with its size and share, plus which MCP servers' tools take the most. It's Claude Code's own estimate, with no extra requests to the model.

- The Portkey key and budget no longer read alike. The key badge says "Main · key expires in 20 days" (and the key's tooltip says it isn't the budget); Settings → Gateway shows the same beside the key's saved date. The budget says when it resets: "Resets in 19 days", or the day ("Resets Mon") within a week, from the policy's own reset time, weekly or monthly alike.

- Change a Jira ticket's status in a click: from its status on the Issues page, or from the ticket chip in a task's header (which also opens it in Jira). The menu offers only the moves your Jira workflow allows from where the ticket is.

- Tickets can move on their own as their task goes along, off until you set them in Settings → Jira: a status for when a task is started for a ticket (or linked to one), when its pull request opens (not as a draft), and when its pull requests are merged. A ticket only moves forward, never out of done, and stays put if your workflow doesn't allow the move. The pull request can also be added to the ticket's links. Editing and creating tickets is left to Claude, through a Jira MCP server.

- The Issues button is always in the sidebar's footer, so Jira is easy to find: before Jira is connected, the Issues page offers to connect it.

- Less timing work in the background, now that the Status Line freeze is fixed: the stall watcher no longer measures every message the background process sends the window, and terminals no longer time their first 20 seconds. Stalls over 2 seconds are still logged.

- Release builds may run for up to 90 minutes, so one that has to compile everything from scratch isn't cut off.

## v0.1.48 (2026-12-18)

- Focus is easier to see: while the side panel has focus, the chat side dims a little, and on the Issues page the ticket list dims while you're in a ticket. Focus back on the chat (or the list) and nothing is dimmed.

- Checklists in Markdown ("- [ ] …") show just the checkbox, without a bullet beside it, in chats, notes and tickets.

- ⌘⇧T reopens the side panel tab you closed last, like a browser: a page at the address it was on, a note, a file, Changes and so on. Terminals don't come back, since closing one ends its shell. It no longer swaps the task's chat for its previous one; Previous chats does that.

- The saved-prompt list under the message box, and the dev server list on the status line, are no longer spaced out: the rows sit together and the divider spans the list.

- Jira: connect it in Settings → Jira (your site, email and an API token, kept in the Keychain), and an Issues button appears at the bottom left of the sidebar. Issues lists the open tickets assigned to you, grouped into In progress and To do, with a filter. Pick one to read it beside the list: its status, priority and type, and its description and acceptance criteria formatted (headings, lists, checklists, code and links). Start task makes a task for a ticket: the title is the ticket's summary, the key shows beside it in the sidebar and the task's header, it names the folder and branch, and the first chat opens with the ticket's description and acceptance criteria ready to edit and send. A ticket that already has a task offers Open task instead, and Link to task links a ticket to a task you already have (Unlink undoes it). Each ticket shows its comments, and you can post one from the box under them (⌘↩); that's the only change Kuroko makes in Jira. A comment you've started writing is kept while you look at other tickets. If Jira refuses your token (they expire), Issues and Settings → Jira say so, with a Reconnect button. The Issues page stays open across reloads, and has a button on the collapsed sidebar too.

- The status line shows whether you're on pace for your limits: the Claude plan's 5-hour and weekly limits, and your Portkey budget (weekly or monthly, whichever the gateway uses). A tick on the gauge marks how much of the window has gone by, and an amber arrow appears when you're using it faster than that. Hover for when it runs out at that rate, or how much will be left at the reset. The Portkey budget can now show a bar or ring too (off by default).

- Saved prompts start empty: the two example prompts are gone. Prompts you've already added or edited stay.

- The "update ready" card is no longer hidden behind an open browser panel. The browser page under it steps aside, showing a still of the page, until the card is dismissed.

## v0.1.47 (2026-12-17)

- A task with something typed in its message box and not sent shows a small pencil in the sidebar, so a half-written message isn't forgotten.

- Right-click a task → Mark as unread (or Mark as read). Marking the task you're looking at keeps it unread until you leave it and come back.

- Saved prompts: a ⚡ button beside "Open in terminal" sends a prompt you've saved, such as "Start dev app" or "Address PR comments", in one click. The arrow beside it picks which prompt each chat's button sends. Add and edit them in Settings → Prompts.

- Logging in to an MCP server no longer opens a terminal. Log in, in a chat's /mcp or in Settings → MCP servers, opens the server's sign-in page in your browser and connects it once you're done. A key button logs in again, for another account or a login that stopped working. If the browser ends on an error page, pasting its address finishes the login. A claude.ai connector (such as claude.ai Indeed) is tried the same way first; if Claude Code can't log it in, claude.ai's Plugins page opens and the window says to click Connect there, then waits for it to come up.

- When a branch is behind main, the git bar lists the newest commits it would bring in, by their headings. Show all lists every one (scrolling), and hovering the line shows them while the bar is closed.

- Clicking a task's label pill in the sidebar no longer opens the label list: the tag button that shows on hover does that. Two lists could open at once.

## v0.1.46 (2026-12-15)

- The message box keeps a gap between your text and its buttons. Long text, scrolled inside the box, ran right up to the paper clip.

- A task's label pill in the sidebar no longer shows an arrow: it looks as it did before v0.1.45. Clicking it still opens the list of labels, and it still brightens under the pointer.

- For finding a slow task: each terminal logs how long it took to open and how much it received in its first 20 seconds (numbers only). Right-click → Inspect Element now opens Safari's Web Inspector in Kuroko, to record what the window is busy with.

## v0.1.45 (2026-12-15)

- A task's label is quicker to change: click its pill in the sidebar (In progress, Done…) for the list of labels. The pill shows a small arrow to say so. The right-click menu's Label item now shows the task's current label beside it.

- Found what froze one long chat for over a minute while it opened: the side panel's Agents tab, even when you weren't looking at it. It fetched every chat's whole history in one large answer each time the task opened, and the window stopped while it took it in (v0.1.44's log showed the page's code busy for 76 seconds, with the chat's own pieces waiting behind it). The Agents tab now fetches nothing until you first open it, and then in pieces, like the chat itself.

## v0.1.44 (2026-12-15)

- More timings in the log, to find what still freezes one long chat while it opens. Splitting its history into pieces didn't help: each piece still took about 5.5 seconds, while another chat's pieces took milliseconds. A slow answer from the background process is now logged with its size and how long it took to arrive, apart from handing it to the window. Each time the window stops drawing, the log now says whether the page's own code was busy meanwhile, and how many events (and the largest) the background process sent. The chat-opened line now gives the slowest piece's size.

## v0.1.43 (2026-12-15)

- Long chats no longer freeze Kuroko while they open. On one 1,800-entry chat, Kuroko's own timing showed the window frozen for 78 seconds while it took in the chat's history in one large piece; the background process had answered in under a second. The history now comes in pieces of about 256 KB, with the window free to draw between them, and is shown once it's all in. The log now times each piece.

- The gateway switch in the sidebar's bottom bar, and its menu, show Portkey's logo, since every gateway there goes through Portkey. A gateway without a key shows it faded. The menu's rows also sit closer together; there was an extra gap between each row.

## v0.1.42 (2026-12-15)

- Kuroko now notes what's slow in `~/.agent-orchestrator/daemon.log`, as numbers and counts only, never what a chat says. That covers how long each step of opening a chat takes, the window stalling for over 2 seconds, requests that take over a second, and the background process being blocked. It's there to track down chats that freeze the app while they open.

- Clicking in a terminal no longer leaves it stuck with a bright yellow block and a `[9/9]` marker. A tap that registered as a tiny drag, or a click after selecting text, left the terminal in tmux's copy mode: scrolled, ignoring typing, and hard to get out of. Now a click leaves copy mode altogether. Selected text stays highlighted after a drag, as before, now in a subtle blue instead of yellow.

- Terminals no longer fill with junk like `1;2c0;276;0c2026;2$y`. When a terminal connected while Kuroko was busy opening a task, the terminal's automatic answers to tmux's questions came back too late, and tmux typed them into the shell, once per open. Kuroko no longer passes those answers on.

## v0.1.41 (2026-12-15)

- Long chats open much faster, and Kuroko no longer freezes on a black chat while one loads. Opening a chat used to send its whole history, including data never shown: every screenshot Claude had read (often several MB each), a full copy of each file it read or edited, and outputs of any size. Now screenshots show as "[image]" as before, but without their data, and outputs are capped at 100,000 characters (6,000 are shown, and Copy output takes up to the cap). An edit's diff is kept. The full record stays in Kuroko's database.

- The collapsed git bar offers one button when the branch is behind main and has work to send: "Commit, rebase and push" ("Rebase and push" when it's all committed, "Pull" in place of "rebase" when working on main itself). It commits first, since a rebase needs everything committed, so the push lands on the latest main. Expanded, the bar still shows them as separate buttons.

- The sidebar's bottom bar shows which gateway Claude Code goes through. Click it to switch to another gateway, and every chat moves with it, as switching from Settings does. A gateway without a key shows "No key", and "Manage gateways…" opens Settings at the Gateway section. The bar shows only when you have gateways set up. "Daemon connected" is now just its green dot (hover for the words), to make room; problems are still spelled out.

- Notes show their Markdown as you type, as the message box does. Headings are larger, **bold** is bold, `code` and code blocks are set apart and lists get bullets, all in the normal font instead of monospace. The file stays plain Markdown for agents. ⌘-click still opens a link, and right-clicking one offers more ways to open it. When an agent adds to the notes while you're in them, your cursor stays where it was, and ⌘Z undoes only your own typing.

- Web page tabs show the site's own icon instead of a globe, read from the page itself once it loads. Kuroko used to fetch it separately, which failed on sign-in-only sites and on networks that inspect secure traffic.
- Side panel tabs make better use of the bar. When there are too many for names, the selected tab still shows its name in the room left over, instead of leaving it empty. A tab's × now appears over the end of its name on hover, so it no longer takes room from the name.

## v0.1.40 (2026-12-15)

- Tasks no longer have an icon or colour: they made the sidebar busy, and pushed some titles out of line with the rest. Gone from the sidebar, the task header, the right-click menu, New task and the project page. Projects keep theirs. Icons already set on tasks are kept, just not shown.
- A web page no longer turns black when a dialog, menu or popover opens over it (renaming a task, say). Pages are native views drawn above the app, so Kuroko hides them while something of its own is on top; it now shows a still picture of the page in its place until it comes back. The same goes while you drag tabs.
- The sidebar's Repositories list folds away like Completed: click its heading (a count shows while it's folded). Kuroko remembers it, and the repo you're looking at stays shown.
- Coming back to a task whose pull requests had merged no longer shows "Open pull request" for a few seconds. The quick read that opens the git strip doesn't ask GitHub, and on reopening a task it had no pull requests to go on. It now keeps the last ones known (while the app runs), and never offers "Open pull request" before GitHub has been asked.
- The turn lines at the chat's left edge light up where you are again in long chats. Since long chats started opening with just their latest part, scrolling through a long run of tool calls whose message wasn't drawn lit no line.
- Settings → About shows which Claude Code your chats run and its version: your own (it updates itself) or Kuroko's built-in copy (it updates only with Kuroko), and whether a newer Claude Code is out. When yours is behind, **Update Claude Code** runs `claude update`. On a Mac without its own, it shows the command to install one.
- Side panel tabs no longer squeeze down to just icons while the bar still has room. They keep their names (cut short as they shrink) until each would be under about 80 px. Before, Kuroko guessed the toolbar's width and allowed 96 px per tab, so seven tabs went to icons with plenty of space left.
- The repo page shows your pull requests there. Each task in "Tasks using this repo" carries a badge for its pull request (#142 · Changes requested, Approved, Checks failing or running, Draft, Merged); click it to open the pull request on GitHub. Your pull requests that no task made get their own "Other pull requests" list, shown only when there are some, with ones merged in the last week folded away. Read with `gh` when the page opens.
- Side panel tabs move smoothly when you drag them: the others slide aside and a dashed placeholder shows where the tab will land (instead of a blue line), and it glides into place when you let go. Tabs can also be dragged up and down in the "All tabs" list to rearrange them.

## v0.1.39 (2026-12-11)

- Dev servers are shown wherever they run: Kuroko spots anything listening on a local port from a task's folder, whether Claude started it in the background or in a terminal, or you did. The sidebar shows a green "● localhost:5173" line under the task (click to open it in the side panel), and the status line a "● Dev :5173" figure: click it to open the page, show the terminal it runs in, or stop one running in the background.
- When Claude types a command into a terminal you can't see (another tab, or the terminals hidden), its tab gets a blue dot until you look, and so does the Show terminals button.

- A task with a background command still running (a dev server, a watcher) no longer shows as working for good once Claude has replied, which also hid the unread mark. Only background subagents keep a task working; commands keep their own line under the task. A reply is now marked unread in the sidebar even while subagents carry on.

- Links you type or paste in the message box are clickable: a click opens the link in the task's side panel (⌘-click in the background), and right-click offers Open in Kuroko, Open in default browser and Copy link. Dragging across one still selects text.

- Long chats open faster: only the latest part is drawn at first, and earlier messages come in as you scroll up (or all at once for ⌘F; the turn rail jumps to older turns too). Claude Code's large start-up messages are also no longer sent to the app in full, so there's less to load.

## v0.1.38 (2026-12-11)

- Each task in the sidebar shows what it still has to do in git, in amber under its name: files to commit, commits to push, or commits behind its base branch (rebase). Kept up to date in the background for every task (local git each minute, GitHub every 15 minutes), and hidden while Claude is working on it.
- Double-click the empty part of the side panel's tab bar to close the panel.
- Browser tabs no longer reload when you switch to another task and back: the page is kept, hidden, as you left it (scroll, form input, logins mid-flow). One you haven't come back to for 15 minutes sleeps to free memory and loads again when you return; Settings → Browser → "Sleep after" changes the time (5 minutes to 4 hours, or never). Closing a tab, or deleting its task, still closes its page at once.
- A branch whose pull request was merged no longer shows "1 commit behind" with a Rebase button: the base's new commit is the merge itself (a merge commit or the squashed copy of your work), so there's nothing to catch up on.

## v0.1.37 (2026-12-10)

- Links in your own messages are now clickable, like those in Claude's replies: click to open, ⌘-click to open in the background, right-click to open in your browser or copy the link.
- A task with subagents still running in the background now shows as working in the sidebar, instead of looking finished once Claude's turn ends.
- When a background subagent finishes and Claude replies on its own, that reply now marks the chat unread and plays the chime if you're looking at another task, like any other reply.
- A chat whose title couldn't be written when it started (the gateway refused every model, or the key was briefly refused) no longer stays "Untitled chat": Kuroko tries again after its next reply, and when it starts up.

## v0.1.36 (2026-12-09)

### Added

- A built-in Portkey key figure on the status line: the gateway in use and its key's days left (e.g. "Main · 29 days left"), from the key Kuroko saved, amber from day 25, red when expired or when Portkey refuses the key. A click opens Settings → Claude & chats → Gateway with that gateway's row lit, and its Replace key dialog when the key is expiring or refused.
- Kuroko notices when Claude Code's key in ~/.claude/settings.json no longer matches the gateway's saved key (something outside Kuroko changed it), within 30 seconds: the figure says "key changed", and Settings → Gateway offers "Use saved key" (writes the saved key back) or "Save this one instead" (checked with the gateway first). Neither key is shown.

### Changed

- A status-line command whose click ran `update-portkey` becomes the built-in Portkey key figure, and its click is dropped: Kuroko keeps the keys now, and that script swapped in a key that couldn't read the budget. Kuroko never runs it from the status line.
- A 403 from Portkey's control plane counts as a refused key (shown, rather than the budget quietly disappearing).
- The custom command examples no longer suggest a Portkey key script.

## v0.1.35 (2026-12-09)

### Added

- Settings → Gateway checks Claude Code's model settings (ANTHROPIC_MODEL, ANTHROPIC_DEFAULT_*_MODEL, ANTHROPIC_SMALL_FAST_MODEL, CLAUDE_CODE_SUBAGENT_MODEL) against the gateway in use, after switching gateway too, and warns about any it doesn't offer (e.g. "Subagents use claude-sonnet-4-6, which Main doesn't offer"), saying when a value comes from the organisation's profile. Each model is asked with a one-token request (answers kept 6 hours, Check again to re-ask); settings are never changed.

### Fixed

- A flagged chat whose fallback model the gateway refuses: when the gateway's name for that model isn't known (Portkey can't list Bedrock models), Kuroko builds it from the chat's own model's prefix (e.g. `@provider/us.anthropic.` + `claude-opus-4-8`), checks it with a one-token request, and offers it only if the gateway accepts it (or says it couldn't check); the button now resends your last message.
- gateways.json entries can list the gateway's full model names (`"models": [...]`), used when the gateway won't list its own, for the model pickers and the flagged-chat fix. Saving the gateway from Settings keeps the list.

## v0.1.34 (2026-12-09)

### Changed
- A chat's `/model <name>` is saved on the chat, so it's still the model after Kuroko restarts the chat (an update, a gateway switch, a compact setting change).
- The status line's figures show their details on hover only. One click on a usage figure opens Settings → Usage (it took a double-click); a click elsewhere on the line no longer pins a figure's details open. Only figures that do something on click look pressable.

### Fixed
- A turn that ends in "API Error: 412 Model claude-… is not allowed" (after a safeguards refusal Claude Code falls back to a plain model ID the gateway won't route) offers to switch the chat to the gateway's own name for that model, saved on the chat.
- Settings → Gateway: the "In use" label stays on one line beside a long note (the note is cut short instead; its full text on hover).

## v0.1.33 (2026-12-09)

### Added
- Portkey gateways in Settings → Claude & chats → Gateway. Add your gateways (API base URL, control plane, key page, Keychain entry); they're kept only on this Mac, in `~/.agent-orchestrator/gateways.json`, and none are built in. Claude Code's current gateway is offered to add.
- Set or replace a gateway's key: it's checked with the gateway (no model call; a refused or unreachable gateway says so), kept in the macOS Keychain, and never shown again (only its last 4 characters and when it was saved). A key Claude Code already uses can be saved from there. A warning from day 25 (keys last 30 days), and "expired" when the gateway refuses it.
- Use this gateway: points Claude Code at it (its address and key in `~/.claude/settings.json`, everything else kept, written whole with one backup), so Claude Code everywhere on the Mac uses it. Open chats move to it: idle ones restart at once, working ones after their reply. The status line's key-age files follow the active key.
- Each gateway's budget side by side, read with its own key.

### Changed
- The Portkey budget can be monthly as well as weekly ("this month"; the Each day chart then has the month's days), and is read for any gateway in gateways.json.

## v0.1.32 (2026-12-09)

### Added
- A task's header shows its own branch (dimmed until the first change creates it; click copies the name), and its sidebar row's tooltip names it too, so tasks in one project can be told apart.

### Changed
- The sidebar lists tasks you've sent a message to most recently first, in each project or group (after ones with an unseen reply, urgent ones, and ones waiting on you or stopped with an error). Opening a task to look doesn't move it.
- A task's right-click menu has Mark as completed (or Reopen) at the bottom, next to Delete task, where finishing with a task goes.

### Fixed
- The Portkey budget's Each day chart has the budget week's 7 days (Mon to Sun), not 8: each is 24 hours from when the week starts (Monday 00:00 UTC, so 11 am to 11 am in Sydney, as the hover box says), so every dollar lands in one day.

## v0.1.31 (2026-12-09)

### Added
- The side panel's tabs can be dragged to a new place in the bar (a terminal can still be dragged down under the chat).

### Changed
- Usage charts are smooth lines: Cost per day draws a line per model (the Bars/Line switch is gone, and with it the bars and line drawn over each other), and the Portkey weekly budget's Each day is a line too. Pointing shows one day's figures, and they go when the pointer leaves (the Portkey prices could stay showing).
- A file edit in the chat shows how big it is (+12 −3) on its line, and opened, its changes as in a code review: each changed line by what it replaced, the lines around it, and the line numbers in the file. An edit's history keeps just its changes, not a copy of the whole file.
- What you've typed in a chat's message box (and any files waiting to go with it) is kept when you go to another task, and is there when you come back; the side chat's box too. It's cleared when you send it, and when the app restarts.

### Fixed
- A selected web page tab, in the side panel or a pane, shows its blue line again (lost when the focus outline was turned off over web pages).
- The sidebar's edge glow for a task scrolled out of sight runs the full width of the sidebar.
- A link in a reply can be selected by dragging across it, like the text around it (it used to drag the link instead, with no highlight); letting go after a selection doesn't open it.

## v0.1.30 (2026-12-08)

### Added
- **Portkey weekly budget**, on a Mac whose Claude Code goes through a Portkey gateway (where a Claude plan's limits don't apply). Settings → Usage has a card with what you've spent of the week's cap (e.g. $139.64 of $346), the percentage, when it resets, whether you're ahead of pace, and each day's spend; the status line shows "Portkey $140 / $346" (it can be switched off like the other items). Amber from 80%, red from 90%. A key Portkey refuses shows as expired rather than as nothing spent. Read from Portkey's control plane with your own key (from Claude Code's settings), every few minutes and after each turn, trusting the Mac's certificates; only your own budget is kept, and the key is never shown or logged.

### Changed
- A Portkey gateway's key no longer passes through a command line when Kuroko reads the gateway's models (any process on the Mac could have read it there).

## v0.1.29 (2026-12-08)

### Added
- How long things have been running: the line under a chat ("Running in the background: `pnpm dev` · 4m 12s", or "· longest 4m 12s" for several), and in the Agents tab each background command and each working subagent, counting up once a second. It counts from Claude Code's own start of the task.

### Changed
- The chat's turn rail moves more smoothly: its lines grow and fade more gently as you point along it, and the preview glides from turn to turn and fades out, rather than jumping and vanishing. The ↑ / ↓ arrows above and below it are gone.

### Fixed
- Clicking into a browser tab no longer leaves a stray blue line along the top of its pane. The pane's focus outline flashed as usual, but the web page sits over the pane and hid all of it except the top edge; panes showing a web page don't flash any more.

## v0.1.28 (2026-12-08)

### Fixed
- Browser tabs no longer cover their toolbar (back, forward, address bar) outside full screen. There the app's own view runs up under the title bar and WebKit draws its content that much lower, so the page was placed a title bar too high; Kuroko now allows for it. The page is also checked against its place twice a second and put back if anything moved it.

## v0.1.27 (2026-12-08)

### Added
- When a task that replied, needs you or stopped with an error is scrolled out of sight in the sidebar, the list's top or bottom edge glows in its colour (amber for needs you, red for an error, blue for a reply; the most pressing wins) and pulses. Click the glow to scroll to it.
- With the sidebar hidden, a chat that replies (or needs you, or stops with an error) while you're elsewhere shows a card at the bottom left, by the slim rail: the task, and what happened. Clicking it brings the sidebar back and opens that task. Cards leave after a few seconds (not while you point at one), when the chat is read, or when the sidebar comes back; at most three at once.

### Fixed
- **Settings → Models** and **New chats start with** show the models chats really run on a Mac with an organisation's Claude Code profile (an MDM profile IT pushes, in `/Library/Managed Preferences`). Kuroko now reads it, after your own settings and `managed-settings.json`, as Claude Code does. A short name like `ANTHROPIC_MODEL=sonnet` is followed to the model it means, so Default shows Sonnet 5.5 and its ID ("via sonnet"). Settings the organisation sets are labelled **set by your organisation**, since your own settings can't change them; a managed auto-compact window is shown under **Compact chats at**. The default-model choices show the ID each runs, custom models too.

## v0.1.26 (2026-12-08)

### Added
- A **Compact** button beside the model tells Claude to compact the conversation now (/compact), with how full the context is. It shows once the context is 64% full; **Settings → Status line → Context** sets when (0 always, over 100 never). In a narrow message box it drops its words, keeping the model's name.
- **Check again** for an update while one is already downloaded and waiting for a restart, in case an even newer build came out since: a ↻ on the update card, and a button in Settings → About. The waiting one stays ready meanwhile (and if the check fails).
- Files a chat links or names: right-click to open them in the side panel, show them in Finder or copy the full path. A file's tab has a labelled **Show in Finder** button, and the same right-click menu on the tab.
- A turn rail at the chat's left edge (after T3 Code's): a short line for each message you sent, the ones on screen brighter. Point at it to see what you asked and how Claude's reply began; click to glide there; ↑ / ↓ above and below step a turn at a time. In a narrow chat it shows when you point at the edge.

### Changed
- The line under a chat for work still running after the turn names it when there's one ("Running in the background: `pnpm dev`", "Subagent still working: zellij strengths", "Monitor still watching: …"), and counts them when there are several. Clicking it opens the Agents tab, with each one's output and Stop.
- Tasks in the sidebar no longer list their repos under the title (long repo names made rows two or three lines tall). The task's header shows them, and so does the row's tooltip; labels stay.

### Fixed
- The chat's scrollbar can be seen: thin and faint, a little brighter when you point at it (macOS's own one all but vanished on the dark background).
- The status line's context window follows a model switch straight away (e.g. 234k/400k on Opus becomes 234k/200k on Sonnet), rather than after the next reply. Kuroko remembers each model's window from its replies; for one it hasn't seen yet it shows 1M for a `[1m]` model, otherwise just the tokens.

## v0.1.25 (2026-12-08)

### Added
- **↑** in the message box brings back the message you sent before, as in a terminal; keep pressing for older ones, **↓** goes forward again and back to what you were typing. It only takes over at the top line (↑) or bottom line (↓), so moving around a long message still works.
- Files a chat links or names open in the side panel: a `file://` link, or a path in a reply's code (`app/src/App.tsx:42`, `~/notes/todo.txt`, `/Users/…/main.go`). Each file gets its own tab (open as many as you like; ⌘-click opens one in the background), in its language's colours with line numbers, scrolled to the line if the link has one. Relative paths are looked for in the task's folder and its repos. Markdown files still open as formatted notes.
- See what Claude left running in the background (a dev server, a build, a watcher). The task's row in the sidebar shows the command ("`pnpm dev` +1"); clicking it opens the task's **Agents** tab, where each background command opens onto its live output (following the end as it grows) and has a Stop button.

### Fixed
- **Settings → Models** reads your organisation's managed Claude Code settings (`/Library/Application Support/ClaudeCode/managed-settings.json`) as well as your own, as Claude Code does, so the model it shows next to Default is the one that actually runs.
- Background shell commands and Monitors that Claude leaves running are no longer shown as subagents (with "0 steps" and "Starting…"). The chat says what's actually still running ("5 monitors still running") with a **Stop all** button, and the Agents tab lists them under **Background commands**, each with its own Stop. A subagent shows as working only while Claude Code still lists it as running, so one whose end was never reported isn't stuck on "working".

## v0.1.24 (2026-12-08)

### Changed
- A task whose chat has replied since you last looked stands out more in the sidebar: its row is tinted with a blue edge, says "Replied · 2m ago" under the title, and its dot pulses a few times as the reply arrives.
- A task's branch follows the repo's own naming rules instead of always being `agent/<task>`. Kuroko uses, in order: the project's **Branch names** template (new, on the project's page: `EEAC-{n}-{slug}`, `feature/{ticket}-{slug}` or just a prefix), a rule written in a repo copy (its CLAUDE.md, AGENTS.md, CONTRIBUTING or pull request template, e.g. "Branch names: EEAC-<n>-<short-desc>") or in the project's CLAUDE.md, and only then `agent/<task>`. The ticket comes from the task's title ("EEAC-435 OTP tracking" → `EEAC-435-otp-tracking`). The task's notes tell the agent which name was picked and why, and to push that name.
- If the agent makes its own branch before Kuroko does, Kuroko keeps it, rather than switching to a new one and leaving the agent's behind (which then blocked renaming: "a branch named … already exists").

### Fixed
- The git bar comes up straight away when a task opens: it shows what git says locally first (well under a second), then adds pull requests and the base branch's latest once GitHub answers. Kuroko also no longer asks GitHub whether you're signed in on every read (it remembers for a few minutes).
- Switching tasks no longer shows the previous task's git bar (changes, branch, pull requests) in the new chat for a moment. A git read still running for the task you left could also land in the one you opened; it's now dropped. The new chat keeps its own last figures until fresh ones come in, rather than blinking off.
- Outside full screen, a browser tab's toolbar could still go out of sight after a search, with the page over it, until you went full screen. The panel around it was being scrolled to show the address bar's suggestions; nothing around a browser tab scrolls now.

## v0.1.23 (2026-12-08)

### Added
- **Settings → Skills**: open a skill to read it: its SKILL.md (rendered) and every other file in its folder. For your own skills and a repository's, ask Claude to change it from there: that starts a new chat with your request and takes you to it.
- **Usage**: the chart can be a line graph (one line per model, easier to read a trend over 30 or 90 days). Switch between Bars and Line above it; it remembers your choice.
- Middle-click a task's terminal or browser tab to close it, as the side panel's tabs already did. The chat tab stays put, as it has no close button.
- Browser tabs go back and forward with ⌘[ and ⌘], from the page or its toolbar.
- Terminal text keys work as on a Mac: ⌘←/⌘→ jump to the start or end of the line, ⌥←/⌥→ move by word, ⌘⌫ and ⌥⌫ delete to the line start or a word.
- Links in the browser open as in a normal browser: ⌘-click or middle-click opens a new tab in the background (next to the page it came from), ⌘⇧-click opens it and switches to it, and links meant for a new window (`target="_blank"`) open a tab instead of doing nothing.
- Browser tabs show the site's own icon (in the task's tabs, the side panel and their tab lists), with the globe until it has one.

### Fixed
- **Usage**: switching between Cost and Tokens no longer makes the chart jump. Bars or lines glide to their new heights while the axis fades into its new units.
- **Settings → Keyboard shortcuts** lists every shortcut: the terminal's text keys, copying and ⌘-click on links, the message box's formatting keys, and ⌘-click and ⌘⇧-click on links in browser tabs.
- Selecting text in a terminal (drag, or double-click a word, triple-click a line) now copies it to the clipboard, ready to paste anywhere. It stays highlighted after you let go.
- Outside full screen, a browser page could draw a title bar's height too high after loading, covering its toolbar (back, forward, address bar) until you went full screen. WebKit was making room for the window's title bar, which a browser tab never sits under; it no longer does.
- The **Usage** window opens smoothly: it rises at its full size and draws the figures once it's in place, rather than pausing on the way up and then growing. Reopened, it shows the last figures straight away while it reads them again.

## v0.1.22 (2026-12-07)

### Removed
- **Settings → Usage**: the Portkey card (Portkey's billed spend). A gateway's key usually can't read Portkey's analytics, so it showed an error. Through a gateway, Usage shows its own figures and a note that plan limits don't apply.

### Changed
- A certificate error while listing the gateway's models now says how to fix it.

## v0.1.21 (2026-12-07)

### Added
- A chat remembers where you'd scrolled to when you switch to another task and back (until Kuroko restarts). Left at the bottom, it still follows new messages.
- **Usage** has its own button beside Settings at the bottom of the sidebar (and in the collapsed sidebar), opening it in a window over the app. It stays in Settings too.

### Fixed
- **Settings → Usage**: a proxy set in your shell (`HTTPS_PROXY` in `.zshrc`) is used for Portkey's billed spend too: Kuroko, opened from the Dock, didn't see it, and timed out.

## v0.1.20 (2026-12-07)

### Fixed
- **Settings → Usage**: on a network that only lets traffic out through a proxy (`HTTPS_PROXY`), Portkey's billed spend timed out. Kuroko now goes through the proxy, as Claude Code does.
- The **New task** window (and other dialogs) grew past its own background when a repo's path was long.

## v0.1.19 (2026-12-07)

### Fixed
- **Settings → Usage**: with a company's own Portkey gateway, Portkey's billed spend failed with "Passthrough target requires a provider". Kuroko now asks Portkey's own API (api.portkey.ai) for it, and the gateway only if that fails.

## v0.1.18 (2026-12-07)

### Changed
- Kuroko's chats run **your installed Claude Code** (`claude`), which keeps itself up to date, instead of the copy built into Kuroko, so they get Claude Code's fixes and features as soon as your terminal does. Without one installed, or with one older than Kuroko's, they use Kuroko's own as before.
- Kuroko's own Claude Code is now 2.1.337 (Claude Agent SDK 0.3.337), and every release from now on comes with the newest.

### Fixed
- **Obsidian notes** look as they do in Obsidian: `> [!warning]` callouts are coloured boxes with an icon and title (`[!tip]-` starts folded), `#tags` are pills, and a single line break starts a new line instead of running the lines together.
- **Settings → Usage**: Portkey's billed spend failed with "self-signed certificate in certificate chain" on a work network that inspects HTTPS. Kuroko now trusts the certificates the Mac trusts (with Node 22.15 or later), and otherwise says how to fix it.

## v0.1.17 (2026-12-06)

### Added
- **Settings → Obsidian**: link your vault. Kuroko offers the vault Obsidian lists on this Mac, or you choose its folder; Change and Unlink once linked.
- **Obsidian in the side panel**: browse the linked vault's folders, search notes by name, and read a note there, with Back and its folders as clickable crumbs. **⌘T** on an Obsidian tab opens another. Before a vault is linked, the tab (and a vault link clicked in a chat) asks you to link one.
- **Settings → Usage**: what Claude Code has used on this Mac, in Kuroko or a terminal: cost (estimated at list prices) and tokens for today, 7, 30 or 90 days or all time, a chart split by model, per model and per project, the share read from cache, and the plan's 5-hour and weekly limits with whether you're ahead of pace. A model without a list price (a gateway's own name for one) can be given your own price or counted as a known model. Read from Claude Code's transcripts and kept even after Claude Code deletes old ones. With Portkey, it also shows what Portkey says was billed.
- **Settings → About → What's new**: this version's release notes, with the earlier ones folded away.
- The git strip offers **Open pull request** once everything is pushed to the task's own branch and it has no pull request, and **Pull** in place of "Rebase on main" when the task is on main itself.
- The Changes panel says where the listed changes are: not committed, not pushed, or pushed to a branch but not in main yet.

### Changed
- The repository page's **GitHub** link moved from the header into its details.
- **Open in Obsidian** is a button with Obsidian's logo.
- The browser's address bar uses the regular font instead of a monospace one.

### Fixed
- The project icon picker was cut off at the bottom of a short window.
- The **Reopen** button on a completed task covered its title; it shows on hover now.

## v0.1.16 (2026-12-03)

### Added
- **Notes in the side panel**: a link to an Obsidian note (`obsidian://open…`) or to a `.md` file, in a chat or as a path in backticks, opens the note in a side panel tab, formatted like Claude's replies. `[[Wikilinks]]` open there too (with Back), `![[images]]` show, and it reloads when the file changes. Read-only: **Open in Obsidian** is for editing. Agents are told to link notes this way.

## v0.1.15 (2026-12-03)

### Fixed
- The update card's **✕** and **Later** didn't close it.
- Status line: a **New command** hidden without being set up is thrown away, instead of piling up as "New command" in Hidden. Existing ones go on the next start.
- **⌘W** on the side panel's list (after closing its last tab) closes the side panel.
- The blue outline when the chat's pane gains focus showed on every side but the top: the chat's fading top bar covered it.

### Added
- **Double-click the empty part of a terminal bar** to hide the terminals, and again to bring them back (like ⌘J).
- A thin **blue line along the top** shows when the chat's pane, or the side panel's list, is the one selected: they have no tab to carry the line other panes show.

### Changed
- A browser tab's reload button turns **Kuroko's blue** while it spins (the page is loading).

## v0.1.14 (2026-12-03)

### Added
- **Settings → Skills**: every skill Claude Code has outside a project, grouped by where it comes from (yours, synced from claude.ai, a plugin, or one of your repositories' `.claude` folder), with each one's folder. Your own and a repository's skills can be deleted (they go to the Trash; a repository's is then a change to commit), and a plugin can be uninstalled with all its skills.

### Changed
- **Settings is grouped**: General (Appearance, Notifications, Keyboard shortcuts), Claude (Claude & chats, Models, Skills, MCP servers), Workspace (Status line, Browser, Storage & folders) and About. **Models** has its own page, and the clone folder moved from the Claude page to **Storage & folders**.
- The chime has its own **Settings → Notifications** page, with a **volume** slider and **four sounds** to pick from (Rise, the old one; Bell; Drop; Sparkle). It's also louder by default.

### Fixed
- **⌘N** with a task open starts the new task in that task's project (it was only on the project's own page).
- A **collapsed project** in the sidebar shows what its tasks are waiting for, with a **bold** name: the amber shield for an approval, the plan icon for a plan, the blue ? for a question (the most pressing one), or the blue dot for a reply you haven't seen. So it's clear which project a chime came from.
- The chime could go silent after the Mac slept or the sound output changed (AirPods, a display's speakers), until Kuroko was reopened.

## v0.1.13 (2026-12-02)

### Added
- Two more icons for projects and tasks: a **pencil** and **Kuroko's own beam**.

### Changed
- The sidebar's **Repos** section is now **Repositories**, and has no + while it's empty:
  the "Add a git repository" button below it does the same.
- **Icon colours are sorted**: a column per hue (red to pink), lightest at the top, then
  the neutrals. Indigo is no longer offered; tasks that have it keep it.

### Fixed
- **Terminals stuck with "getcwd: cannot access parent directories" after an update.**
  An auto-update could start Kuroko's tmux server from a temporary copy of the app,
  since deleted; such a server puts every new shell in that dead folder. Shells now
  start in their task's folder anyway, ones already lost move there when opened, and
  a new tmux server starts from your home folder.

## v0.1.12 (2026-12-02)

### Added
- **Markdown shows as you type in the message box**, as in Obsidian: **bold**, _italic_,
  `code`, links, headings, lists and quotes show formatted, their markup hidden until the
  cursor is in them (backspace into **bold** and the stars come back to edit).
- Removing a project asks first, and **a project with tasks can be removed too**: keep
  its tasks (they move out of the project) or delete them with it. Deleting lists the
  tasks and warns about commits not pushed and changes not committed, as deleting a task
  does.
- **Several custom commands in the status line**, each a figure of its own (Settings →
  Status line → New command), with a label before the output (e.g. **PK** in yellow) and a
  colour for the text.
- **Describe a command and Claude writes it**: what to show, its label and colours, and
  what clicking it runs. It can look at your own scripts (read only), and Settings runs
  what it wrote straight away so you can see what it prints.

- **Images in replies**: from the web, and files on your Mac (a chart Claude made, a
  screenshot), by path. Click one to see it full size. One that can't be shown says
  what it was and why, instead of a broken-image icon. Claude is told it can show
  images this way.

### Fixed
- A terminal whose folder was deleted under it (e.g. a working copy freed when the task
  was completed, then made again when it was reopened) starts again in the task's folder
  when you open it, instead of failing every command with "getcwd: cannot access parent
  directories".

### Changed
- Your old custom command carries over as the first of your commands.
- A chat's message box has the cursor ready when it opens (a new task, ⌘T, a task picked
  in the sidebar), unless you're typing somewhere else.

## v0.1.11 (2026-12-02)

### Added
- **Formatting in the message box** (the T button): a Markdown toolbar over the text, and
  ↩ makes a new line (send with ⌘↩ or the button), as in Teams. Lists carry on as you
  type; ⌘B, ⌘I, ⌘E, ⌘⇧X and ⌘⇧K format. Markdown you send shows formatted in your bubble.
- **⌘⌥N makes a new project**; the folder button's tooltip says so.
- **Shared instructions on a project page show formatted**: click or Edit to change the
  Markdown; long ones fold, with "Show all".
- 21 more icon colours (pale, deep and neutrals).
- Settings → Status line runs your custom command and shows what it prints, or why it failed.

### Changed
- Dragging a task onto a project shows where it will go: the group lights up and the label
  says "Move to …"; the other places it could go are outlined.
- A new chat's status line starts at zero instead of appearing after the first reply
  (through a gateway like Portkey there are no plan limits to fill it).
- The project page's task list shows each task's icon.
- The copy tick fades in and out instead of vanishing.
- Drafts set off by a lead-in ("Here's a message you can send:") get their own copy button
  even when Claude doesn't quote them; side chats are asked to quote drafts too.
- The status line's custom command gets 15 s (was 5), and its error shows on hover.

### Fixed
- ⌘N and ⌘T on a project's page make the task in that project, including one just created
  (opening a new project used to jump to another task).

## v0.1.10 (2026-12-02)

### Changed
- **Clicking the project name in a task's header opens the project page.** Moving the
  task to another project is the small ▾ beside it, under "Move this task to".

### Fixed
- Renaming a model no longer makes the gateway ID beside it jump; the box sizes to the name.

## v0.1.9 (2026-12-01)

### Changed
- **On Default through Portkey, the model button names the model** ("Opus 5.5 (1M)")
  instead of the gateway's full ID, which shows on hover. Gateway IDs get short names
  everywhere a model is named.
- **Renaming a model happens in its row** (no box opening below), with the full gateway
  model beside it.
- The Models list's count line is gone.

## v0.1.8 (2026-12-01)

### Changed
- **Through Portkey, each model shows the full gateway model it runs** (e.g.
  `@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]`) right in Settings → Claude & providers →
  Models, under a "Through Portkey" strip with background jobs' model. Models with none set
  are tagged; the gateway's other models are under "More on Portkey".
- **Focusing a pane (⤢, ⌘⇧↩) covers the side panel too**; opening the side panel takes the pane out of focus.
- The side panel closes at once (no closing animation).

### Added
- **Holding ⌘ in Notes shows links are clickable:** brighter underlines, and the one under
  the pointer lights up with a hand cursor.
- **Text Claude sets apart between two rules (---) gets its own copy button**, like a quote.
  Claude is also told plainly to use a quote (`> `) for drafts.

### Fixed
- ⌘F find skipped nothing hidden: matches inside folded cards counted, so stepping to one
  went nowhere. Only text you can see counts now, and find follows the chat when it's resized.
- The status line under the message box lines up with the box.

## v0.1.7 (2026-12-01)

### Changed
- **One chat per task.** A task is its chat: the chat's pane holds just the chat, with
  terminals in a row underneath. Browser tabs and extra terminals live in the side panel.
  Existing tasks move over the first time they open: browser tabs go to the side panel,
  terminals into one row under the chat, and any extra chats become previous chats.
- **⌘T on the chat makes a new task** in the same project (untitled, named from its first
  message), opened at once; on a terminal it still opens another terminal. ⌘N is still
  the full New task dialog. **⌘W on the chat removes the task** (asks first).
- **⌘D on the chat opens a terminal in the side panel, ⌘⇧D one underneath.**
- **Links, ⌘⇧B and the 🌐 button open in the side panel.** Settings → Browser → "A click
  opens": Side panel or Default browser.
- **The top of the chat blends into it:** no tab strip; the task's name is in the header,
  and the chat's buttons float over the conversation.
- **Search tasks and repos moved to ⌘K** (⌘F still does it when no task is open).
- **Open in terminal brings the terminal up to 64% of the height**, and returning to the
  chat collapses it again.
- The Terminal and New chat buttons under the message box are icons.

### Added
- **Continue in a new chat (New chat button, or /handoff):** after you confirm, Claude
  writes a handoff (goal, what's decided and done, what's left, files changed) and a fresh
  chat starts with it in the message box to check before sending. The old chat becomes a
  previous chat.
- **Previous chats:** a history button on the chat, and a Previous chats list in the side
  panel. Read one there (read-only), or switch back to it.
- **⌘F finds in what has focus:** the chat, side panel tabs (diffs, files, notes, side
  chats), terminals (through their whole history, with tmux's search) and web pages. ↑ ↓
  or ↩ ⇧↩ step through the matches.
- **The side panel holds terminals and browser tabs**, goes full screen (⤢, ⌘⇧↩ or
  double-click a tab), lists every tab when they're squeezed to icons, and slides open and
  shut. Terminals drag between it and the row under the chat. Closing the panel no longer
  unloads its pages.
- **Drafts Claude writes for you to send come in a quote with its own copy button.**

### Fixed
- Chats and tasks weren't named on a work Mac behind a gateway: naming now also tries the
  chat's own model, and then the same settings the chat loads.
- A browser tab's address didn't change when a site moved to another page without loading
  one (YouTube, GitHub and most apps).
- A full-screened terminal had the chat's message box showing over it.
- A short terminal cut its text off at the bottom instead of fitting it.
- The side chat's message box could open far too tall.

## v0.1.6 (2026-11-30)

### Added
- **Phone view in browser tabs (📱):** the page as on a phone, with an iPhone's size and
  browser identity so sites serve their mobile pages. Presets (iPhone 15, SE, Pro Max,
  Pixel 8, Galaxy S23, iPad mini), typed sizes, drag the frame's edges to resize, rotate.
  The mouse acts as one finger: press, drag and release send touch events, and the page
  is told it's on a touch screen. Pinches can't be simulated.
- **Favourite websites:** ☆ in a tab's address bar; shown as cards on every new tab, with
  each site's own logo; managed in Settings → Browser (add, rename, reorder, remove).
- **Address bar autocomplete:** pages you visit often (twice or more) complete inline as
  you type, favourites first, then Google's search suggestions. History can be cleared in
  Settings → Browser.
- **Clear cookies** (Settings → Browser): signs the browser tabs out of sites, keeping
  Kuroko's own settings.
- **Settings is a window over the app**, with ✕ to close and a search (top left) that finds
  any setting or shortcut and jumps to it.
- **⌘⌫ removes the open task** (after the usual confirmation; not while typing).
- **Settings → Models shows what each model runs on your gateway** (the full Portkey model
  ID), and which aren't set up.

### Fixed
- Dragging the side panel's divider could let go mid-drag in the app.
- The message box wasn't lined up with the chat above it.

## v0.1.5 (2026-11-30)

### Added
- **More icons, and a search for them:** 39 new icons for projects and tasks (a dollar
  sign, house, piggy bank, briefcase, plane, laptop, bot…). The picker's search finds
  them by name or a related word ("money", "home", "pet", "travel").
- **The repo page says what the repo is** (GitHub's description, else package.json's,
  else the README's first paragraph) and has **Open on GitHub**.
- **Open a terminal in the Terminal app:** right-click a terminal tab (or the window icon
  in its pane's header, or the task's menu in the sidebar) to open the same live terminal
  in Terminal.app, e.g. on a second screen. Replaces the "Attach" command on the task card.

### Fixed
- Choosing **No icon** for a task with a colour showed a coloured chat bubble; it now shows no icon.
- The icon picker cut off the outline of a selected icon at its edges.
- Settings → Models offered your gateway's models again although Default, Opus, Sonnet
  and Haiku already use them.
- A terminal open in two places showed tmux's dotted fill in the spare space; it's blank now.

## v0.1.4 (2026-11-30)

### Changed
- **New chats start in Auto** (Claude decides what needs asking) instead of Manual.
  Settings → Claude → default mode changes it; a choice you saved there still wins.

### Fixed
- **Naming through a gateway that refuses Haiku:** titles fall back to Sonnet, then
  Opus (and remember which worked). At work, Portkey's key isn't allowed Bedrock's Haiku.
- **Your gateway's models:** Portkey can't list Bedrock models, so Settings → Models now
  offers the models Claude Code's settings point Opus, Sonnet and Haiku at, with a note.

## v0.1.3 (2026-11-30)

### Added
- **Rename any model:** Settings → Claude → Models has a pencil on every model, so a long
  gateway ID (`@bedrock-eus2/us.anthropic.claude-opus-5-5`) can show as a name you choose.
- **Your gateway's models:** when Claude Code goes through a gateway (Portkey), Settings →
  Models lists the models it offers, to add to the picker one by one or all at once.

### Changed
- **The message box floats over the chat**, slightly see-through and blurred, as in T3
  Code: replies scroll under it.

### Fixed
- **Tasks and tabs weren't named through a gateway (Portkey):** the naming request skipped
  Claude Code's settings, and with them the gateway, so it failed. It now uses the gateway.

## v0.1.2 (2026-11-30)

### Added
- **Long messages fold up:** a message of yours that's very long (a pasted log, a big
  prompt) shows its start, faded, with "Show full message" to ease it open ("Show less" folds it again).
- **"Working for 3m" in the sidebar:** a working task says how long its current turn has
  been going, counted from your last message, as the chat itself does.
- **Resize the Files tab:** drag the line between the file tree and the file to resize
  the tree (remembered); double-click it to reset.
- **Removed tasks animate out** of the sidebar (fade, then close up) instead of vanishing.
- **The side panel flashes its outline** when it gains focus, as panes do.

### Changed
- **A friendlier first screen:** with nothing open it offers to start a task (New task,
  ⌘N) instead of saying "Add a repo to get started"; tasks don't need a repo.
- **Files tab:** long lines in a file wrap instead of running off the edge.

### Fixed
- The settings button and "Daemon connected" sat a few pixels high in the sidebar's footer.

## v0.1.1 (2026-11-30)

### Added
- **Copy a quote:** quote blocks in Claude's replies have a copy button (on hover), so a
  drafted message copies without the lines around it. Code blocks already had one.
- **Arrange projects:** drag a project's name in the sidebar to move it; the order is
  remembered and used everywhere projects are listed. Settings → Appearance → "Sort
  projects A to Z" sorts them by name instead.
- **How long things take**, as T3 Code shows it: "Working for 12s" counts up while
  Claude works, "Thinking 6s" while it thinks (then "Thought for 6s"), and each turn
  ends with how long it took and when ("1m 3s · 12:41 pm"; "Stopped after …" if you stopped it).
- **Coloured code:** code blocks in replies are coloured for their language (with
  Shiki, VS Code's grammars), with the language's logo and name in a header above the
  code. Each language loads the first time it's needed.
- **Tasks that notify you go to the top** of their project in the sidebar. One you
  open keeps its place until you move to another task.

### Changed
- **Easier-to-read chats:** the conversation uses the Mac's own font (San Francisco),
  body text is a softer off-white with headings and bold at full white, and text
  everywhere is drawn thinner, as in native Mac apps.
- **Copy feedback, everywhere:** pointing at any copy button highlights what it copies,
  and copying makes it pulse (or, for a quote or a reply, flashes an outline round it).
  That's quotes, code blocks, replies, your own messages, tool output, the side chat,
  the Attach command, file paths and note links.
- The task header no longer shows a spinner while Claude works (the chat tab and the
  sidebar already do); it still shows when a task needs you or hit an error.
- The git bar fades in when a task first has something in git.
- **Smoother replies:** a reply being written appears a few words at a time, about four
  times a second, each chunk fading softly in, instead of word by word. A reply that
  arrives whole fades in too.

### Fixed
- Reloading the interface (⌘⇧R) or restarting the app reopens the task, repo or
  project you had open, instead of always the newest task.

## v0.1.0 (2026-11-30)

The first release.

### Added
- **Tasks:** run several Claude Code agents side by side. Each task gets its own
  copy (git worktree) of every repo it works on, a branch, and a tmux terminal.
- **Chats:** live replies, Claude's thinking, approvals, attachments, a status line
  with usage and plan limits, and watching or stopping subagents.
- **Git bar** in the chat: what's changed, commit and push, rebase, and a link to
  the pull request or branch on GitHub.
- **Side panel:** a side chat, Changes, Files, Notes and Agents.
- **Projects:** group tasks, with shared instructions and reference files.
- **Native browser tabs**, split panes and terminals.
- **Settings:** Claude models and modes, MCP servers, appearance, status line, Storage.
- **Auto-update** from GitHub releases.
