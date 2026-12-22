# Phase 1 checklist: the new look

For you, on your real phone and laptop. It takes about 15 minutes. For each step, do the first part and check you see what comes after "You should see". If something is different, note the step number and what happened.

## A. Install the test build

1. On the phone, open the test build's page on GitHub Releases (the newest one marked **Pre-release**) and download the app file (named like **dashy-v0.10.0-beta.1.apk**, with the version you are testing). Install it over the current Dashy.
   You should see: it installs as an update (no uninstall needed). Open Dashy: you are still paired, with no QR scan.
2. Start **Start Dashy.bat** on the laptop if it is not running, and open the app.
   You should see: the **Home** screen, with a stats strip at the top and a grid of cards under "Everything".

## B. Edges of the screen

3. Look at the top and bottom of Home.
   You should see: nothing hidden under the clock and battery icons at the top, and the dock (the bar at the bottom) fully above the system bar.
4. Repeat step 3 after changing Android's navigation style (for example Settings → System → Navigation mode, wherever your phone puts it): once with **Gesture navigation**, once with **3-button navigation**.
   You should see: the same in both. The dock never sits under the buttons or the gesture line.

## C. Home and moving around

5. Tap the stats strip at the top of Home.
   You should see: the **Stats** page opens (live gauges, **Boost**, top apps). Press the back arrow at the top left to return.
6. Tap each card under "Everything" in turn: Stats, Media, YouTube, Clipboard, Controls, Settings.
   You should see: the card zooms open into its page, and zooms back when you press the page's back arrow.
7. On a section page, press Android's **Back** (button or swipe).
   You should see: you go back one page, to Home. Press Back on Home: the app closes.
8. Look at "Quick actions" on Home.
   You should see: one placeholder saying **Add apps (coming soon)**. It does nothing yet.
9. Copy some text on the laptop, then look at Home.
   You should see: a small number badge on the **Clipboard** card. Open Clipboard and the badge goes away.

## D. The dock

10. Tap different dock buttons (Home, Media, YouTube, Clipboard, Controls).
    You should see: the highlight slides to the button you tapped and the page changes.
11. Go to Home → **Settings**, find **Dock**, and switch on exactly 4 sections (for example Stats, Media, Controls, YouTube).
    You should see: a hint "Turn on one more to update the dock" while you have fewer than 4 on. When you have 4, the dock changes to Home plus those 4.
12. Put the dock back how you like it (the default is Media, YouTube, Clipboard, Controls).

## E. Background

13. In **Settings**, tap **Background**.
    You should see: a sheet with 4 theme tiles and a **+** tile.
14. Tap each of the 4 themes.
    You should see: the whole app changes look right away, text stays easy to read.
15. Tap **+** and pick a photo from your phone.
    You should see: the photo becomes the background. Two sliders appear: **Blur behind cards** and **Darken photo (keeps text readable)**. A switch **Use colours from my photo** and the buttons **Choose another photo** and **Remove photo** appear too.
16. Move both sliders, and turn **Use colours from my photo** on and off.
    You should see: the cards get blurrier or clearer, the photo gets darker or lighter, and the accent colours follow your photo when the switch is on. Text stays readable.
17. With the sheet open, press Android **Back**.
    You should see: only the sheet closes. You stay in Settings.
18. Tap **Background** again, then **Remove photo**.
    You should see: you are back on a theme background.
19. Close the app completely and open it again.
    You should see: your chosen background is still there.

## F. Lists and scrolling

20. Open **Stats** (scroll to the end), **Controls**, **Clipboard** (with a few items) and **YouTube** (after a search).
    You should see: the page scrolls smoothly, the last item sits fully above the dock, and a list never drags the whole page with it.
21. In Clipboard, delete an item or add one.
    You should see: items slide in and out.

## G. Animations off

22. In Android Settings → Accessibility (look for **Remove animations**, sometimes under Visibility enhancements), switch it on. Open Dashy and move around.
    You should see: no zooms, slides or springs. Everything still works. Switch it off again afterwards to get the motion back.

## H. Everything still works

Check each of these as before. Nothing about how they work was changed.

23. **Media:** play some music on the laptop. You should see the song, cover and lyrics; play/pause, next and previous work. On a short phone you may need to scroll a little to reach the play buttons (a known limit).
24. **YouTube:** search for a video, play it, use the remote buttons, add something to **Up next**.
25. **Clipboard, laptop to phone:** copy text on the laptop. You should see it on the phone. (Pictures from the laptop are not fixed yet; that comes in Phase 2.)
26. **Clipboard, phone to laptop:** send text from the phone, then press Ctrl+V on the laptop. You should get the same text.
27. **Controls:** change the volume and the brightness. You should see the laptop follow.
28. **Boost** (on **Stats**): tap it. You should see a message at the top of the screen: "Freed … of memory", or "Memory is already lean. Nothing much to free." Either one means it worked.
29. **Lock, Sleep, Shut down:** **hold Shut down for one second.** You should see a 10-second countdown and a **Cancel shutdown** button; tap **Cancel shutdown** before it ends. Tap **Lock** if you want (the laptop locks). To test Sleep, **hold** it for one second, only if you are happy for the laptop to sleep.
30. **Reset graphics driver:** hold the button for one second. You should see the laptop screen flicker for a moment, and the phone gives a short vibration when the hold completes (Shut down vibrates the same way).
31. **Unpair:** only if you want to re-test pairing. **Settings → Unpair this laptop** returns you to the pairing screen; scan the QR again to pair.

## I. Glass and sheet checks

32. In **Settings → Background**, drag **Blur behind cards**. You should see the cards and tiles on Home get blurrier and clearer as you drag.
33. In **Settings → Background**, tap **+** and pick a file that is not a readable picture. You should see a readable message above the open sheet, not dimmed behind it.
34. Move between pages. You should see the header pill and the dock keep their blur the whole time.

## When you are done

Tell me which step numbers did not match, with a sentence or a screenshot for each. If everything matched, say so and I will publish this as the next normal release.
