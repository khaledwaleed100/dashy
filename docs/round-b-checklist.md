# Round B checklist: Sound by app, Keep awake and Power mode

For you, on your real phone and laptop. It takes about 20 minutes. For each step, do the first part and check you see what comes after "You should see". If something is different, note the step number and what happened.

## A. Install the test build

1. On the phone, download the app file (named like **dashy-v0.10.0-beta.1.apk**, with the version you are testing) from the newest **Pre-release** on GitHub Releases and install it over the current Dashy. On the laptop, close Dashy, extract the new laptop file (named like **dashy-windows-v0.10.0-beta.1.zip**) into the folder that contains your Dashy folder (not into the Dashy folder itself), choose "Replace the files in the destination" so `agent\config.json` stays, then start **Start Dashy.bat**.
   You should see: the app installs as an update and opens on Home, still paired. Volume, mute and the media buttons still work (the laptop's helper starts at all).

## B. Sound by app

2. Open **Controls**. Play music in one program and a video in a browser.
   You should see: a **Sound by app** card with a row for each program that is making sound.
3. Move the slider on the video's row.
   You should see: only that program gets louder or quieter; the music is unchanged.
4. Tap **Mute** on the music's row, then tap it again.
   You should see: only the music is silenced, then comes back. The browser keeps playing.
5. Move a slider and keep your finger on it for a few seconds while the list refreshes.
   You should see: the slider stays where your finger is and does not jump back.
6. Pause the music and wait a little.
   You should see: its row dims. A paused program may stay dimmed until you close the program. With nothing playing at all the card says "Nothing is making sound right now."
7. Make a Windows system sound (for example, change the volume with the keyboard).
   You should see: no row for system sounds. The master volume slider above still works.

## C. Keep awake

Do steps 8 to 11 with the laptop plugged in: on Modern Standby laptops running on battery, Windows may end these requests.

8. Switch **Keep awake** on, then choose **1 hour**.
   You should see: the card shows the time it ends, one hour from now.
9. On the laptop, open an administrator Command Prompt and run `powercfg /requests`.
   You should see: under SYSTEM, a `powershell.exe` (Dashy's helper) listed as holding the laptop awake. If it is missing, Keep awake is not really holding the laptop: note it and stop here.
10. Choose **2 hours**, then **Until I turn it off**.
    You should see: the end time changes, then the card says it stays on until you turn it off. Keep awake did not switch off in between.
11. Turn on **Keep screen on**, and leave the laptop alone past your screen-off time.
    You should see: the display stays lit. Turn the switch off again: the display may now turn off at its normal time.
12. Switch **Keep awake** off.
    You should see: the card shows it is off, and `powercfg /requests` no longer lists the Dashy helper.
13. Switch it on again, then close the Dashy window on the laptop.
    You should see: Keep awake ends (`powercfg /requests` is clear). Start Dashy again: the phone shows it as off, not on.
14. With Keep awake **on**, close the laptop lid.
    You should see: the laptop still sleeps (Keep awake does not stop the lid). Wake it and check the phone reconnects. The card says "Closing the lid still puts the laptop to sleep."

## D. Power mode

15. Compare the **Power mode** picker with Settings → System → Power & battery → Power mode on the laptop.
    You should see: the same choice selected.
16. Pick another mode on the phone.
    You should see: the laptop's Settings page shows the new mode, and the phone shows the mode the laptop reports.
17. Change the mode in Windows Settings, then reopen Controls on the phone.
    You should see: the picker follows the change.
18. If Windows Settings shows no Power mode on your laptop: open Controls.
    You should see: the Power mode picker is simply absent, and no error message.

## E. Look at these carefully (they can't be tested off the laptop)

- **The helper still starts:** a compile error in the shared Add-Type block would break every Windows control. After installing, check volume, mute, brightness and the media buttons first; if they all fail, Sound by app and Keep awake will too.
- **Core Audio sessions for a browser with several tabs:** open a few tabs that play sound in Chrome or Edge. You should see one row, not one per tab; its slider and Mute act on all of them, and the row shows muted only when every tab's sound is muted.
- **Session volume sticking:** set a program's slider, close and reopen it, and note whether Windows keeps that level. Note the program.
- **`SetThreadExecutionState` really holding:** `powercfg /requests` shows the Dashy helper's `powershell.exe` under SYSTEM while Keep awake is on, and the laptop does not sleep at its normal timeout.
- **Power overlay GUIDs and read-back:** each mode you pick on the phone is what Windows Settings shows, and what the phone reads back. Try it on battery and on power (Windows keeps a mode for each); note any mode that does not stick.
- **Releasing Keep awake:** a Console Window Host ending, and closing the Dashy window, both release Keep awake (`powercfg /requests` clear).
- **Restart while on:** with Keep awake on, stop and start Dashy. The phone should show it as off and the laptop should sleep as normal.
