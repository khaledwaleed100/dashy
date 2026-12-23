import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { Capacitor } from '@capacitor/core';
import { filter, map } from 'rxjs';
import { Backdrop, Backgrounds } from './backdrop';
import { installBackButton } from './back';
import { Logo } from './icon';
import { GoHome, HomeButton } from './home-button';
import { OfferSheet } from './offer-sheet';
import { HomePage } from './pages/home.page';
import { PhoneKeyboard } from './phone-keyboard';
import { installRipple } from './ripple';
import { PAIR_MESSAGES } from './pair-probe';
import { Session } from './session';
import { ShareSheet } from './share-sheet';
import { Sheets } from './sheet';
import { installStatusBarHiding } from './status-bar-hide';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, NgTemplateOutlet, HomeButton, HomePage, Backdrop, OfferSheet, ShareSheet, Logo],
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
  private readonly path = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map((e) => (e as NavigationEnd).urlAfterRedirects.split(/[?#]/)[0])), { initialValue: this.router.url.split(/[?#]/)[0] });
  // the pair screen (first pairing or re-pairing from Settings) is a screen of its own: no header, offline notice or house around it
  protected readonly shell = computed(() => this.paired() && !this.path().startsWith('/pair'));
  protected readonly onHome = computed(() => this.path() === '/home');
  protected readonly onPad = computed(() => this.path() === '/touchpad'); // its house is in the page's header
  protected readonly go = inject(GoHome);
  private readonly home = viewChild<ElementRef<HTMLElement>>('home');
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
    this.go.layer = () => this.home()?.nativeElement;
    const keyboard = inject(PhoneKeyboard); // from the start: it learns the height of the screen without a keyboard
    if (Capacitor.isNativePlatform()) installBackButton(this.router, inject(Sheets), keyboard, this.go);
    const statusBar = Capacitor.isNativePlatform() ? installStatusBarHiding(document) : null;
    effect(() => { this.path(); statusBar?.show(); window.scrollTo(0, 0); }); // every page opens at its top
    let newest = '';
    effect(() => {
      const item = this.conn.sent?.()[0];
      if (!item || item.id === newest) return;
      newest = item.id;
      untracked(() => { if (this.path() !== '/clipboard') this.session.say(`${this.session.laptopName()} sent ${item.kind === 'link' ? 'a link' : 'some text'}. Open Clipboard to see it.`); });
    });
  }

  // Keep the saved pairing: it is only replaced once a new code has actually been verified.
  protected scanAgain(): void {
    void this.router.navigateByUrl('/pair?again=1');
  }
}
