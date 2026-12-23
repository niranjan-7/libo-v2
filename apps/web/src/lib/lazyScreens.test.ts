import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadScreen, ScreenLoadError } from './lazyScreens';

const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
const serverHas = (script: string) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(`<script type="module" src="${script}"></script><div id="root"></div>`)));

describe('loadScreen', () => {
  beforeEach(() => {
    sessionStorage.clear();
    document.head.innerHTML = '<script type="module" src="/assets/index-old.js"></script>';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.head.innerHTML = '';
  });

  it('opens the page again when the app was upgraded, but not over and over', async () => {
    serverHas('/assets/index-new.js');
    const reload = vi.fn();
    void loadScreen(gone, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    await expect(loadScreen(gone, reload)).rejects.toBeInstanceOf(ScreenLoadError);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves the page alone when the release is the same or the server is out of reach', async () => {
    const reload = vi.fn();
    serverHas('/assets/index-old.js');
    await expect(loadScreen(gone, reload)).rejects.toBeInstanceOf(ScreenLoadError);
    vi.stubGlobal('fetch', vi.fn(gone));
    await expect(loadScreen(gone, reload)).rejects.toBeInstanceOf(ScreenLoadError);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Bad gateway', { status: 502 })));
    await expect(loadScreen(gone, reload)).rejects.toBeInstanceOf(ScreenLoadError);
    expect(reload).not.toHaveBeenCalled();
  });
});
