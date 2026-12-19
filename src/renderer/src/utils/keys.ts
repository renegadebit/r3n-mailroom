/** True when a key press is meant for a text field or dropdown, not a shortcut. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/** True while any modal dialog is open; page shortcuts should then stay quiet. */
export function modalOpen(): boolean {
  return document.querySelector('dialog[open]') !== null
}
