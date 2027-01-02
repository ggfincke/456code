# Working with threads

Use a new thread for a separate task. Choose **New worktree** when its code changes
need a separate branch and working directory. Threads in the same checkout share its
branch, so 456code refuses a branch switch there while one of them is working.

## Get around with the icon strip

On web and desktop, the strip on the left edge opens **Threads**, **Pull requests**, **Issues**,
**Scheduled**, **Usage**, and **Settings**. It stays when you hide the sidebar. While a page such as
**Settings** or **Pull requests** is open, its own list replaces the threads. Press **Threads** to go back.

With a thread open, the strip also has its files, terminal, browser, and device. Press one to bring it
up on the right side, and press it again to return to your previous tab, or close the right side if
there wasn't one.

The number on **Threads** is how many threads are in **Needs you**. Press **Threads** again while it
shows a number to bring **Needs you** into view. The number on **Pull requests** is
how many need you, and appears once you have opened that page.

In a narrow window there is no strip. The same links are at the bottom of the sidebar. To hide **Pull requests**,
**Issues**, or **Usage**, use **Settings → App → Navigation entries**.

## Keep work open in tabs

On web and desktop, each thread, pull request, and issue you open gets a tab above the chat. Drag tabs to
reorder them, and right-click one to close the others or those to its right. Closing a tab never stops or
archives the thread, and never closes the pull request or issue.

- `mod+w` closes a focused terminal first, then the open tab on the right side, then the tab you are on.
- `mod+shift+t` brings back what you closed last.

See [Reserved shortcuts](./keybindings.md#reserved-shortcuts) if your browser takes these keys.

Each window keeps its own tabs, up to 24. Past that, the one you haven't used for longest goes away and
`mod+shift+t` can't bring it back. Narrow windows show no tabs.

## Resize or hide the sidebar

On web and desktop, drag the sidebar's right edge to resize it. Continue left past its minimum
width to preview hiding it, then release to keep it hidden. Dragging back right before releasing
shows it again and continues resizing.

Move the mouse to the middle of the left window edge to find a handle. Drag it right or click
it to show the sidebar again. Dragging back to the edge before releasing hides the preview
and leaves it hidden. The sidebar toggle and shortcut still keep it open.

## Filter the thread list

On web and desktop, open **Projects** beside Search. If you have multiple environments, expand **All environments** and uncheck the ones you want to hide. This also hides their drafts and search results. Check **All environments** to show everything again.

The app remembers your choices on this device. New environments appear by default. If you hide the last environment that contains your selected project, the filter switches to **All projects**. If you uncheck every environment, the app remembers the project and restores it when you select an environment that contains it.

## Start a thread

On web and desktop, **New thread** opens the project picker when you have more than one
open project in the default or project-grouped sidebar. Archived projects don't count. **Shift-click** to start in
the current project, or use a project's own new-thread action. A new thread carries
your model and mode selections. If you set a default model in **Settings → Models & agents**, it
starts with that model instead.
Its branch and workspace mode come from your configured defaults. To continue in
an existing worktree, use **New thread in this worktree** from the branch toolbar.
While the sidebar is filtered to one project, the sidebar's **New thread** button
starts the thread in that project instead of asking which project to use.

On mobile, **New thread** starts in the current thread's project, or else in the
project the thread list is filtered to, or else in the last project you opened
or chose on that device. If none is available, the project picker opens. Turn
off **Settings → App → Use last project** to choose a project every time.
When you pick a project that is on more than one machine, the thread starts on
a connected one if any is connected.

When you change a new thread's project, 456code stays in the current environment
if that project exists there. Otherwise it selects an environment that has it.

### Start without a project

A thread does not need a project. To start one without a project, click **or
start without a project** under a new thread's heading, pick **No project** from
the project menu in that heading or from **New thread in...** in the command
palette, or press `mod+alt+n`. On mobile, pick **No project** from the project
list. It starts on your current machine; before sending, pick another machine
from the machine menu to move it there. To move a draft into a project, pick the
project in the heading.

Each thread without a project works in its own folder under `~/.t3/scratch` (the
`scratch` folder of your 456code data directory), named after its date, the first words
of its first message, and a short id, like
`2026-09-25-convert-these-pngs-to-webp-a1b2c3d4`. Deleting a thread keeps its
folder, so the files the agent wrote stay until you delete them. Branch, worktree, and diff controls stay hidden because
these folders are not Git repositories. This is unavailable when the data
directory itself sits inside a Git checkout.

When the work grows into something real, pick **Turn into project** from the
thread's menu. The thread's folder becomes a project where it is, so nothing
moves and the agent keeps working in the same place. Other threads in that folder
move with it. Rename the project in its settings, and use **Initialize Git** to
get branch and diff controls.

### Start in the background

In a desktop browser or the desktop app, press `Cmd+Enter` on macOS or `Ctrl+Enter`
on Windows and Linux to start a new thread and immediately open another draft. The
next draft keeps the workspace mode and base branch you selected. With **New
worktree**, each background submission creates its own worktree.

In an existing idle thread, the same shortcut sends and opens the next thread in the list; after
the last thread, it opens a new thread. If your send shortcut already requires `Cmd+Enter` or
`Ctrl+Enter`, add **Shift**.

To send the same prompt to several models on web or desktop, **Shift-click** models
in a new thread's model picker to add or remove them. A regular click returns to a
single model. Choose a base branch and send. Each selection starts a separate thread
and worktree while you stay in the new thread composer. This requires a Git project.

## Move a thread on the same machine

Choose **Move to project…** from an idle thread's menu or the command palette. The thread keeps its conversation and link. The next message runs in the destination project folder. Files stay in the folder where you left them.

If a turn fails because its workspace folder is missing, 456code pauses sending and shows recovery options at the end of the conversation. If you restore the folder yourself, use **Check again** to re-enable sending.

- **Change project folder** opens the folder picker on the thread's machine. Threads that use the project folder pick up the new path. For a thread in a missing worktree, **Choose folder** changes that thread's workspace.
- **Continue without project** moves only this thread to an empty folder managed by 456code. Use **Move to project…** when you want to attach it to a project again.

## Choose a sidebar view

On web and desktop, the sidebar has two views. **Projects** nests each project's
recent threads under it. Expand **Snoozed** or **Archived** below the projects to wake or
unarchive a thread. **Activity** shows threads from every
project in one list, grouped by state, with archived threads in the **Archived** shelf. Switch with the
bell in the search row, press `mod+alt+u`, run **Toggle sidebar view** from the command palette, or
change **Settings → App → Sidebar → Sidebar view**. To give
projects without their own icon a colored folder, turn on **Settings → Appearance →
Color project folders**.

In **Projects**, a thread moves up to **Needs you** when it waits on you or has something you haven't
seen, and to **Working** while it runs. It goes back to its project afterwards. Unsent drafts appear
at the top of their project's folder, and pinned threads show a pin icon inside their project. The
project's thread count includes active threads shown in **Needs you**, **Working**, and **Snoozed**,
and leaves out archived threads. The
plus and minus counts show uncommitted line changes in the project folder, excluding separate
worktrees. **Activity**'s project and environment filters apply only while that view is open.

To leave search in **Activity**, press `Esc` or click the **X** in the search field.

**Scheduled**, at the bottom of both views, lists your scheduled tasks. It appears once you have
one and starts folded, showing the next run. Open a task's menu to run it now or
pause it.

On iPhone and iPad, one button at the top of the thread list switches between the same two views.
Projects start closed, so tap one to see its threads. **Needs you** and **Working** sit above them. A
pinned thread stays in **Pinned** even when it waits on you. Projects without their own icon take a stable
color when **Settings → Appearance → Project folder colors** is on.

The number on the **Threads** tab counts threads waiting for an approval, an answer, or a sign-in. It
leaves out finished and failed threads, which can still be in **Needs you**. When only some of that
group is waiting on you, its heading says how many, such as **8 waiting**.

On the open iPhone Duo, the sidebar button at the top of the side bar shows or hides the thread list.
Details, Files, and the other thread tools open on the right and take the list's place. Tap **Back to
threads** to get it back.

Choose **Snooze → Indefinitely** to keep a thread snoozed until you wake it or it needs your attention.

## Pin and order threads

Pin a thread from its menu to keep it above your active work. Active threads are ordered by
last activity: the most recent message, run start, or run finish puts a thread at the top.

On web and desktop, drag a thread in **Active** to change its position. In **Activity**, a thread that returns from **Working** goes to the top of **Active**. The other threads keep their order.

On web and desktop, unpinning, archiving, and snoozing a thread each show
a notification with **Undo** for five seconds. Undo restores the thread's previous
state, including its pinned position. Discarding an unsent draft from the sidebar works the same way: Undo brings
back its text and attachments. `mod+z` triggers the most recent Undo, even from the composer; see
[Keybindings](./keybindings.md#commands-with-special-behavior).

Enable **Settings → Labs → Boring sidebar (group by project)** on web, desktop, or iPhone (per device) to group active threads into collapsible project folders in **Activity**. Pinned threads stay above; Snoozed and Archived stay below. In this mode, the Working section and active thread reordering are disabled (dragging a thread onto the composer on web/desktop still works). On web and desktop, drop a thread on another project's folder to open **Move to project…** with that project chosen.

On web and desktop, you can also drag files from your computer onto any thread row:
the thread opens and the files are attached in its composer, ready for
your next message. The same per-message file limits apply as when attaching
files directly; see [Attach files](./composer.md#attach-files).

On web and desktop, pinning or unpinning a thread keeps the sidebar at your current
scroll position instead of following the thread to its new place in the list.

Pinning prevents automatic archiving. Archiving a thread removes its pin.

On web and desktop, drag a thread between sections to change its state. Drag a thread up into
the pinned section to pin it at the spot you drop it; drag a pinned thread down into the active
list to unpin it. Dragging a thread onto the **Archived** header archives it, and dragging an archived
thread into the active list unarchives it. A snoozed thread can be dragged out of the snoozed
shelf, which wakes it, but threads cannot be dragged into the shelf because snoozing needs a wake
time. Dragging a pinned thread out of the pinned section does not ask for unpin confirmation.
Pinned and active boundary labels appear only while dragging, without moving the rows. The
other rows slide aside to show where the thread will land. When you cross into another section,
the dragged thread shows the action the drop performs, with its icon: **Pin**, **Unpin**,
**Archive**, **Unarchive**, or **Wake**. Its status and hover actions hide during the drag. A pinned
thread keeps its pin only while it stays in the pinned section; once it leaves, the badge takes
over. Reordering within the same section shows no badge. When there are no pins, drag to the top
edge to pin a thread. Section labels stay readable for the whole drag, and the section the
thread is over takes the accent color. Section labels also
identify empty sections and a collapsed archived shelf.

Drag within the pinned section to change its order. Other rows slide aside to show the
spot where the thread will land. On
mobile, open a thread's menu and choose **Arrange threads**. Drag a handle within **Pinned**
to reorder, or between **Pinned** and **Active** to pin or unpin. Drop onto the **Archived** divider to
archive a thread. The dragged card shows the action before you release it. Expand **Snoozed**
or **Archived** to drag a parked thread back into either live section. Each drop saves; close the sheet to return to the thread list.
**Move up** and **Move down** are also available in a pinned thread's menu. The server
saves the pinned order, so it survives a refresh and appears on your other connected devices.

On web and desktop, the list also animates section changes made with thread actions such as
**Pin**, **Archive**, and **Snooze**. These transitions respect your system's reduced-motion
preference. While dragging, rows follow the insertion gap without replaying a second transition
after the drop.

Unarchiving a thread returns it to the top of the active list. The archived shelf is ordered
by when each thread was archived.

If dragging is unavailable for one environment, update the 456code server running in that
environment. Pinned and active reordering require server support. Threads from older servers keep
their default order until the server is updated.

To generate a fresh title from the conversation, open a thread's menu and choose
**Regenerate title**. The action is unavailable while title generation is in progress
or when the connected environment needs a server update.

To change how titles are written, add **Thread title instructions** in **Settings → Models & agents → Usage limits →
Text generation**, under Advanced, such as a length limit or an identifier to put first. They apply to new and
regenerated titles. Select a project to give it its own instructions.

Agents connected through 456code can use the same server-owned metadata workflow to
rename a thread, regenerate its title, or link and unlink a pull request. These changes
appear on web, desktop, and mobile without requiring the originating browser to remain
open.

### Fold working threads (beta)

Threads that are working or waiting on work they will resume from move into a **Working** section.
In **Projects** it sits above the project folders and starts open. In **Activity** it starts folded, below
pinned threads and above the active list.
That includes subagents, watched pull requests with checks still running, Claude monitors and
`sleep` timers, and background commands or other monitors the agent says it is waiting on. A dev server or other process an agent leaves running does not keep a thread
there. A thread leaves when it finishes, fails, or needs an approval or answer. The Working section
lists the thread you last sent work to first. In **Activity**, pinned threads stay in the pinned
section unless they need an approval or answer, and threads in a [group](#thread-groups-beta) stay
with their group.

This is on by default. Turn it off with **Settings → App → Working section** on web and desktop,
or **Settings → General → Working section** on iOS. Each device keeps its own
choice.

While this is on, a thread that leaves the Working section counts as new activity, so in
**Activity** it returns to the top of the active list.

### Thread groups (beta)

A group keeps threads with a shared goal together in the sidebar. Its threads can be in
different projects and on different machines. Groups are off by default. Turn on **Settings →
Labs → Thread groups** for each machine; web, desktop, and mobile all follow that machine's
choice. On web and desktop, groups show in the **Activity** view; **Projects** keeps listing threads
by project.

- **Add threads** (web and desktop): open a thread's sidebar menu and choose **Add to group…**,
  which may be under **Organize**. Pick a group, or type a name and choose **Create group**.
  **Remove from group** takes a thread out.
- **Add several threads** (web and desktop): select the threads, right-click one, choose **Add to
  group**, and pick a group or **New group…**. **Add** reads **Move** when a selected thread is
  already in a group.
- **Start a thread in a group** (web and desktop): choose **New thread in group** from the group's
  **⋯** menu. The draft joins the group when you send it. When the group spans projects or
  machines, pick where the thread starts.
- **Drag** (web and desktop): in **Pinned** and **Active**, drop a thread on a group's heading or
  between its threads to add it, or drag it out to remove it. Drag the heading to move the whole
  group. In **Active**, groups list above ungrouped threads.
- **Threads an agent starts**: a thread started by another thread, or forked from it, joins its
  group. If the first thread has no group, both join a new one named after it. Subagents, side
  chats and delegated tasks do not join groups. A thread you take out stays out.
- **Ask an agent**: agents can read each thread's group and add or remove threads, on this machine
  and on linked ones. Ask one to organize your threads, or schedule a task that keeps them
  organized.
- **Act on the group** (web and desktop): right-click the heading or open its **⋯** menu to rename
  or ungroup its threads, or to pin, archive, unarchive, snooze, or wake the threads under that
  heading. A group with threads in more than one section has a heading in each. **Unpin group**
  unpins every pinned thread in the group, including ones in other projects and snoozed ones.
- **Order**: a group stays in place while its threads run. A thread that needs you moves to
  **Needs you** and returns to its group afterwards. Snoozed and archived threads stay in their
  own sections.
- **Snoozed groups**: a thread added to a group whose open threads on that machine are all snoozed
  is snoozed with them, until the latest wake time set when it joins. A thread that waits on you
  stays awake.

While the setting is off for a machine, its threads list as normal threads on every device and its
agents cannot see or change groups. The threads keep their groups, which show again when you turn
it back on.

Mobile shows groups; create and edit them on web or desktop. A machine on an older server needs an
update before its threads can join one. Renaming and ungrouping do not reach older archived threads
this device has not loaded.

## Archive finished work

Choose **Archive thread** from its menu to move finished work out of the active list
into the **Archived** shelf without deleting the conversation. **Unarchive thread** restores it to
active work and prevents automatic archiving until new activity resumes the usual rules.
Manually archiving an idle thread dismisses unanswered async questions without
sending an answer or restarting the agent. Archiving also closes the thread's
terminals that wait at an idle prompt, and keeps their output. A terminal that
runs a command, such as a dev server, stays open. Archiving by hand also closes browser
tabs left open by the thread's agent and its finished subagents, except tabs marked
**Needs you** and tabs you're viewing or controlling. New activity in an archived thread
moves it back to the active list.

You can archive or snooze a thread while its environment is offline. The thread shows
**Pending** (**Waiting to sync** on mobile), and the change is sent when the environment
reconnects. Undo, Unarchive, or Wake before then cancels it. If the thread changed there in
the meantime, the environment's state wins and your change is dropped. A thread with a
pending archive cannot be snoozed until it syncs.

To reclaim disk space from archived work, turn on **Run in the thread's worktree when the
thread is archived** for one of the project's actions, for example `cargo clean`. It runs each time a thread in its own
worktree is archived, manually or automatically, even if a terminal there still runs a
command such as a dev server. Threads in the project's main checkout skip it. Its terminal
closes when the command succeeds and stays open when it fails.

On web and desktop, press a thread's **Archive** button and drag up or down to
archive every thread in that section between it and the one you release on.
The **Unarchive** and **Wake** buttons work the same way in their sections.
Press `Escape` while dragging to cancel.

By default, environments archive threads that have had no activity for 14 days. An empty
thread's inactivity counts from when it was created. Work in progress, pending questions or
approvals, background work the agent is waiting on, and pinning prevent automatic archiving.
Turn on **Auto-archive merged threads** to also archive a thread when its pull request merges
or closes; an old pull request does not archive work you resumed after it closed. Your own
messages count as resuming, and so does a message an agent sends with `t3_thread_send` or
`t3 thread send`. A turn that finished background work or a pull request watch starts on its
own does not. Turn on **Keep threads with a PR** in **Settings → Models & agents → Usage limits** to stop inactivity
from archiving threads that have any pull request.

To keep one thread out of the archived shelf no matter how long it sits idle, click its title
above the chat, choose **Auto-archive**, and pick **Never**. The current option is checked. Pick
**Follow settings** to return to the usual rules. Manual archive and snooze still work while it
is disabled.

Change these rules in **Settings → Models & agents → Usage limits**.
They continue to run when your apps are closed. On web and desktop, choose an environment at the
top to change only its rules, or **All environments** to update connected environments together.
Mixed values show where the selected environments disagree. Mobile applies these
rules to connected environments that support shared settings. Offline environments
and older servers keep their previous values. Changing a rule does not reopen
already archived threads.

## Link a pull request

The server finds the PR for each active thread's saved branch, even when your
apps are closed. Archived threads keep their saved links. Update the server if
automatic branch links do not appear.

On web and desktop, right-click a pull request link in a thread and choose
**Link to thread** to select a different PR. Use **Unlink from thread** on the
same link to return to the branch PR, if one exists.
The linked pull request participates in automatic archiving.

## Find and reference work

On web and desktop, open the command palette with `Cmd/Ctrl+K` to search threads
across connected environments by title, branch, pull request, or project.
Threads you open often or recently rank higher, and for three weeks the thread
you last picked for a query ranks higher when you type that query again.
Threads whose messages contain all your words appear below, under **In
messages**, and open at the matching message. Message search needs at least
one word of three or more letters, or two for Chinese, Japanese, and Korean.
Put a search in double quotes, such as `"missing position files"`, to find only
titles and messages that hold those words together, exactly as typed.
On mobile, the thread list search also lists message matches and opens them at
the matching message; on an iPad with a keyboard, `Cmd+K` opens the same
palette.

Use **Settings → App → Keybindings** to find or customize shortcuts for searching files
and copying a thread reference. A copied reference uses the thread's pull request
link when available, otherwise a link to the thread, which opens it from anywhere
you paste it and pastes into a composer as a thread chip (see
[sharing a thread](./prompt-links.md#share-a-thread)). To copy the thread even
when it has a PR, choose **Copy → Thread link** from its context menu, or **Copy
thread** from its long-press menu on mobile.
**Thread ID** copies the bare ID for scripts and the `t3` CLI. See
[keybindings](./keybindings.md) for custom configuration.

## Catch up on a thread

When you come back to a thread, a **Since you left** line marks where the new work starts and how long you
were away. It shows only when something new arrived.

A finished turn shows the lines and files it changed, the tools it ran, and how many failed. Open the turn
to see the work itself. iPhone and iPad show these numbers too. They are left out while part of the turn
isn't loaded.

The thread map to the right of the chat marks your messages, approvals, questions, and failures. Point at a
mark to preview it, and click to jump there, even inside a closed turn. The box shows what is on screen.
The map hides when the chat has no room beside it.

On iPhone and iPad, the arrows beside the jump-to-end button step to the previous or next message of yours,
approval, question, or failure. A strip under the title shows changed files and running agents; tap one to
open it in Details.

## Inspect agent work

**Limited** means the provider stopped on a usage or rate limit. The conversation
keeps the provider's explanation. Retry after the limit resets, or switch to
another provider instance.
Press **Resume** in an empty composer to continue a limited or interrupted turn
manually when the provider supports native continuation, or send a message to continue.
Do this when the provider reports no reset time, because nothing continues the turn on its own.
Queued messages stay saved while the limit blocks the thread. They run after
the continuation finishes. If the queue was held by a restart, resume it then.

When the provider reports a reset time, choose **Resume at reset** to schedule a
continuation. You can cancel it from the thread. Enable **Resume after
usage limits** in **Settings → Models & agents → Usage limits** to schedule limit stops by default.
The environment must be running when the reset arrives; it resumes overdue
continuations after a restart. Stopping the thread, sending a new message,
or archiving it prevents a pending continuation from starting.

Choose **Snooze until reset** to hide the thread until its allowance returns.
Snooze and auto-resume are independent: snooze alone wakes the thread without
sending a message; enabling both wakes and continues it. **Wake now** cancels
the snooze. Enable **Snooze until limits reset** in thread behavior settings to
snooze limit stops by default. Providers without a reset time offer manual
retry and the normal snooze choices.

On web and desktop, use the right panel's **Subagents** tab to follow work
delegated to subagents. It opens on its own when a subagent starts if **Settings →
Diffs & pull requests** lets panels open proactively. Once you close it, it stays closed
until a new subagent starts, and you can always open it yourself. Click
a subagent there or on its conversation card to open it in the right panel,
beside the thread you are in. See
[Open a thread beside the one you are in](#open-a-thread-beside-the-one-you-are-in).
On mobile, open a subagent from its conversation card or **Agents**. On iOS
layouts with an inspector, its thread opens beside the parent. Maximize it to
fill the screen; close the full-screen view to return to the parent and inspector.
Stop on a thread also stops the subagents it delegated to.
Before archiving the parent, wait for its delegated tasks to finish or cancel them.

Subagent threads started by the agent can't take messages; message the parent
thread instead. When such a subagent needs an approval or an answer, the parent
thread asks for it.

Expand a tool call in the conversation to see its full command and output.
Summaries shorten shell wrappers and can still describe the latest call after it
finishes; the call's own result shows its status.

On web and desktop, **Details** is a tab on the right side with the thread's
machine, branch, git actions, servers, and more. A thread opens with it showing
until you close it, and each thread remembers that. Bring it back from the
panel's **+** menu or with `mod+shift+b`. When the window is too narrow for the
right side to fit beside the chat, Details opens as a pop-up instead.

The files that differ from the branch you compare against sit under **Changes**.
Select one to open the diff at that file. The commit and pull request buttons
are right below the list, with the other Git actions behind the arrow.

Details lists the local servers that the thread's terminals or its Claude agent
started, with their ports. Not every one serves a web page. A server the agent
started stays listed after the agent's turn ends.
Select a server to open it in the browser panel. **Stop** ends the server's job
and keeps the agent, the terminal, and 456code running. Stop needs terminal
access to the environment and is not available on Windows.

To choose what Details shows, right-click inside it or open
**Settings → Appearance → Thread details**. Hidden rows keep their keyboard
shortcuts, such as Open in editor and project actions. **Reset to default** brings
back the standard rows.

On iPhone and iPad, tap the list button at the top of a thread to open **Details**, with the thread's
uncommitted files, agents, and limits. The strip above it switches to **Terminal**, **Browser**, **Files**,
and **Changes**. Tap a changed file to open its diff. Closing the sheet leaves terminals running. If the
thread needs an approval or answer while the sheet covers it, a notice there takes you back to it.

## Open a thread beside the one you are in

On web and desktop, a subagent, a side chat, and a
[thread on a linked machine](remote-access.md#read-a-linked-machines-threads)
all open the same way. Click one to open it as a tab in the right panel, so the
thread you are in stays in view. Hold ⌘ (Ctrl on Windows and Linux) while you
click, or middle-click, to open it in the main view instead. With the keyboard,
Enter and ⌘/Ctrl + Enter do the same. Right-click for **Open in side panel** and
**Open in main view**.

To make the main view the place a plain click opens them, set **Settings → Chat & alerts →
Open subagents and side chats in** to **Main view**. The modifier then opens
the side panel.

From a tab, **Open in main view** at the top of the tab, or in the tab's
right-click menu, moves it to the main view. The bottom of the view depends on
the thread: a side chat or a subagent you delegated has a composer, a subagent
the agent started is read-only, and a thread on a linked machine is read-only
with **Connect to interact**.

Other thread links open in the main view as before.

On mobile these threads open in the inspector on layouts that have one, where
Maximize fills the screen, and full screen everywhere else.

## Pop a thread out into its own window (beta)

In the desktop app, enable **Settings → Labs → Thread pop-out windows**. Then choose **Pop out into window** from the thread's title menu, its right-click menu in the sidebar, or the command palette. You can also bind a key to `thread.popout`. The thread opens in its own window, so you can keep it on another screen while you work in the main window.

- A pop-out shows one thread with its thread details, terminal, and right panel. Files, diffs, pull requests, and commands you open or run there stay in that window. It has no thread list.
- To bring a thread back, choose **Return to main window** from the pop-out's title menu, or **Bring back here** in the main window. Closing the pop-out also returns the thread, and leaves the main window where it is. A running turn and open terminals continue.
- When you follow a link to another thread from a pop-out, its own window comes forward if it has one. Otherwise, the thread opens in the main window. A quote takes you to the quoted text in the window that shows it.
- New threads, Settings, and the command palette open in the main window. The pop-out stays open.
- A browser tab that the desktop app hosts stays in the main window. Its tab in the pop-out offers **Return to main window to view browser**. Side chats and other threads opened as right-panel tabs show again when the thread returns.
- Pop-outs close with the main window.

## Side chats

A side chat lets you ask a question about a thread without adding to it. It starts
with what the thread knows, and the thread keeps working while you ask.

On web and desktop, start a message with `/side` or `/btw`, then your question.
You can also choose **Side chat** from the **+** menu in the right panel. The side
chat opens as a tab there, with its own composer. Side chats do not show in the
sidebar. Find one again under **Side chats** in thread details, where it opens
[like a subagent does](#open-a-thread-beside-the-one-you-are-in).

A side chat works in the same folder as the thread and starts with the permissions,
model, and reasoning level shown in the thread's composer, including for its first
reply. Change them for an individual side chat in its composer. Later changes to the
parent do not change existing side chats.

To ask about part of a reply, select text in an assistant message and choose **Ask in side chat**.
A new side chat opens with the selection quoted in its composer. Nothing is sent until you send
it, and the thread's draft stays as it is. The action shows once the thread's worktree is set up,
and needs a server that supports side chats.

To use what you learned, choose **Add to chat** at the top of the side chat, or type
`@` and a word from its title in the thread's composer. The thread's message gets a
link to the side chat, and the agent reads as much of it as it needs. This works
while the thread is busy, once you have sent a message in the side chat. An agent on
an external OpenCode server cannot read the link, so put the details in your message
instead.

Closing a side chat you never sent a message in deletes it. To delete one you used,
choose **Delete** at the top of the side chat. Deleting a thread also deletes its
side chats.

On mobile, a thread lists its side chats above the composer. Tap one to open it and
answer its questions.

## Cross-checks

A cross-check forks a thread onto another model and asks it to check the work: what
holds up, what is wrong or overstated, and what got missed. Continue in the fork when
you want to act on it. The original thread does not change.

Send `/crosscheck`, optionally followed by what to focus on, then choose a model and select
**Start cross-check** (**Cross-check** on iPhone). Choosing a model does not start anything. Use
**Cross-check up to this response** beside **Fork** to check an earlier point instead.
On web and desktop, **Cross-check this thread** is also in the command palette. The
picker starts on the model you last checked with, and the fork uses the permissions
shown there.

While the thread is still working, the fork starts from its last finished turn, and the
checker reads the original for anything newer. Switching providers carries only
[part of the history](./portable-handoffs.md), so the checker reads the original thread
for the rest. Coral cannot read other threads and sees only that part.

The checker is asked not to change anything until you say so. That is an instruction,
not a permission: to enforce it, pick **Supervised** in the picker.

## Snooze until later

To change the choices in the snooze menu, open **Settings → Models & agents → Usage limits → Snooze options**.
Each option is a duration, such as 3 hours, or a time on a day, such as 9:00 PM
tomorrow. A weekday means the next one after today. Menus list the options soonest
first and hide a today option after its time passes. Saved with **All environments**
selected, the options apply to every connected environment, and the mobile app uses them too.

Choose **Snooze → Custom…** from a thread's menu to pick a date and time in your
local time zone, or a duration in minutes, hours, or days. Durations start when
you confirm; one day means 24 hours. On web and desktop, you can also snooze
several selected threads together. Choose **Wake thread** to bring a thread back early.

A snoozed thread keeps working and stays hidden until its wake time, even while
its agent wakes itself for background work. It comes back early for an approval,
a new question, a failed run, or a message or answer you send. You can snooze an existing
question and answer when the thread wakes; the question stays unanswered.
