import { Component } from '@angular/core';
import { YoutubeTab } from '../youtube-tab';
import { PageHead } from '../page-head';

@Component({
  selector: 'app-youtube-page',
  imports: [PageHead, YoutubeTab],
  template: `
    <app-page-head section="youtube" />
    <app-youtube />`,
  styles: ':host { display: block; }',
})
export class YoutubePage {}
