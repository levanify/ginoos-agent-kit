export function pointIn(
  element: Element,
  event: { readonly clientX: number; readonly clientY: number },
): { readonly x: number; readonly y: number } {
  const box = element.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}
export interface Scrolled {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export const scrolledTo = (element: Element): Scrolled => ({
  x: element.scrollLeft,
  y: element.scrollTop,
  width: element.clientWidth,
  height: element.clientHeight,
});
export const isApple = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform);
/** Fingers first, as on a phone or a tablet. */
export const isTouchFirst = (): boolean => matchMedia("(pointer: coarse)").matches;
