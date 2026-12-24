# Dashy

Your Windows laptop's performance and remote control, on your phone: live CPU, GPU, memory and temperatures, plus volume, brightness, music with lyrics, a YouTube remote, and a graphics-driver reset. Works over your home Wi‑Fi.

## Install (about 2 minutes)

| | Download | What to do |
|---|---|---|
| **1. Phone** | [**dashy.apk**](https://github.com/khaledwaleed100/dashy/releases/latest/download/dashy.apk) | Open it on your Android phone and install. If asked, allow "Install unknown apps" for your browser or Files app. |
| **2. Laptop** | [**dashy-windows.zip**](https://github.com/khaledwaleed100/dashy/releases/latest/download/dashy-windows.zip) | Unzip it somewhere you can write files (Desktop or Documents), then double-click **Start Dashy.bat**. |

Nothing else to install: the laptop download includes everything it needs. All versions are on the [Releases page](https://github.com/khaledwaleed100/dashy/releases), where the download names carry the version (for example `dashy-v0.10.0-beta.1.apk` and `dashy-windows-v0.10.0-beta.1.zip`). Test builds appear there too, marked **Pre-release**. They install over your current app and keep your pairing, and the links above always give the last normal release.

> The repository is currently private, so these links ask you to sign in to GitHub first. They work for anyone once the repository is public.

## Pair your phone with your laptop (once)

1. Phone and laptop on the **same Wi‑Fi**.
2. On the laptop, double-click **Start Dashy.bat**. The Dashy window opens; go to **Phones** and click **Show code** to see the **QR code**.
   - Windows Firewall may ask for permission: tick **Private networks** and click **Allow access**.
3. On the phone, open **Dashy** and tap **Scan QR code**. Point the camera at the QR on your laptop screen.
4. Home appears. It remembers the pairing, so next time just start Dashy on the laptop and open the app.

If it can't connect, the app tells you what is wrong (laptop not reachable, or the code is old) and what to do about it.

Camera not working? Under the code, click **Copy code**, paste it in the app and tap **Connect**.

**Updating?** Update both (files and links need the same version on each). Install the new `.apk` over the old app. On the laptop, quit Dashy, then extract the new `.zip` into the folder that **contains** your `Dashy` folder and choose **Replace the files in the destination**. Your phone stays paired. A new folder gets a new code, so you would have to scan again.

## Everyday use
- Start **Start Dashy.bat** on the laptop, then open the app. You can close the Dashy window: the icon next to the clock keeps it running.
- **Home** is the first screen: what's playing (when something is), a card for each section, then **Quick actions**, up to 8 of your own programs. Tap one to open it on the laptop; tap **Edit** to remove one (✕) or drag to reorder; tap **+** to add more. The Stats card shows the hottest temperature, and Clipboard shows a number when you have new things copied on the laptop.
- **Going Home:** every other page has a small **pixel house** at the bottom (on the Touchpad it is in the top bar). Press it or pull it up, or use Android's Back.
- **Settings → Background:** pick one of four themes, or tap **+** to use your own photo. Two sliders set how much the cards blur the photo and how much it is darkened, and you can let the app take its colours from your photo. **Settings → Pairing** shows your laptop's name and address, with **Re-pair** (scan a new QR code; your current pairing stays until the new one works) and **Unpair this laptop**.
- **History:** on **Stats**, tap **Last 24 hours** to see load, temperatures, memory and battery over the last 1, 6 or 24 hours, and the busiest moments. The laptop only records while Dashy runs on it.
- **Alerts (Android):** in **Settings → Alerts**, turn on **Stay connected in the background** to be told when the laptop is too hot, its battery is low or it has finished charging, and when it goes to sleep or shuts down, even with the app closed. Change the limits there and try **Test alert**. Phone and laptop must be on the same Wi‑Fi (using the phone as the laptop's hotspot is not supported), and Android's battery saving may need to let Dashy run in the background.
- **Start with Windows:** **Settings → Start Dashy with Windows** starts Dashy minimised when you sign in.
- **Settings → About** shows the **Reply time**, how long the laptop takes to answer the phone.
- **Stats:** live gauges and details, plus **Boost**, which asks Windows to release memory held by background apps (temporary). **Media:** song, cover, lyrics, play/pause, shuffle and repeat (for players that support them). **Controls:** volume, brightness (the laptop's built-in screen), lock, sleep, shut down (10-second countdown with Cancel), reset graphics driver (hold the button for one second). **YouTube:** search (videos and playlists) or paste a link, then use your phone as the remote; playlists show their queue and you tap a video to jump to it. Build your own **Up next** queue from search results (**+ Queue** or **Play next**): **Next** plays your queue first, and the next queued video starts by itself when one ends. **Clipboard:** text and pictures you copy on the laptop show up on the phone as a card (pictures as a preview): **Copy to phone** or **Save** (into **Documents/Dashy** on the phone) gives you the full picture. Send text or photos from the phone and paste them with Ctrl+V, or tap **Put on laptop** on any card.
- **Tasks:** the programs running on the laptop, grouped by name, refreshed every 2 seconds. Search, sort by CPU or Memory, **Bring to front** (also restores a minimised program), or hold **End task** for one second to force it closed (unsaved work is lost). Dashy itself can't be ended from here. **Apps:** every installed program as a list with a search box (the first open can take a few seconds); tap one to open it on the laptop, or tap its **+** to put it in Quick actions. **Refresh** rescans the laptop.
- **Sound by app** (on Controls): one row for each program that is making sound, with its own volume slider and a Mute button, so you can quieten a video without touching your music. A program that has stopped playing is dimmed, and a paused program may stay dimmed until you close the program. System sounds don't appear, and the master volume above it works as before. **Keep awake:** keeps the laptop from going to sleep for 1 hour, 2 hours or until you turn it off (the card shows when it ends); **Keep screen on** also keeps the display lit. Closing the lid still puts the laptop to sleep, and closing Dashy turns Keep awake off. **Power mode:** shows Windows' power mode (best power efficiency, balanced or best performance) and changes it; if Windows Settings shows no Power mode on your laptop, the picker is simply absent.
- **Slides:** three big buttons for your presentation: **Next**, **Previous** and **Black screen** (the `B` key: press again to come back). The phone's screen stays on while the page is open. Start the show on the laptop, and click the slide window there first if nothing happens. Works with PowerPoint and Google Slides.
- **Touchpad:** the whole pad is your finger's trackpad. Drag to move the pointer, tap to click, tap with two fingers to right-click, drag with two fingers to scroll, tap and then touch again and drag to drag (move windows, select text). The **Left** and **Right** buttons below can be held (hold Left and drag with another finger to drag). Pick **Slow**, **Normal** or **Fast** pointer speed. **Keyboard** opens a typing field: type any language (Arabic, emoji, several lines), plus Esc, Tab, Backspace, Delete, arrows, Home, End, Page up and down and Enter. Tap **Ctrl**, **Alt**, **Shift** or **Win** first to add it to the next key (for example Ctrl then C). Leaving the page, closing the app or losing the connection lets go of everything, so no key or mouse button stays pressed on the laptop. It can't control programs running as administrator, the lock screen or Windows' permission (UAC) prompts. Turn the phone **sideways** to see the laptop's screen beside the pad, for example from another room; pinch or double-tap it to zoom, and the view follows the pointer (if nothing turns, switch on Auto-rotate on the phone).
- **Screen:** tap **Peek** to see a picture of your laptop's screen; pinch or double-tap to zoom, drag to move around, **Save** to keep it in **Documents/Dashy** on the phone. Turn on **Live** to keep the picture up to date (it stops when you leave the page). With several monitors, pick one at the top. A locked laptop gives a message or a black picture, and some video windows show black.
- **Files:** any size, both ways, and the other side is asked first (**Receive** or **Decline**). From the phone: **Files → Choose files** or **Scan a document**, or share from any app to Dashy. From the laptop: **Send files to phone** in the window, or drop files on it. They land in **Downloads\Dashy** on the laptop (you can pick another folder) and **Download/Dashy** on the phone. The laptop's **Downloads\Dashy\To phone** folder still works as before (200 MB each at most).
- **Links and text:** share a web page to Dashy and tap **Open on laptop**; in the laptop window, **Send a link** or send a remembered copy to the phone. The laptop keeps what it sent for 10 minutes.
- **Laptop window:** **Ring my phone** (even on silent), **Copies** (the last 20 things copied, off until you turn it on, never saved), colours, light or dark, your own photo, and an optional small widget on the desktop. When Dashy is not open on the phone, files, links and ringing need **Stay connected in the background**.
- Animations follow your phone: turn on Android's **Remove animations** and Dashy stops moving things too.
- **CPU temperature** needs the free program [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases) on the laptop. **Set up CPU temperature** (on Stats) walks you through it: download and unpack it (install .NET Desktop Runtime 10 x64 if Windows asks), right-click it and choose **Run as administrator**, then **Options → Remote Web Server → Run**. Turn on **Run On Windows Startup**, **Start Minimized** and **Minimize To Tray** so it starts by itself. Everything else works without it.

**About the shared clipboard:** history is kept in the laptop's memory only (the last 20 items, up to 40 MB; pictures you send from the phone about 8 MB) and is only sent to your paired phone. Whatever was on the clipboard before Dashy started is never imported, and items a password manager marks as sensitive are skipped. Android doesn't let apps watch the clipboard in the background, so on the phone you send things with a button.

## Problems

| What you see | Try this |
|---|---|
| App says "Can't reach your laptop" | Laptop awake, Dashy window open, both on the same Wi‑Fi (not a guest network). Tap **Try now**. If the laptop's address changed (the QR code contains it), tap **Scan QR again**. |
| It worked before and now doesn't connect | The laptop's address may have changed. Start Dashy again and scan the new QR code. |
| Windows says "Windows protected your PC" | Click **More info**, then **Run anyway**. |
| Firewall prompt was dismissed | Windows Settings → Firewall → Allow an app → tick **Private** for `node.exe`. |
| Music isn't shown, or the wrong player is shown | The **Media** tab reads Windows' media controls, so it works with any app or browser that uses them (Anghami, Spotify, Firefox, Chrome…). If several are open, tap the source chips above the controls. Still wrong? Double-click **Diagnose.bat** (in the Dashy folder) while a song plays and send me the text it saves in `agent/dashy-diagnostics.txt`. |
| Music isn't shown, or the wrong player is shown | The **Media** tab reads Windows' media controls, so it works with any app or browser that uses them (Anghami, Spotify, Firefox, Chrome…). If several are open, tap the source chips above the controls. Still wrong? Double-click **Diagnose.bat** (in the Dashy folder) while a song plays and send me the text it saves in `agent/dashy-diagnostics.txt`. |
| Android refuses the APK | Allow **Install unknown apps** for the app you downloaded it with. |
| "App not installed" when updating | Versions up to v0.1.1 used temporary keys: uninstall the old Dashy once, then install. Later versions install over the old one and keep your pairing. |

## For developers

```
agent/   Node + TypeScript agent that runs on the laptop (tests: cd agent && npm test)
app/     Angular + Capacitor Android app           (tests: cd app && npx ng test --watch=false)
PROTOCOL.md   the messages between them
docs/    design notes and plans
```
- Run the agent from source: `cd agent && npm install && npm start` (`FAKE=1 npm start` simulates stats, music and YouTube).
- Release: push a tag (`git tag v0.1.0 && git push origin v0.1.0`) or run the **Release** workflow from the Actions tab. It builds the app and the laptop download and attaches them to a GitHub Release as `dashy-<version>.apk` and `dashy-windows-<version>.zip`; a normal (not pre-release) version also gets the fixed names `dashy.apk` and `dashy-windows.zip`, which the links above use.

### Release signing (maintainers)
Android only updates an app in place if every version is signed with the same key. The release workflow signs with a key stored in **encrypted repository secrets**, never in the code:
`DASHY_KEYSTORE_BASE64`, `DASHY_KEYSTORE_PASSWORD`, `DASHY_KEY_ALIAS`, `DASHY_KEY_PASSWORD`. Without them it signs with a throwaway key and prints a warning.
- **Back up the keystore and its password** (a password manager is fine). GitHub secrets cannot be read back; if the key is lost, a new one forces everyone to uninstall once.
- Never commit `*.keystore` or `*.jks` (they are git-ignored).
- Dry run: Actions → Release → Run workflow → untick **Publish**. It builds, signs and prints the certificate fingerprint without publishing.

**Status:** v0.12 (files, sharing, links, scan, ring, window themes and widget) is built. Much of it has only been tested against a pretend laptop: see `docs/v0.12-checklist.md`.

### YouTube remote
Search or paste a link in the YouTube tab; it opens in your chosen browser on the laptop and the app becomes its remote.
- **Plays in:** shows the browser and **Change** lets you pick another one that is installed (Chrome, Edge, Brave, Opera or Vivaldi). Firefox can't be controlled this way, so it isn't listed. It opens in a separate Dashy window with its own profile (`agent/<browser>-profile`, and `agent/chrome-profile` for Chrome), because browsers block remote control of your everyday profile; sign in to Google there once per browser. Your choice is saved in `agent/config.json`.
- **Sign in with Google** opens Google's sign-in page in that window and the card shows the steps (page opened, finish signing in). You type your password on the laptop only; when it's done the card shows **Signed in ✓** with your picture, and the choice is remembered, so Premium, history and recommendations work. **Switch account** does the same for another account.
- Only YouTube links are ever opened. Search results are read from the YouTube page, so a YouTube redesign can break search until the agent is updated.
