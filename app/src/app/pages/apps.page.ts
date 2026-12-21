import { Component } from '@angular/core';
import { PageHead } from '../page-head';

@Component({
  selector: 'app-apps-page',
  imports: [PageHead],
  template: `
    <app-page-head section="apps" />
    <p class="hint">Your laptop's programs will show up here.</p>`,
  styles: ':host { display: block; }',
})
export class AppsPage {}
