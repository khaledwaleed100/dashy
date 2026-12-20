import { Component, inject } from '@angular/core';
import { PageHead } from '../page-head';
import { Player, type Transport } from '../player';
import { Session } from '../session';

@Component({
  selector: 'app-media-page',
  imports: [PageHead, Player],
  template: `
    <app-page-head section="media" />
    <app-player [track]="conn.track()" [art]="conn.art()" [lyrics]="conn.lyrics()" (press)="media($event)" (pick)="pickSource($event)" />`,
  styles: ':host { display: block; }',
})
export class MediaPage {
  private readonly session = inject(Session);
  protected readonly conn = this.session.conn;

  protected pickSource(app: string): void { void this.session.run('media.pick', { app }); }

  protected media(cmd: Transport): void {
    navigator.vibrate?.(8);
    void this.session.run(cmd);
  }
}
