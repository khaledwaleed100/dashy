// What a phone may do from away. A list of what is allowed: anything not on it, a new command included, is home only.
// 'control' is the screen and the touchpad and keyboard, which the laptop can be set to ask about first.
import type { Cmd, CmdArgs } from '../protocol.ts';

export type Answer = 'yes' | 'control' | 'no';

const YES = new Set<Cmd>([
  'controls.get', 'volume.set', 'mute.toggle', 'brightness.set',
  'media.playPause', 'media.next', 'media.prev', 'media.shuffle', 'media.repeat', 'media.pick',
  'mixer.list', 'mixer.set', 'mixer.mute',
  'yt.open', 'yt.search', 'yt.state', 'yt.playPause', 'yt.seek', 'yt.volume', 'yt.fullscreen', 'yt.next', 'yt.prev', 'yt.account', 'yt.jump', 'yt.queue', 'yt.queueAdd', 'yt.queueRemove', 'yt.queueClear', 'yt.browsers',
  'clip.use', 'clip.delete', 'link.open', 'sent.get',
  'history.get', 'sensors.get', 'power.get', 'pc.lock',
  'input.release', // letting go is always fine
]);
const CONTROL = new Set<Cmd>(['screen.list', 'screen.peek', 'input.key', 'input.text', 'input.click']);

export function allowed(cmd: Cmd, args: CmdArgs | undefined): Answer {
  if (cmd === 'clip.send') return args?.kind === 'text' ? 'yes' : 'no'; // text, not files
  return YES.has(cmd) ? 'yes' : CONTROL.has(cmd) ? 'control' : 'no';
}
