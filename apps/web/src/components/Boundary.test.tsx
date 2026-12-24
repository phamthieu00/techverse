import { lazy, Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LocaleProvider } from '@techverse/i18n';
import { Boundary } from './Boundary';

// React reports every caught error on the console.
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

it('offers a way out instead of an empty page when a view cannot be loaded', async () => {
  const Missing = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
  render(
    <LocaleProvider locale="vi" onLocaleChange={() => {}}>
      <p>Bản đồ</p>
      <Boundary>
        <Suspense fallback="…">
          <Missing />
        </Suspense>
      </Boundary>
    </LocaleProvider>,
  );
  expect((await screen.findByRole('alert')).textContent).toContain('Không hiển thị được phần này');
  expect(screen.getByRole('button', { name: 'Tải lại trang' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Về bản đồ thế giới' }).getAttribute('href')).toBe('/');
  expect(screen.getByText('Bản đồ')).toBeDefined();
});
