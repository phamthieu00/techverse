import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '@techverse/i18n';
import { FullscreenButton, useFullscreen } from './Fullscreen';

function View() {
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();
  return (
    <div ref={frame} data-testid="view" className={full ? 'tv-full' : ''}>
      <FullscreenButton full={full} onClick={toggle} />
    </div>
  );
}

const show = () =>
  render(
    <LocaleProvider locale="en" onLocaleChange={() => {}}>
      <View />
    </LocaleProvider>,
  );
const isFull = () => screen.getByTestId('view').className === 'tv-full';
const press = (name: 'Full screen' | 'Exit full screen') => act(async () => void fireEvent.click(screen.getByRole('button', { name })));

// jsdom has no full screen. This stands in for the browser: one element at a time, and an event on every change.
let onScreen: Element | null = null;
const change = (element: Element | null) => {
  onScreen = element;
  document.dispatchEvent(new Event('fullscreenchange'));
};
const request = vi.fn<() => Promise<void>>();
const exit = vi.fn<() => Promise<void>>();

beforeEach(() => {
  onScreen = null;
  request.mockReset().mockImplementation(async () => change(document.documentElement));
  exit.mockReset().mockImplementation(async () => change(null));
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => onScreen });
  Object.assign(document, { exitFullscreen: exit });
  Object.assign(document.documentElement, { requestFullscreen: request });
});

afterEach(() => {
  Reflect.deleteProperty(document, 'fullscreenElement');
  Reflect.deleteProperty(document, 'exitFullscreen');
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
});

describe('useFullscreen', () => {
  it('fills the screen and gives it back', async () => {
    show();
    expect(isFull()).toBe(false);
    await press('Full screen');
    expect(isFull()).toBe(true);
    expect(onScreen).toBe(document.documentElement);
    await press('Exit full screen');
    expect(isFull()).toBe(false);
    expect(onScreen).toBeNull();
  });

  it('follows the browser when Escape ends full screen there', async () => {
    show();
    await press('Full screen');
    act(() => change(null));
    expect(isFull()).toBe(false);
  });

  it.each([
    ['refuses', () => void request.mockRejectedValue(new TypeError('Permissions check failed'))],
    ['has no full screen', () => void Reflect.deleteProperty(document.documentElement, 'requestFullscreen')],
  ])('still fills the window where the browser %s, and Escape leaves', async (_, prepare) => {
    prepare();
    show();
    await press('Full screen');
    expect(isFull()).toBe(true);
    expect(onScreen).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(isFull()).toBe(false);
  });

  it('leaves full screen when the view goes away', async () => {
    const { unmount } = show();
    await press('Full screen');
    unmount();
    expect(onScreen).toBeNull();
  });

  it('does not stay full screen when the browser grants it too late', async () => {
    let grant = () => {};
    request.mockImplementation(
      () =>
        new Promise((resolve) => {
          grant = () => {
            change(document.documentElement);
            resolve();
          };
        }),
    );
    show();
    await press('Full screen');
    await press('Exit full screen');
    await act(async () => grant());
    expect(isFull()).toBe(false);
    expect(onScreen).toBeNull();
  });
});
