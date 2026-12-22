# Dashy v2 Phase 5: History, Alerts, Widget — Design

Date: 2026-12-22. Expands Phase 5 of `2026-12-20-dashy-v2-design.md`; where they disagree, this one wins. The owner approved the outline in conversation: **home Wi-Fi only**, two test builds. "(call)" marks my own decision.

- **Round F** (`v0.11.0-beta.1`): History, Alerts, Start with Windows. Planned now.
- **Round G** (`v0.12.0-beta.1`): home-screen widget. Planned after Round F has been tried on the owner's devices.

## Intent and why
The owner wants to know what the laptop is doing without having the app open: be told when it is too hot, low on battery, finished charging, or going to sleep or off, and look back over the day to see when it struggled and which program was to blame.

Success: with the app closed and the phone locked at home, a real alert appears within about a minute and false or repeated ones don't. The History page shows the last day, including the time before the phone connected. The phone's battery is not noticeably worse.

## Goals
1. **History:** the laptop keeps one reading a minute for 24 hours; a page shows 1, 6 or 24 hours of processor, graphics, temperatures, memory and battery, and the busiest moments with the program responsible.
2. **Alerts** on the phone with the app closed: too hot, battery low, charging finished, going to sleep or shutting down. Each can be switched on or off; the first three have a limit.
3. **Start with Windows** switch, so alerts and history don't depend on remembering to open Dashy.
4. **CPU temperature on AMD laptops** (today only Intel's sensor name is recognised), and correct values if LibreHardwareMonitor is set to Fahrenheit.
5. **Widget** (Round G): online state, processor load, temperature, battery, up to 4 Quick actions.

## Non-goals
Alerts away from home; any cloud or third-party service; installing or bundling LibreHardwareMonitor; history longer than 24 hours or exporting it; iPhone; alerts in a browser tab; Dashy as a Windows service.

## Anti-goals (a failure even if it works)
- **Draining the phone:** no once-a-second traffic to a closed app, no permanent wake lock.
- **Draining the laptop:** asking an NVIDIA card for its temperature wakes it, so on battery with no phone open the graphics card is not read (call).
- **Crying wolf:** one hot second, a value wobbling around the limit, or a Wi-Fi blip must not alert.
- **Pretending:** if nothing can measure temperature, or the phone blocks notifications, the Alerts card says so.
- **Leaking the pairing code** into notifications, logs or phone backups.
- **Breaking today's app:** the once-a-second screen data, held-button release and clipboard polling must not notice the background connection.

## Constraints and facts found
- Phone and laptop talk directly on the same Wi-Fi. Nothing arrives elsewhere.
- Readings are only taken today while a phone is connected (`server.ts` skips every tick when `authed.size === 0`).
- The laptop pings each phone every 2 s and drops it after about 6–8 s. Right for a held mouse button, wrong for a sleeping phone.
- `systeminformation` starts PowerShell for battery and process lists, so those are read sparingly. Load and memory are free.
- `isCharging` is false on a full, plugged-in battery; `acConnected` says whether it is plugged in.
- Android: a foreground service of type `connectedDevice` has no daily time limit and may start after a reboot. Notifications need permission on Android 13+. Some brands kill background apps unless battery optimisation is off for them.
- Windows tells programs about sleep and shutdown through window messages, which Node can't receive. Newer laptops with "Modern Standby" may not announce sleep. **Unproven until tried.**
- The Android build can't run in this workspace (Google's download host is blocked). Plain Java logic is tested here with `javac` and JUnit; the APK is proven by a CI trial build.

## Approaches considered
**Who decides an alert.** (A) *Laptop decides, phone only shows it* — chosen: the phone receives a few bytes every couple of minutes and rules live in one tested place. (B) Phone receives all readings and decides: simpler laptop, but a radio awake all day. (C) A push service: works away from home, but needs an account and a third party. The owner chose home only.

**How the phone listens with the app closed.** (A) *Native Java foreground service with its own connection* — chosen; the only reliable way. (B) Android's periodic jobs: about every 15 minutes at best, too late for "too hot". 

**Start with Windows.** (A) *A shortcut in the user's Startup folder* — chosen: no administrator rights, visible and removable in Task Manager → Startup apps. (B) Scheduled task: more hidden. (C) Windows service: cannot control the desktop.

**Sleep and shutdown.** (A) *A small separate watcher process* — chosen: listening inside the existing helper could corrupt its replies. (B) Guess from the connection dropping: can't tell sleep from bad Wi-Fi.

## The design

### Recorder (laptop)
- Reads load, memory and temperatures every 15 s, and battery every 60 s, whether or not a phone is connected. On battery with no phone open: every 30 s, graphics card skipped.
- The busiest program is looked up at most once a minute, and only when load is 50% or more at that moment (call).
- Each minute becomes one point: average loads, **highest** temperatures, last battery level, busiest program. 1440 points are kept.
- Saved to `agent/history.json` every 10 minutes and on a normal close, written to a temporary name then renamed. A damaged file is ignored. Sleep leaves a gap, never a made-up line.

### Alerts (laptop)
Settings live in `agent/config.json`, shared by every paired phone (call). Defaults: all on.

| Alert | Fires when | Default | Range | Ready to fire again |
|---|---|---|---|---|
| Too hot | processor **or** graphics card at or over the limit in every reading for 30 s (at least 2 readings) | 90 °C | 70–105 | after dropping 5° below |
| Battery low | not plugged in, at or below the limit | 20% | 5–50 | when plugged in, or 5% above |
| Charging finished | plugged in, at or above the limit | 100% | 60–100 | when unplugged, or 5% below |
| Sleep / shutdown | Windows announces it | — | — | — |

- No alert of the same kind within 10 minutes. The first reading after starting never fires "charging finished" (it was already full).
- "Charging finished" has a limit because many laptops stop at 80% to protect the battery.
- A sleep or shutdown the owner started from Dashy in the last 60 s is not announced (call).
- The last 20 alerts are kept with a rising number. A phone reconnecting within 30 minutes gets those it missed, once (30, because a phone may retry only every 15 to 26 minutes after the laptop slept).
- Wording: "Laptop is hot — Processor at 94 °C. Busiest: Blender." / "Laptop battery low — 18% left." / "Laptop charged — 100%." / "Laptop is going to sleep." / "Laptop is shutting down."

### Background connection
- `hello` gains `role: 'watch'` and `since` (the last alert number seen). A watcher is kept apart from ordinary phones: it gets no screen data, songs, clipboard or files, doesn't count as an open phone, never causes polling, and its commands are refused.
- It receives `ready`, `alert`, and a small `status` every 2 minutes (load, temperature, battery; also what the widget will show). The laptop pings watchers every 2 minutes and gives up after 6.
- At most 5 watchers. An older laptop ignores `role` and treats it as an ordinary phone, so the service only runs if `ready` lists the feature `watch`; otherwise it disconnects and says "Update Dashy on your laptop to use alerts."

### Phone service
- Runs only while **Alerts** is on. Permanent quiet notification "Dashy is watching your laptop", or "Can't reach your laptop". Alerts use a separate channel with sound, and opening one opens the app.
- Reconnects when Wi-Fi returns; otherwise after 5 s, 30 s, 2 min, then every 15 min. Drops a connection that has been silent for 7 minutes.
- Starts again after a phone restart or an app update. Unpairing stops it and erases its copy of the address and pairing code, which is kept in the app's no-backup folder. Pairing again updates it.
- Turning alerts on asks for the notification permission, then offers Android's battery setting with one sentence on why.

### Screens
- **History** (`/history`, a Home card): 1 h / 6 h / 24 h; one chart each for load (processor, graphics), temperature, and memory with battery. Touching a chart shows that time's values and program. "Busiest moments" lists up to 5 with time, load and program. Empty state says history started when Dashy did. At most 360 points are sent.
- **Settings → Alerts:** master switch (this phone), then each alert with its limit (the laptop's), a **Send a test alert** button, and plain warnings: notifications blocked, laptop too old, "No temperature available: run LibreHardwareMonitor." In a browser: "Alerts work in the Android app."
- **"Set up CPU temperature" guide** (asked for by the owner): a sheet opened from the empty CPU temperature on Stats and from the Alerts card, only while the laptop can't read it. The laptop says why (`lhm`): `off` (nothing answers at `localhost:8085`: download, unpack, run as administrator, Remote Web Server → Run), `locked` (it asks for a password: switch Authentication off), `no-temp` (it answers without a processor temperature: accept the PawnIO driver, run as administrator), `ok`. The sheet starts at the step that is missing. "Copy the link to my laptop" puts the official download address on the laptop's clipboard. It ends by itself with "CPU temperature is working" once a reading arrives, and can be hidden for good.
- **Settings → Laptop:** "Start Dashy with Windows". It starts minimised, opens no browser page, and waits up to 5 minutes for the network.

### Widget (Round G, outline)
Native Java, reads the service's last `status`; without the service Android refreshes it about every 30 minutes. Quick actions need the watcher to be allowed `apps.open`; that decision and its safety are designed in Round G.

## Known risks
- Phone brands that kill background apps. The setting link and the test alert make it visible, not impossible.
- Sleep announcements on Modern Standby laptops; and a sleep alert may not leave before Wi-Fi goes off. If it proves unreliable on the owner's laptop, the text will say so or the alert goes.
- LibreHardwareMonitor must be running; Dashy can't start it, because it needs administrator rights.
- Battery cost on the phone can only be measured on the phone.
