import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HOME_GRID, SECTIONS } from '../sections';

// Temporary launcher: Task 7 replaces it with the glass-card Home.
@Component({
  selector: 'app-home-page',
  imports: [RouterLink],
  template: `
    <ul class="links">
      @for (id of ids; track id) {
        <li><a class="glass" [routerLink]="sections[id].path">{{ sections[id].label }}</a></li>
      }
    </ul>`,
  styles: `
    :host { display: block; }
    .links { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s3); }
    a { display: flex; align-items: center; min-height: 56px; padding: 0 var(--s4); color: var(--text); font: 600 17px Barlow, sans-serif; }`,
})
export class HomePage {
  protected readonly ids = HOME_GRID;
  protected readonly sections = SECTIONS;
}
