import type { Props } from '@@sf/composables/use-search-showcase';
import {
  type Mock,
  describe,
  test,
  expect,
  vi,
  beforeEach,
  afterEach,
} from 'vitest';
import api from '@cloudcommerce/api';
import { useSearchShowcase } from '@@sf/composables/use-search-showcase';

// Run as on browser, must be set before the modules are evaluated
const browserWindow = vi.hoisted(() => {
  vi.stubEnv('SSR', false);
  const document = {
    title: '',
    body: { offsetWidth: 1200 },
    createElement: () => ({}),
    getElementsByTagName: () => [],
  };
  const window = Object.assign(new EventTarget(), {
    document,
    location: { pathname: '/s', search: '', hash: '' },
    history: { state: null, replaceState: () => {} },
  });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', window);
  return window;
});
vi.mock('@cloudcommerce/api', () => ({ default: { get: vi.fn() } }));
vi.mock('@@sf/state/use-analytics', () => ({ emitGtagEvent: vi.fn() }));

const apiGet = api.get as unknown as Mock;
const meta = {
  offset: 0,
  limit: 24,
  fields: [],
  sort: [],
  query: {},
};
const catalog = ['Camisa', 'Meia', 'Boné'];
// New objects each time, given products array is mutated on refetch
const getPrerendered = () => ({
  products: catalog.map((name) => ({ name, __ssr: true })),
  resultMeta: { ...meta, count: catalog.length },
}) as unknown as Props;

const openPage = (path: string) => {
  const { pathname, search } = new URL(path, 'https://demo.e-com.plus');
  Object.assign(browserWindow.location, { pathname, search });
};
const showSearch = async (props: Props) => {
  const { products, searchEngine } = useSearchShowcase(props);
  await vi.advanceTimersByTimeAsync(200);
  return {
    names: products.map(({ name }) => name),
    term: searchEngine.term.value,
  };
};
const getFetchedParams = () => apiGet.mock.calls.map(([, { params }]) => params);

describe('Search showcase with `?q=` on URL', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiGet.mockImplementation(async (_url, { params }) => {
      const result = catalog
        .filter((name) => !params.term || name.toLowerCase().includes(params.term))
        .map((name) => ({ name }));
      return { data: { result, meta: { ...meta, count: result.length } } };
    });
  });
  afterEach(() => {
    apiGet.mockReset();
    vi.useRealTimers();
  });

  test.each([
    ['undefined', undefined],
    ['null', null],
    ['empty', ''],
  ])('searches the URL term over prerendered products when `term` is %s', async (_, term) => {
    openPage('/s?q=meia');
    expect(await showSearch({ ...getPrerendered(), term })).toEqual({
      names: ['Meia'],
      term: 'meia',
    });
    expect(getFetchedParams()).toEqual([expect.objectContaining({ term: 'meia' })]);
  });

  test('keeps fixed params and page from URL when searching the term', async () => {
    openPage('/s?q=meia&p=2');
    await showSearch({
      ...getPrerendered(),
      term: null,
      fixedParams: { 'categories.name': ['Roupas'] },
    });
    expect(getFetchedParams()).toEqual([expect.objectContaining({
      term: 'meia',
      offset: 24,
      'categories.name': ['Roupas'],
    })]);
  });

  test.each([
    ['there is no term on URL', '/s', null],
    ['URL term is blank', '/s?q=', null],
    ['the term was already set by server', '/s/camisa?q=meia', 'camisa'],
  ])('does not refetch prerendered products when %s', async (_, path, term) => {
    openPage(path);
    expect(await showSearch({ ...getPrerendered(), term })).toEqual({
      names: catalog,
      term,
    });
    expect(apiGet).not.toHaveBeenCalled();
  });

  test('does not refetch prerendered products when URL params are disabled', async () => {
    openPage('/s?q=meia');
    await showSearch({ ...getPrerendered(), term: null, canUseUrlParams: false });
    expect(apiGet).not.toHaveBeenCalled();
  });

  test('searches the given term once when products are omitted', async () => {
    // Workaround already in use by stores
    openPage('/s?q=meia');
    expect(await showSearch({ term: 'meia', products: undefined })).toEqual({
      names: ['Meia'],
      term: 'meia',
    });
    expect(apiGet).toHaveBeenCalledTimes(1);
  });
});
