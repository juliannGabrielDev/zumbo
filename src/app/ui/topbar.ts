import { NgOptimizedImage } from '@angular/common';
import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Glass } from './glass';
import { Sounds } from './sounds';
@Component({
  selector: 'z-topbar',
  imports: [Glass, RouterLink, NgOptimizedImage],
  templateUrl: './topbar.html',
  styleUrl: './topbar.css',
})
export class Topbar {
  protected readonly audio = inject(Sounds);
}
