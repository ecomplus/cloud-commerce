import type { Props } from '@@sf/layouts/use-page-main';
import {
  describe,
  test,
  expect,
  vi,
  beforeEach,
  afterEach,
} from 'vitest';
import { usePageHero, usePageSections } from '@@sf/layouts/use-page-main';

const banner = (title: string, startsAt?: string, endsAt?: string) => ({
  img: `/img/uploads/${title}.jpg`,
  title,
  startsAt,
  endsAt,
});
const blackFriday = banner(
  'black-friday',
  '2026-11-27T03:00:00.000Z',
  '2026-11-30T03:00:00.000Z',
);

const getHeroTitles = async (slides: ReturnType<typeof banner>[]) => {
  const { heroSlider } = await usePageHero({
    routeContext: { cmsContent: { hero: { slides }, sections: [] } },
  } as unknown as Props);
  return heroSlider.slides.map(({ title }) => title);
};
const getGridTitles = async (banners: ReturnType<typeof banner>[]) => {
  const { sections } = await usePageSections({
    routeContext: { cmsContent: { sections: [{ type: 'banners-grid', banners }] } },
  } as unknown as Props);
  return sections[0].props.banners.map(({ title }: { title?: string }) => title);
};

describe.each([
  ['hero slides', getHeroTitles],
  ['banners grid', getGridTitles],
])('Scheduled banners on %s', (_, getTitles) => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // The clock moves on with the module already loaded, as on a running SSR instance
  test.each([
    ['hides before the period', '2026-11-27T02:59:59.000Z', []],
    ['shows as soon as it starts', '2026-11-27T03:00:00.000Z', ['black-friday']],
    ['shows during the period', '2026-11-28T12:00:00.000Z', ['black-friday']],
    ['hides after the period', '2026-11-30T03:00:01.000Z', []],
  ])('%s', async (__, now, expected) => {
    vi.setSystemTime(now);
    expect(await getTitles([blackFriday])).toEqual(expected);
  });

  test('handles banners with only start or end date', async () => {
    vi.setSystemTime('2026-11-28T12:00:00.000Z');
    expect(await getTitles([
      banner('started', '2026-11-27T03:00:00.000Z'),
      banner('not-started', '2026-12-01T03:00:00.000Z'),
      banner('not-ended', undefined, '2026-12-01T03:00:00.000Z'),
      banner('ended', undefined, '2026-11-27T03:00:00.000Z'),
    ])).toEqual(['started', 'not-ended']);
  });

  test('always shows banners without schedule', async () => {
    vi.setSystemTime('2026-11-28T12:00:00.000Z');
    // CMS saves empty strings for blank date fields
    expect(await getTitles([
      banner('no-dates'),
      banner('blank-dates', '', ''),
    ])).toEqual(['no-dates', 'blank-dates']);
  });
});
