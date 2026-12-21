import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { Capacitor } from '@capacitor/core';
import { filter, map } from 'rxjs';
import { Backdrop, Backgrounds } from './backdrop';
import { installBackButton } from './back';
import { Dock } from './dock';
import { installRipple } from './ripple';
import { PAIR_MESSAGES } from './pair-probe';
import { Session } from './session';
import { Sheets } from './sheet';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Dock, Backdrop],
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  protected readonly conn = this.session.conn;
  protected readonly paired = this.session.paired;
  protected readonly notice = this.session.notice;
  protected readonly messages = PAIR_MESSAGES;
  // the pair screen (first pairing or re-pairing from Settings) is a screen of its own: no header, offline notice or dock around it
  protected readonly onPair = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map((e) => (e as NavigationEnd).urlAfterRedirects.startsWith('/pair'))), { initialValue: this.router.url.startsWith('/pair') });
  private readonly clock = signal(Date.now());
  // shown on every page once the laptop has been unreachable for a few seconds
  protected readonly offline = computed(() => (this.conn.state() === 'reconnecting' || this.conn.state() === 'connecting') && this.clock() - this.conn.offlineSince() > 4000);

  constructor() {
    // however pairing ends (Unpair, old code), leave the paired pages: guards only run on navigation
    effect(() => {
      if (!this.paired() && untracked(() => !this.router.url.startsWith('/pair'))) void untracked(() => this.router.navigateByUrl('/pair'));
    });
    void inject(Backgrounds).init(); // the saved theme now; the photo, if chosen, once it has loaded
    setInterval(() => this.clock.set(Date.now()), 1000);
    installRipple(document);
    if (Capacitor.isNativePlatform()) installBackButton(this.router, inject(Sheets));
  }

  // Keep the saved pairing: it is only replaced once a new code has actually been verified.
  protected scanAgain(): void {
    void this.router.navigateByUrl('/pair?again=1');
  }
}
