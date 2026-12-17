import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import {
  accessories,
  characters,
  defaultAvatar,
  type Avatar,
  type Accessory,
  type Character,
} from '../../../shared/types/avatar';
import type { Player } from '../../../shared/types/player';
import { PixelBuddy } from '../ui/pixel-buddy';
import { Glass } from '../ui/glass';
import { RoomService } from '../core/services/room.service';
import { AudioService } from '../core/audio/audio.service';

@Component({
  selector: 'app-avatar-editor',
  imports: [Glass, PixelBuddy],
  templateUrl: './avatar-editor.html',
  styleUrl: './avatar-editor.css',
})
export class AvatarEditor {
  readonly player = input.required<Player>();
  protected readonly game = inject(RoomService);
  private readonly audio = inject(AudioService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('editor');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly destroy = inject(DestroyRef);
  private preview?: ReturnType<typeof import('../ui/avatar-scene').previewAvatar>;
  protected readonly draft = signal<Avatar>(defaultAvatar(''));
  protected readonly ready = signal(false);
  protected readonly characters = characters;
  protected readonly accessories = accessories;
  protected readonly ids = Object.keys(characters) as Character[];
  protected readonly items = Object.keys(accessories) as Accessory[];
  protected readonly connected = computed(() => this.game.connectionStatus() === 'CONNECTED');
  constructor() {
    this.destroy.onDestroy(() => this.release());
  }
  protected async open() {
    this.draft.set(this.player().avatar ?? defaultAvatar(this.player().nickname));
    this.dialog().nativeElement.showModal();
    void this.audio.unlock();
    this.audio.playEffect('UI_CLICK');
    if (!window.WebGL2RenderingContext) return;
    try {
      const { previewAvatar } = await import('../ui/avatar-scene');
      if (this.destroy.destroyed || !this.dialog().nativeElement.open || this.preview) return;
      this.preview = previewAvatar(this.canvas().nativeElement);
      this.preview?.show(this.draft());
      this.ready.set(!!this.preview);
    } catch {
      this.release();
    }
  }
  protected choose(choice: Partial<Avatar>) {
    this.draft.update((previous) => ({ ...previous, ...choice }));
    this.preview?.show(this.draft());
    this.audio.playEffect('AVATAR_CHANGE');
  }
  protected save() {
    if (!this.connected()) return;
    this.game.updateAvatar(this.draft());
    void this.audio.unlock();
    this.audio.playEffect('AVATAR_SAVE');
    this.dialog().nativeElement.close();
  }
  protected release() {
    this.preview?.dispose();
    this.preview = undefined;
    this.ready.set(false);
  }
}
