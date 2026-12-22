# Phase 2 checklist: pictures, pairing and YouTube sign-in

For you, on your real phone and laptop. It takes about 25 minutes. For each step, do the first part and check you see what comes after "You should see". If something is different, note the step number and what happened.

## A. Install the test build

1. On the phone, open the test build's page on GitHub Releases (the newest one marked **Pre-release**) and download the app file (named like **dashy-v0.10.0-beta.1.apk**, with the version you are testing). Install it over the current Dashy. On the laptop, close Dashy first, then extract the new laptop file (named like **dashy-windows-v0.10.0-beta.1.zip**) into the folder that contains your Dashy folder (for example Desktop or Documents, not into the Dashy folder itself) and choose "Replace the files in the destination", so the two Dashy folders merge and `agent\config.json` stays, and start **Start Dashy.bat**. If you unzip into a new folder instead, you'll pair again (scan the QR code).
   You should see: the app installs as an update. Open Dashy: you are still paired, with no QR scan.

## B. Pictures on the clipboard

2. On the laptop, take a screenshot into the clipboard (Win + Shift + S), then open **Clipboard** on the phone.
   You should see: a card **From your laptop** with a preview of the picture within about 2 seconds.
3. While a big screenshot is still syncing, open **Controls** and move the volume slider. This checks that volume still responds while a picture is being handled.
   You should see: the laptop's volume follows right away.
4. Back in **Clipboard**, tap **Copy to phone** on the picture, then paste it somewhere (for example a chat).
   You should see: "Copied to this phone." and the full-size picture, not the small preview.
5. Tap **Save** on the same card.
   You should see: "Saved in Documents/Dashy". The full picture is in the phone's **Files** app under **Internal storage → Documents → Dashy** (the gallery may show it too). Android 10 or older may ask for permission first: choose **Allow**.
6. Tap **Send a photo**, choose a photo. Then tap **Put on laptop** on the card that appears (**From this phone**) and press Ctrl+V in a document or Paint on the laptop.
   You should see: "Photo sent. Ready to paste on your laptop.", then "Copied on your laptop." after Put on laptop, and the photo pastes.

## C. Pairing

7. On the phone, open **Settings** and tap **Unpair this laptop**. Restart Dashy on the laptop if you like, so a fresh QR code opens in the browser.
   You should see: the pair screen with "Start Dashy on your laptop" and "Scan the QR code".
8. Tap **Scan QR code** and scan the QR on the laptop.
   You should see: a **Connecting** card with **Laptop found**, then **Checking the code**, then **Connected ✓**, and then Home. The laptop's QR page changes to "Phone connected ✓ — you can close this tab".
9. Open **Settings → Pairing**.
   You should see: **Laptop** with your laptop's name and **Address** with its address.
10. Turn the phone's Wi‑Fi off (or join a different network). Open **Settings → Pairing → Re-pair**, tap **Scan QR code** and scan the QR on the laptop (the laptop's QR page must stay open: it is what you scan). With Wi‑Fi off, the phone can't reach the laptop.
    You should see: "Can't reach your laptop. Make sure Dashy is running on it and both are on the same Wi‑Fi…" and a **Try again** button. Turn Wi‑Fi back on and tap **Try again**: it checks the same scanned code again, without scanning, and connects.
11. Go to **Settings → Pairing → Re-pair** and then press the back arrow at the top left without scanning.
    You should see: you are back in Settings and the pairing still works (Home still shows live stats).
12. Close Dashy on the laptop. Delete the file `agent\config.json` in the Dashy folder, start **Start Dashy.bat** again, then open the app on the phone.
    You should see: the pair screen with "That code is old. Scan the QR code on your laptop again." Scan the new QR code to pair again.

## D. YouTube browser and sign-in

13. Open **YouTube**. Look at the card above the search results.
    You should see: **Plays in:** with your browser's name and a **Change** link.
14. Tap **Change**, pick another browser that is installed (for example **Edge**).
    You should see: a sheet titled **Browser** that lists only installed browsers, the line "Firefox can't be controlled this way, so it isn't listed.", and after you pick: "Opens in a separate Dashy window of Edge. Sign in to Google there once."
15. Tap **Sign in with Google**.
    You should see: the card shows "Sign-in page opened on your laptop" and "Finish signing in there", and Google's sign-in page opens on the laptop in the separate Dashy window. Sign in there.
16. When you finish signing in.
    You should see: the card changes by itself to **Signed in ✓** with your picture.
17. Tap **Switch account**, but do not switch yet. Wait about 20 seconds.
    You should see: the card keeps showing the steps, and does not say "Signed in ✓" while you are still the same account. Now sign in with a different account on the laptop: the card then shows the new account.
18. Tap **Switch account** again and sign in to the same account you already use.
    You should see: the card waits (up to 5 minutes), then ends with **Signed in ✓** again.
19. Sign out on the laptop's Dashy window, tap **Sign in with Google** and leave it alone for 5 minutes.
    You should see: "Didn't see a sign-in yet. Finish it on your laptop, then tap Check again." with a **Check again** button. Sign in and tap **Check again**: **Signed in ✓** appears.
20. Search for a video and play it.
    You should see: it plays in the browser you chose, in the Dashy window.

## E. Look at these carefully (they can't be tested off the laptop)

- **Picture saving on Windows:** the picture copy and the PowerShell helper only run on Windows. Try a very small and a very large screenshot (for example a full-screen or multi-monitor capture with Win + Shift + S, or PrtScn alone). Large ones should still arrive; one that is too large shows "That picture is too big to send." If a picture never arrives, check the Dashy window for `clipboard picture skipped after 3 failures`.
- **Temp files:** open `%TEMP%\dashy-clips\`. It should be emptied when Dashy starts, and files should disappear when you remove a card (the ✕) or the history passes 20 items.
- **Closing the old browser:** change browser while the old Dashy window is open. It should close and the new one open. If it doesn't, the phone should say "Close the Dashy window of Chrome and try again." and the old browser should keep working.
- **Avatar:** after signing in, your Google picture should show next to "Signed in ✓". If only the tick shows, tell me which browser it was.
- **A second browser:** sign in once in each browser you try; each keeps its own Dashy profile.
