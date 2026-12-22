# Round D checklist: Presentation remote, Touchpad and Keyboard

For you, on your real phone and laptop. It takes about 40 minutes. For each step, do the first part and check you see what comes after "You should see". If something is different, note the step number and what happened. You need a PowerPoint (or LibreOffice) file, a Google Slides deck, a web page that scrolls, and a text editor (Notepad is fine).

## A. Install the test build

1. On the phone, download the app file (named like **dashy-v0.10.0-beta.1.apk**, with the version you are testing) from the newest **Pre-release** on GitHub Releases and install it over the current Dashy. On the laptop, close Dashy, extract the new laptop file (named like **dashy-windows-v0.10.0-beta.1.zip**) into the folder that contains your Dashy folder (not into the Dashy folder itself), choose "Replace the files in the destination" so `agent\config.json` stays, then start **Start Dashy.bat**.
   You should see: the app installs as an update and opens on Home, still paired. Home now has **Remote** and **Touchpad** cards.
2. **First, before anything new:** open **Controls** and change the volume, tap mute twice, change the brightness, then open **Media** and tap play/pause and next.
   You should see: all of them still work exactly as before. (Dashy adds a second PowerShell helper just for input; the old one is untouched. If these fail, stop here and tell me.)

## B. Presentation remote

3. Open your PowerPoint file in a slide show (or open the Google Slides deck and start Present). Then on the phone open **Remote** and tap **Next** three times, then **Previous** once.
   You should see: the slides move forward three and back one. The two big buttons fill a good part of the screen and are easy to hit without looking.
4. Exit the show. Open the file normally (not a show) and tap **Start show**. Then open the Google Slides deck in a browser and tap **Start in browser**.
   You should see: the PowerPoint show starts from the first slide (F5). In the browser, Start in browser (Ctrl+F5) presents the deck; plain Start show only reloads the tab there. Either may need the slide window to be the front window: click it once on the laptop first.
5. Tap **Black screen**, then tap it again.
   You should see: the show goes black, then comes back. The button shows as on while black.
6. Tap **End show**.
   You should see: the show closes.
7. Tap the timer's **Start**, go to **Home**, wait 15 seconds, and come back to **Remote**.
   You should see: the timer kept counting while you were away. **Pause** stops it, **Reset** sets it to 0:00.
8. Click somewhere else on the laptop so the slides are not the front window, then tap **Next**.
   You should see: nothing happens in the slides (the keys go to whatever is in front). The page's hint says to click the slide window first.

## C. Touchpad: the feel

9. Open **Touchpad**. Put one finger on the pad and slowly draw your name on the laptop screen with the pointer (open Paint or any drawing app and hold Left if you like).
   You should see: the pointer follows your finger with no noticeable lag, and moves smoothly, not in jumps. Note whether it feels late, jumpy or too fast.
10. Move a finger in small slow circles, then a quick flick across the pad.
    You should see: slow movement is precise; a quick flick travels farther than the same distance moved slowly.
11. Tap once on a desktop icon, then tap twice quickly.
    You should see: one tap clicks (selects), two quick taps double-click (opens). A tiny tremor of your finger during a tap does not move the pointer or miss the tap.

## D. Touchpad: clicks, scroll and drag

12. Tap with two fingers at once on the pad over a desktop or a file.
    You should see: a right-click menu on the laptop, and no left click as well.
13. Open a long web page. Drag two fingers up and down on the pad.
    You should see: the page scrolls and follows your fingers (fingers up, page moves down, like a phone). The pointer does not move while you scroll. Try slow and fast: report if it feels too fast or jumps in steps.
14. Rest one thumb on the pad for two seconds, then add a second finger and scroll.
    You should see: it still scrolls and the pointer does not jump or click.
15. Tap and then touch again straight away and drag (tap-then-drag) on a window's **title bar**.
    You should see: the window moves with your finger. It must **not maximise** (a drag that starts with a quick tap must not look like a double-click to Windows).
16. In Notepad with some text typed, use tap-then-drag across the text.
    You should see: the text becomes selected as you drag. Lifting your finger ends the selection.
17. Hold the on-screen **Left** button with one finger and drag a second finger on the pad.
    You should see: you drag a window or select text while the Left button is held. Letting go of Left ends the drag.
18. Tap **Right**.
    You should see: a right-click menu.
19. Change speed to **Slow**, then **Fast**, then back to **Normal**.
    You should see: the same finger movement moves the pointer less, then more. The choice is still there when you leave and return.

## E. Keyboard

Open Notepad on the laptop and click in it first.

20. On the Touchpad page tap **Keyboard**. Type `hello world` in the field.
    You should see: the text appears in Notepad as you type (on a keyboard that composes words, such as Gboard or Samsung with suggestions, a word appears when it is finished, so per word rather than per letter). The field clears itself after each character. The pad stays at a usable size and the **Hide** button and the key row are not covered by the phone's keyboard. You can still drag on the pad to move the pointer.
21. Type an Arabic sentence (switch your phone keyboard to Arabic).
    You should see: the same Arabic text, letters joined correctly, in Notepad.
22. Type an emoji from the phone's emoji keyboard, then a mix such as `ok 😀 نعم`.
    You should see: the emoji and the text appear intact.
23. Paste several lines into the field (copy a few lines from a note app on the phone first, then long-press the field, Paste).
    You should see: all the lines land in Notepad, with line breaks, in order. A very long paste (a page of text) also arrives complete and in order.
24. Tap **Enter**, then tap **Backspace** (⌫) on the key row. Then, with the field empty, press the phone keyboard's own Backspace.
    You should see: Enter makes a new line; both Backspaces delete a character in Notepad even though the phone's field is empty.
25. Type `abc` in Notepad, tap **Left** and **Home** and **End**, **Del**, and the up/down arrows on a few lines.
    You should see: the caret moves and deletes exactly as the real keys would.
26. Select all text in Notepad (tap **Ctrl**, then type `a` on the phone keyboard), then **Ctrl** then `c`, then click elsewhere and **Ctrl** then `v`.
    You should see: the Ctrl button lights up when armed, the shortcut works once, and then the button goes off again.
27. Tap **Win**, then tap **Esc**. (Nothing may break: the Start menu may open and close.) Then tap **Alt** and tap **Tab**.
    You should see: Windows reacts as it would to the real keys, and no key is left stuck afterwards (type a letter on the real keyboard to check).

## F. Phone keyboards: typing with suggestions on

This is the most important keyboard test, because phone keyboards compose words before they send them. For each of these, **keep word suggestions and auto-correct turned on**. Click in Notepad first.

28. **Gboard:** type `hello`, `computer`, then a word you usually mistype so a suggestion appears, then tap the suggestion.
29. **Samsung keyboard:** the same (if you have it installed; Settings → General management → Keyboard list).
30. **An Arabic keyboard** (Gboard Arabic or another): type a word with suggestions showing, then pick a suggestion.
    For each of 28, 29, 30, you should see: every word appears **once** on the laptop, not doubled and not garbled (no `hhelello`, no repeated half-words, no stray letters). Note the keyboard name and exactly what you typed if it goes wrong.
31. With the phone keyboard open, look at the page.
    You should see: the pad is still at least a few finger-widths high, the **Hide** button and the key row (Ctrl, Alt, Shift, Win, Esc, arrows…) are visible and tappable above the keyboard and not covered. Rotate the phone sideways and back: nothing is lost under the keyboard.
32. Tap **Hide**.
    You should see: the keyboard strip and the phone's keyboard go away, and any armed Ctrl/Alt/Shift/Win is cleared.

## G. Stuck-input tests (nothing may stay held)

After each of these, check on the laptop: type a letter on the real keyboard (it must be a normal lowercase letter, not a shortcut), and move and click the real mouse (it must behave normally, not as a drag).

33. Open the keyboard strip, tap **Ctrl** so it lights up, then press the phone's Back button to leave the page. On the laptop, press `a` in Notepad.
    You should see: a plain `a`, not Ctrl+A (select all). Also: hold **Left** on the phone while dragging in Notepad, end the input helper's `powershell.exe` in Task Manager (Details), then let go. You should see the laptop's mouse is normal and nothing is still dragging (an armed Ctrl alone proves nothing here, because it is only a phone-side state).
34. Hold the **Left** button on the phone (you are dragging), then press Home or switch to another app on the phone while still holding.
    You should see: the drag ends on the laptop; the mouse moves freely afterwards.
35. Start a drag (tap, then touch and drag) in the middle of selecting text, then **close the Dashy app** (swipe it away) while your finger is down.
    You should see: the selection ends and the laptop's mouse is normal.
36. Start a drag, then turn Wi-Fi off on the phone while dragging.
    You should see: after about 5 to 7 seconds the drag ends on the laptop (the laptop notices the dead link). Turn Wi-Fi on and check the pad works again. Variant: start a drag, turn Wi-Fi off and back on within 10 to 15 seconds, and check the pointer is not still dragging (move the pointer without touching the pad; nothing should be selected or dragged), then that the pad works normally.
37. Start a drag, then on the laptop close and restart Dashy while dragging (close the window, run **Start Dashy.bat**).
    You should see: nothing is stuck after the restart.
38. Hold **Right** on the phone and leave the page.
    You should see: no context menu opens on the laptop. (If you are physically dragging with the laptop's own mouse at the exact moment you leave the phone page, the phone's release can end your drag too: Windows reports the button as down. That is expected; note it only if it happens at other times.)
39. Leave the laptop and phone idle for 3 minutes or more, then use the touchpad.
    You should see: the first move or tap after the pause takes about half a second longer (the input helper starts when needed). Everything after that is instant.

## H. What cannot work

These are Windows rules, not bugs. Check that Dashy fails quietly (no crash, no stuck key) and write down anything else that surprises you:

- A program running **as administrator** (for example an elevated Task Manager or Command Prompt) ignores the phone's mouse and keys.
- The **lock screen** and the sign-in screen: no input arrives. **UAC** (the "Do you want to allow this app…" dialog) cannot be clicked from the phone.
- Some **games** and **remote-desktop windows** ignore typed Unicode text (letters, Arabic, emoji). Normal keys such as arrows and Enter may still work.

## I. Look at these carefully (they can't be tested off the laptop)

- **The input helper compiles:** the input helper's code is compiled by Windows PowerShell 5.1 the first time you use it. A compile error would only turn **remote input** off (you would see "The helper process stopped unexpectedly." or "The laptop input is restarting — try again.", or the helper failing to answer); volume, brightness, media and every other control keep working because they use the other helper. If Touchpad or Keyboard do nothing at all, tell me: this is the first thing to suspect.
- **`SendInput` itself:** the structure sizes and constants (mouse, keyboard and Unicode input) are only proven on Windows. If the pointer never moves, or letters come out wrong (wrong letter, or nothing), note exactly what.
- **Unicode typing of emoji and rare characters:** emoji are typed as two halves (surrogate pairs). Check an emoji arrives as one emoji, not two boxes.
- **Wheel direction and amount:** a full 14 px of finger travel is one wheel notch. Check two fingers up scrolls the page down like a phone, and report if scrolling feels too fast or too steppy.
- **Closing after 2 minutes:** after 2 idle minutes the input helper should close (Task Manager → Details shows one fewer `powershell.exe`), and start again on your next touch.
- **Restart and release:** after a restart, a crash of the helper (end its `powershell.exe` in Task Manager while **Left** is held on the phone and you are dragging; an armed Ctrl proves nothing) or the phone vanishing, nothing stays held down.
- **Swapped mouse buttons:** if your Windows is set to "primary button: right", check that the phone's Left still clicks and that nothing stays stuck after leaving the page (the release asks Windows which buttons are physically down; how that pairs with swapped buttons is unverified).
- **Lock while dragging:** hold **Left** on the phone, lock the laptop (Win+L or Controls, Lock), unlock it and check nothing is dragging and the real mouse is normal.
- **Arabic layout:** switch the laptop's keyboard layout to Arabic, start a slide show and tap **Black screen** (the `b` key): it must still go black. Check that Previous, Next and Start show also work with that layout active.
- **Gboard and Samsung typing:** repeat the typing checks (28 to 30) once more with a long sentence of 10 or more words and suggestions on, and tap Enter or an arrow while a word is half typed: the word must appear first, then the key (the key must not jump ahead).
- **Thumb drift on Left/Right** (step 17): while holding the on-screen **Left** button with one thumb and dragging with another finger, watch whether the holding thumb drifting slightly sideways lets the button go too early; note it if it does.
- **Typing speed:** type quickly (a long sentence in one go). Nothing should be dropped, reordered or doubled. If the laptop falls behind you may see "The laptop can't keep up with typing — wait a moment."; note when.
