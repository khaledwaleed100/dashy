# Round A checklist: Tasks, Apps and Quick actions

For you, on your real phone and laptop. It takes about 20 minutes. For each step, do the first part and check you see what comes after "You should see". If something is different, note the step number and what happened.

## A. Install the test build

1. On the phone, download the app file (named like **dashy-v0.10.0-beta.1.apk**, with the version you are testing) from the newest **Pre-release** on GitHub Releases and install it over the current Dashy. On the laptop, close Dashy, extract the new laptop file (named like **dashy-windows-v0.10.0-beta.1.zip**) into the folder that contains your Dashy folder (not into the Dashy folder itself), choose "Replace the files in the destination" so `agent\config.json` stays, then start **Start Dashy.bat**.
   You should see: the app installs as an update and opens on Home, still paired.

## B. Tasks

2. On Home, tap **Tasks**.
   You should see: a list of running programs with CPU and memory, which changes every couple of seconds.
3. Type part of a program's name in the search box, then clear it. Switch between **CPU** and **Memory**.
   You should see: the list narrows as you type, and the order changes with the switch.
4. Tap **Bring to front** on a running program, then minimise that program on the laptop and tap it again.
   You should see: the program's window comes to the front, including after being minimised. A program with no window says "That program has no window to show."
5. Open Notepad on the laptop. In Tasks, hold **End task** on Notepad for one second.
   You should see: the button fills while you hold, then Notepad closes and its row goes away.
6. Run Task Manager as administrator, then hold **End task** on Task Manager.
   You should see: "Windows didn't allow closing that program."
7. Find the Dashy row (the laptop's agent runs as `node`).
   You should see: no **End task** button on a row made only of Dashy's own processes. If you have other Node programs open, the `node` row has **End task** and ending it closes those but never Dashy.
7a. Scroll the Tasks list with a slow swipe that starts on an **End task** button.
    You should see: the list scrolls and nothing is ended (the button's hold cancels as soon as the finger moves).
7b. In Task Manager, end **Console Window Host** (the console of the black Dashy window).
    You should see: Dashy stays connected. Dashy's own command window and its console host also show no **End task** in Tasks. (Windows Terminal as the default terminal is not covered by this protection.)

## C. Apps

8. Open **Apps**.
   You should see: a grid of your installed programs (the first open can take a few seconds), with icons filling in. Some Store apps may stay as letter tiles.
9. Search for a program, then tap it.
   You should see: "Opening … on your laptop" and the program opens on the laptop.
10. Long-press a program and tap **Add to Quick actions**.
    You should see: "Added to Quick actions." Doing it again says "Already in Quick actions."

## D. Quick actions on Home

11. Go to Home.
    You should see: the **Quick actions** row with the program you added. Tap it: it opens on the laptop.
12. Tap **Edit**.
    You should see: the tiles wiggle with a ✕ on each. Tap a ✕ to remove one. Drag a tile to reorder; the order stays after you leave and come back. Tap **Done**.
13. Add programs until there are 8, then try a ninth from Apps.
    You should see: "Quick actions holds 8. Remove one first."
14. Add a program, then uninstall it on the laptop, and tap it in Quick actions (you may need **Refresh** in Apps first).
    You should see: "That program isn't on this laptop any more." and Home still works.

## E. Look at these carefully (they can't be tested off the laptop)

- **The focus trick:** Bring to front on a minimised program, a program on another virtual desktop, and one that is already in front. Windows sometimes refuses to steal focus; note which programs fail.
- **Store app launches:** open a Microsoft Store app (Calculator, Photos) and a classic program from Apps. Both should open.
- **Icon extraction:** icons appear within a few seconds for classic programs. Store apps may stay letter tiles; note which.
- **Slow first scan:** open Apps right after starting Dashy and, while it loads, move the volume slider in Controls. The volume should still respond.
- **Process-list load:** two callers read the laptop's process list while the app is open: Stats (every 3 s) and Tasks (every 2 s). Watch the laptop's CPU and the volume/music response with Tasks open; note any stutter.
