# Round E checklist: Screen peek and Send files

For you, on your real phone and laptop. It takes about 45 minutes. For each step, do the first part and check you see what comes after "You should see". If something is different, note the step number and what happened. You need a photo on the phone, a file of about 100 MB, a video, and a text editor. A second monitor is useful but not needed.

## A. Install the test build

1. On the phone, download the app file (named like **dashy-v0.10.0-beta.1.apk**) from the newest **Pre-release** on GitHub Releases and install it over the current Dashy. On the laptop, close Dashy. Extract the laptop file (named like **dashy-windows-v0.10.0-beta.1.zip**) into the folder that **contains** your Dashy folder, not into the Dashy folder itself. Windows may suggest a new folder named after the zip: change it. Choose "Replace the files in the destination" so `agent\config.json` stays. Then start **Start Dashy.bat**.
   You should see: the app installs as an update and opens on Home, still paired. Home has twelve cards, including **Files** and **Screen**. The black Dashy window prints a line starting **Received files go to:** with a folder path. Note that path: it is where your files arrive. If you have moved your Downloads folder (for example into OneDrive), it may not be the Downloads you usually open.
2. **First, before anything new:** open **Controls** and change the volume, tap mute twice and change the brightness. Open **Media** and tap play/pause and next. Open **Touchpad**, move the pointer and tap once.
   You should see: all of them work as before. If not, stop here and tell me.

## B. Screen peek

With a picture showing, a finger on the picture moves the picture, not the page. To scroll down to the buttons, swipe on the text or buttons around the picture.

3. Open some text on the laptop (an email or a document). On the phone open **Screen** and tap **Peek**.
   You should see: within a few seconds, your laptop's screen, the whole of it, and under it "Taken at (time). Pinch or double-tap to zoom."
4. Pinch out on the picture, then drag with one finger. Double-tap, then double-tap again.
   You should see: it zooms and moves with your fingers, and small text becomes readable. A double-tap zooms in; the next one goes back to the whole screen.
5. Zoom in on a clock or a window that changes, then scroll down and turn on **Live, a new picture every 2 seconds**.
   You should see: a new picture every few seconds (2 seconds after the last one arrived), still zoomed where you left it. The laptop does not feel slower.
6. Go back to **Home**, wait 30 seconds, and return to **Screen**.
   You should see: Live stopped when you left. It is off when you come back.
7. If you have a second monitor: go to **Screen** again (leave and re-open it after plugging in).
   You should see: **Screen 1** and **Screen 2** buttons at the top. Each shows the matching monitor.
8. In Windows Settings → Display, set **Scale** to 125 %, then 150 %, and tap **Refresh** each time.
   You should see: the whole screen every time, not cut off at the right or bottom. Set the scale back afterwards.
9. Lock the laptop (Win+L) and tap **Refresh**.
   You should see: "Couldn't capture the screen. The laptop may be locked." A black picture instead is also possible and is not a bug.
10. Play a video in a video player, then tap **Refresh**.
    You should see: the screen. Some video windows show up black: that is a limit of screen capture.
11. Tap **Save** (scroll down to it if needed).
    On Android 10 or older the phone may first ask whether Dashy may access files: choose **Allow**. Android 11 and newer should not ask.
    You should see: "Saved in Documents/Dashy". Open the phone's **Files** app (on Samsung **My Files**), then **Internal storage → Documents → Dashy**. The picture `screen-(date and time).jpg` is there and opens. **If it is not there, tell me** (see section F).

**If Peek fails while the laptop is unlocked:** look in the black Dashy window for a line like `screen.peek failed (capture/…)` and copy that whole line into your report.

## C. Files: phone to laptop

12. Open **Files**, tap **Choose files** and pick a photo from your phone.
    You should see: a row with a progress bar, then "Saved as (name)". The photo is in the folder from step 1 and opens correctly.
13. Choose 5 files at once.
    You should see: two send at a time, the others say "Waiting…", and all five arrive.
14. Send the same photo again.
    You should see: "Saved as name (2)…", and the first copy is unchanged.
15. Send files with an Arabic name, an emoji in the name, and a very long name (rename copies on the phone first).
    You should see: they arrive with readable names (a very long name is shortened, the ending such as `.jpg` stays).
16. Send the 100 MB file. While the bar moves, go to **Home**, then come back.
    You should see: it kept going, and arrives. Note roughly how long it took. Right-click both copies (phone and laptop) and compare the size in bytes, or open the file.
17. Send the 100 MB file again and tap **Cancel** halfway.
    You should see: the row says "Cancelled". In the laptop folder there is no new file and no file ending in `.part`.
18. Send the 100 MB file again. Halfway, turn the phone's Wi-Fi off for 10 seconds, then on.
    You should see: "Waiting for the laptop…", then it carries on by itself and arrives once. Its size matches the original exactly.
19. Send it once more and close the Dashy app (swipe it away) halfway.
    You should see: a `.part` file may stay for a while. It disappears by itself within about 12 minutes (Dashy must be running). No half-finished file with the real name ever appears.

## D. Files: laptop to phone

20. On the laptop, open the folder from step 1, then **To phone**, and copy a few files into it. Keep **Files** open on the phone.
    You should see: they appear under **From your laptop** within about 5 seconds.
21. Tap **Save** on one.
    You should see: "Getting… %", then "Ready to save". Tap **Save** a second time (the extra tap is on purpose). The row says "Saving…" (a big file takes some seconds), then "Saved in Documents/Dashy".
22. **Now find that file on the phone and open it.**
    Open the phone's **Files** app (on Samsung **My Files**), then **Internal storage → Documents → Dashy**.
    You should see: the same file as on the laptop. Then save the same file again (tap **Clear finished** first): a second copy named `name (2)` appears and the first is unchanged. Try a file close to 200 MB too. This is the step I am least sure about: if the row says "Saved in Documents/Dashy" but the file is not there, tell me your Android version.
    If the share sheet opens instead, the phone refused that folder (for example you chose **Don't allow**): pick an app to keep the file. Closing the sheet leaves the row on "Ready to save".
23. Put a file larger than 200 MB into **To phone**.
    You should see: "Too big to save on the phone (200 MB limit)." and its Save button is greyed out.

## E. Other things

24. On the laptop, copy a very large picture (for example a full screenshot on a big screen). On a weak Wi-Fi (walk far from the router), open **Clipboard** and tap **Copy to phone** on it.
    You should see: it arrives after a while and the app does not show a disconnect. (Extremely slow Wi-Fi can still fail: note how long it took.)
25. If you have a second laptop with Dashy: while a file is sending, pair the phone with the other laptop (**Settings → Pairing → Re-pair**).
    You should see: "Transfers stopped because you paired with a different laptop.", and nothing from the old list is sent to the new laptop.

## F. Look at these carefully (they could not be tested without Windows and a phone)

Everything above was tested with a pretend laptop in a browser. Not tested:

- **The screen capture itself.** It has never run on Windows. If it fails, only Screen peek is affected; copy the `screen.peek failed (…)` line.
- **Sharpness and size** with display scaling and several monitors (different scales, a monitor left of or above the main one).
- **Saving on the Android phone** (Screen, Files and Clipboard use the same method). The app writes into **Documents/Dashy** itself, and opens the share sheet only when the phone refuses. Neither has run on a real phone yet. If saving fails, note the message and your Android version.
- **The phone's file picker** choosing several files.
- **Free disk space, saving without overwriting and antivirus** on your disk. Note any "The laptop couldn't save that file." or a `.part` file that stays longer than 12 minutes.
- **What happens when the phone screen turns off or you switch apps mid-send.** Android may pause the send; it should carry on or show a clear message when you return.
