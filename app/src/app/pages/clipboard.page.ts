import { Component } from '@angular/core';
import { ClipboardTab } from '../clipboard-tab';
import { PageHead } from '../page-head';

@Component({
  selector: 'app-clipboard-page',
  imports: [PageHead, ClipboardTab],
  template: `
    <app-page-head section="clipboard" />
    <app-clipboard />`,
  styles: ':host { display: block; }',
})
export class ClipboardPage {}
