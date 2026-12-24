/**
 * Menu navigation with a gamepad (MVP-CTRL-02): D-pad up and down move between the focusable
 * items, A presses, B goes back. Pure: given which buttons went down this frame, say what to do.
 */
export type NavAction = 'prev' | 'next' | 'activate' | 'back' | null;

/** Standard mapping button indices: A 0, B 1, D-pad up 12, down 13, left 14, right 15. */
export const NAV_BUTTONS = { a: 0, b: 1, up: 12, down: 13, left: 14, right: 15 } as const;

export function navAction(justPressed: (button: number) => boolean): NavAction {
  if (justPressed(NAV_BUTTONS.up) || justPressed(NAV_BUTTONS.left)) return 'prev';
  if (justPressed(NAV_BUTTONS.down) || justPressed(NAV_BUTTONS.right)) return 'next';
  if (justPressed(NAV_BUTTONS.a)) return 'activate';
  if (justPressed(NAV_BUTTONS.b)) return 'back';
  return null;
}

/** Index of the item to focus after `action`, wrapping around; -1 when there is nothing to focus. */
export function moveFocus(current: number, count: number, action: 'prev' | 'next'): number {
  if (count <= 0) return -1;
  if (current < 0) return action === 'next' ? 0 : count - 1;
  return (current + (action === 'next' ? 1 : count - 1)) % count;
}

/** D-pad left/right edit a focused slider or choice. Up/down still move focus. */
export function adjustSetting(control: Element | null, step: -1 | 1): boolean {
  if (control instanceof HTMLInputElement && control.type === 'range') {
    control.stepUp(step);
    control.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  if (control instanceof HTMLSelectElement) {
    const index = control.selectedIndex + step;
    if (index >= 0 && index < control.options.length) {
      control.selectedIndex = index;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return true;
  }
  return false;
}
