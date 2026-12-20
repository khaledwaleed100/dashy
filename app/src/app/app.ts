import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { installRipple } from './ripple';
import { SECTIONS } from './sections';
import { Session } from './session';
import { applyTheme, loadTheme } from './themes';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  protected readonly conn = this.session.conn;
  protected readonly paired = this.session.paired;
  protected readonly notice = this.session.notice;
  protected readonly tabs = [
    { path: '/home', label: 'Home', icon: 'M4 13h6V4H4v9zm0 7h6v-5H4v5zm8 0h8v-9h-8v9zm0-16v5h8V4h-8z' },
    ...(['media', 'youtube', 'clipboard', 'controls'] as const).map((id) => SECTIONS[id]),
  ];
  private readonly clock = signal(Date.now());
  // shown on every page once the laptop has been unreachable for a few seconds
  protected readonly offline = computed(() => (this.conn.state() === 'reconnecting' || this.conn.state() === 'connecting') && this.clock() - this.conn.offlineSince() > 4000);

  constructor() {
    applyTheme(loadTheme());
    setInterval(() => this.clock.set(Date.now()), 1000);
    installRipple(document);
  }

  protected unpair(): void {
    this.session.unpair();
    void this.router.navigateByUrl('/pair');
  }
}
