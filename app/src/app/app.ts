import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { Capacitor } from '@capacitor/core';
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
  private readonly clock = signal(Date.now());
  // shown on every page once the laptop has been unreachable for a few seconds
  protected readonly offline = computed(() => (this.conn.state() === 'reconnecting' || this.conn.state() === 'connecting') && this.clock() - this.conn.offlineSince() > 4000);

  constructor() {
    void inject(Backgrounds).init(); // the saved theme now; the photo, if chosen, once it has loaded
    setInterval(() => this.clock.set(Date.now()), 1000);
    installRipple(document);
    if (Capacitor.isNativePlatform()) installBackButton(this.router, inject(Sheets));
  }

  protected unpair(): void {
    this.session.unpair();
    void this.router.navigateByUrl('/pair');
  }
}
