import { Component, effect, inject } from '@angular/core';
import { ClipboardTab } from '../clipboard-tab';
import { writeClipSeen } from '../home-util';
import { PageHead } from '../page-head';
import { Session } from '../session';

@Component({
  selector: 'app-clipboard-page',
  imports: [PageHead, ClipboardTab],
  template: `
    <app-page-head section="clipboard" />
    <app-clipboard />`,
  styles: ':host { display: block; }',
})
export class ClipboardPage {
  private readonly conn = inject(Session).conn;
  // Opening the page, or new clips arriving while it is open, counts as seen (Home's badge).
  private readonly mark = effect(() => writeClipSeen(this.conn.clips()));
}
