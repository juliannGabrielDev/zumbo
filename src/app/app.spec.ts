import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';
import { routes } from './app.routes';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the hero heading on the default route', async () => {
    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Que gane');
  });

  it('toggles sound and updates the accessible state', async () => {
    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const sound = root.querySelector<HTMLButtonElement>('.sound')!;
    expect(sound.getAttribute('aria-expanded')).toBe('false');
    sound.click();
    await fixture.whenStable();
    expect(sound.getAttribute('aria-expanded')).toBe('true');

    const mute = root.querySelector<HTMLButtonElement>('.mute-pill')!;
    expect(mute.getAttribute('aria-checked')).toBe('false');
    mute.click();
    await fixture.whenStable();
    expect(mute.getAttribute('aria-checked')).toBe('true');
  });

  it('reflects the pointer along the glass and resets on exit', async () => {
    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const button = root.querySelector<HTMLButtonElement>('.create')!;
    button.dispatchEvent(new MouseEvent('pointermove', { clientX: 62 }));
    expect(button.style.getPropertyValue('--shine-x')).toBe('62px');
    button.dispatchEvent(new MouseEvent('pointerleave'));
    expect(button.style.getPropertyValue('--shine-x')).toBe('');
  });
});

