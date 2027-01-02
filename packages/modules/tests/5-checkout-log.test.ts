import {
  describe,
  test,
  expect,
  vi,
  beforeEach,
} from 'vitest';
import checkout from '../src/firebase/checkout';
import requestModule from '../src/firebase/functions-checkout/request-to-module';

const { logger, axiosPost } = vi.hoisted(() => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  axiosPost: vi.fn(),
}));
vi.mock('@cloudcommerce/firebase/lib/config', async (importOriginal) => {
  // Real redaction from the package, config only needs a settings file
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const settingsFilepath = `${mkdtempSync(`${tmpdir()}/cc-settings-`)}/settings.json`;
  writeFileSync(settingsFilepath, '{}');
  process.env.SETTINGS_FILEPATH = settingsFilepath;
  const { redactCardData } = await importOriginal<
    typeof import('@cloudcommerce/firebase/lib/config')
  >();
  return {
    default: { get: () => ({}) },
    logger,
    redactCardData,
  };
});
vi.mock('@cloudcommerce/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
// No valid items: checkout stops with CKT801 right after the log
vi.mock('../src/firebase/functions-checkout/fix-items', () => ({ default: async () => [] }));
vi.mock('axios', () => ({ default: { post: axiosPost, isAxiosError: () => false } }));

const cvv = 358;
const hash = 'tok_8a7f2c9e41d3b6a0';
const docNumber = '12345678901';

const getTransaction = () => ({
  app_id: 1234,
  payment_method: { code: 'credit_card' },
  buyer: {
    email: 'ana@example.com',
    fullname: 'Ana Souza',
    birth_date: { day: 1, month: 2, year: 1990 },
    phone: { number: '11987654321' },
    registry_type: 'p',
    doc_number: docNumber,
  },
  payer: { fullname: 'Ana Souza', doc_number: docNumber },
  credit_card: {
    holder_name: 'ANA SOUZA',
    last_digits: '4242',
    save: true,
    cvv,
    hash,
  },
  installments_number: 3,
});

const getCheckoutBody = (transaction: any) => ({
  items: [{ product_id: '6123456789abcdef01234567', quantity: 1 }],
  shipping: { app_id: 1253, to: { zip: '01001000', street: 'Praça da Sé', number: 1 } },
  transaction,
  customer: {
    main_email: 'ana@example.com',
    name: { given_name: 'Ana', family_name: 'Souza' },
    doc_number: docNumber,
  },
});

const runCheckout = async (body: any) => {
  const req: any = {
    hostname: 'localhost',
    url: '/_api/modules/@checkout',
    ip: '127.0.0.1',
    get: () => 'vitest',
    body,
  };
  const res: any = {
    status: vi.fn(() => res),
    send: vi.fn(() => res),
  };
  await checkout(req, res);
  return res;
};

const expectNoCardSecrets = (payload: any) => {
  const json = JSON.stringify(payload);
  expect(json).not.toMatch(/cvv/i);
  expect(json).not.toContain(String(cvv));
  expect(json).not.toContain(hash);
  expect(json).not.toContain('ANA SOUZA');
  expect(json).not.toContain(docNumber);
};

describe('Checkout log without card secrets', () => {
  beforeEach(() => {
    logger.info.mockReset();
    logger.warn.mockReset();
    axiosPost.mockReset();
  });

  test('single transaction object', async () => {
    const body = getCheckoutBody(getTransaction());
    const res = await runCheckout(body);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(logger.info).toHaveBeenCalledTimes(1);
    const [msg, payload] = logger.info.mock.calls[0];
    expect(msg).toBe('Checkout by ana@example.com');
    expectNoCardSecrets(payload);
    const { checkoutBody } = payload;
    expect(checkoutBody.transaction.credit_card).toEqual({ last_digits: '4242', save: true });
    expect(checkoutBody.transaction.installments_number).toBe(3);
    expect(checkoutBody.customer.doc_number).toBe('*********01');
    expect(checkoutBody.transaction.buyer.doc_number).toBe('*********01');
    expect(checkoutBody.customer.main_email).toBe('ana@example.com');
    // Request body is untouched, gateways (e.g. Appmax) still receive the CVV
    expect(body.transaction.credit_card.cvv).toBe(cvv);
    expect(body.transaction.credit_card.hash).toBe(hash);
  });

  test('multiple transactions array', async () => {
    const body = getCheckoutBody([getTransaction(), getTransaction()]);
    await runCheckout(body);
    expect(logger.info).toHaveBeenCalledTimes(1);
    const [, payload] = logger.info.mock.calls[0];
    expectNoCardSecrets(payload);
    payload.checkoutBody.transaction.forEach((transaction: any) => {
      expect(transaction.credit_card).toEqual({ last_digits: '4242', save: true });
      expect(transaction.payer.doc_number).toBe('*********01');
    });
    expect(body.transaction[1].credit_card.cvv).toBe(cvv);
  });

  test('failed request to create_transaction module', async () => {
    axiosPost.mockRejectedValue(Object.assign(new Error('Request failed'), {
      response: { status: 500, data: { error: 'x' } },
    }));
    const transactionBody = {
      ...getCheckoutBody(undefined),
      ...getTransaction(),
      order_id: '6123456789abcdef01234568',
    };
    const result = await requestModule(
      { ...transactionBody, transaction: getTransaction() },
      'http://localhost/_api/modules',
      'transaction',
    );
    expect(result.msgErr).toBeTruthy();
    expect(axiosPost.mock.calls[0][1].credit_card.cvv).toBe(cvv);
    const warnCall = logger.warn.mock.calls.find(([msg]) => /^Error on post/.test(msg));
    expect(warnCall).toBeTruthy();
    expectNoCardSecrets(warnCall![1]);
    expect(warnCall![1].body.credit_card).toEqual({ last_digits: '4242', save: true });
  });
});
