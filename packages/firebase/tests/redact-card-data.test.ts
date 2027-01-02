import { inspect } from 'node:util';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import {
  describe,
  test,
  expect,
  vi,
  beforeAll,
} from 'vitest';
import { redactCardData } from '../src/helpers/redact-card-data';

const { written } = vi.hoisted(() => ({ written: [] as any[][] }));
vi.mock('firebase-functions/logger', () => {
  const write = (...args: any[]) => { written.push(args); };
  return { info: write, warn: write, error: write };
});

const cvv = 987;
const hash = 'tok_8a7f2c9e41d3b6a0';
const apiKey = 'sk_live_9f8e7d6c5b4a';
const merchantKey = 'MK-0a1b2c3d4e5f';

const getCard = () => ({
  holder_name: 'ANA SOUZA',
  bin: 424242,
  company: 'visa',
  last_digits: '4242',
  save: true,
  cvv,
  hash,
});

const getCheckoutBody = (transaction: any) => ({
  customer: { main_email: 'ana@example.com', doc_number: '12345678901' },
  transaction,
});

const getTransaction = () => ({
  app_id: 1234,
  payment_method: { code: 'credit_card' },
  buyer: { email: 'ana@example.com', doc_number: '12345678901' },
  credit_card: getCard(),
  installments_number: 3,
});

// Same shape and inspect output as an Axios 1.x request error
class AxiosLikeError extends Error {
  isAxiosError = true;

  config: Record<string, any>;

  request: Record<string, any>;

  response: Record<string, any>;

  constructor(data: string) {
    super('Request failed with status code 400');
    this.config = {
      url: 'https://api.pagar.me/core/v5/orders',
      method: 'post',
      headers: { Authorization: `Basic ${apiKey}`, MerchantKey: merchantKey },
      data,
    };
    // Raw `ClientRequest` (not a plain object) with the headers on a string
    this.request = Object.create(
      { method: 'POST' },
      { _header: { value: `POST /core/v5/orders\r\nAuthorization: Basic ${apiKey}`, enumerable: true } },
    );
    this.response = {
      status: 400,
      data: { message: 'The request is invalid.' },
      config: this.config,
      request: this.request,
    };
  }
}

const expectNoSecrets = (str: string, isStructured = true) => {
  expect(str).not.toMatch(/cvv/i);
  // Stack traces of inspected errors may have the same digits
  if (isStructured) expect(str).not.toContain(String(cvv));
  expect(str).not.toContain(hash);
  expect(str).not.toContain(apiKey);
  expect(str).not.toContain(merchantKey);
};

describe('Redact card data', () => {
  test('transaction object keeps only brand and last digits', () => {
    const body = getCheckoutBody(getTransaction());
    const redacted = redactCardData(body);
    expect(redacted.transaction.credit_card).toEqual({
      company: 'visa',
      last_digits: '4242',
      save: true,
    });
    expect(redacted.transaction.installments_number).toBe(3);
    expect(redacted.customer.doc_number).toBe('12345678901');
    // Input is never changed
    expect(body.transaction.credit_card).toEqual(getCard());
  });

  test('transactions array', () => {
    const redacted = redactCardData(getCheckoutBody([getTransaction(), getTransaction()]));
    expectNoSecrets(JSON.stringify(redacted));
    expect(redacted.transaction[1].credit_card.last_digits).toBe('4242');
  });

  test('masks doc number when asked', () => {
    const redacted = redactCardData(getCheckoutBody(getTransaction()), { maskDocNumber: true });
    expect(redacted.customer.doc_number).toBe('*********01');
    expect(redacted.transaction.buyer.doc_number).toBe('*********01');
    expect(redactCardData({ doc_number: '123.456.789-01' }, { maskDocNumber: true }))
      .toEqual({ doc_number: '***.***.***-01' });
  });

  test('gateway payloads', () => {
    // Pagar.me v5 order and subscription
    const pagarmeOrder = {
      customer: { name: 'Ana Souza' },
      payments: [{
        payment_method: 'credit_card',
        amount: 10000,
        credit_card: {
          installments: 3,
          card_token: hash,
          card: { billing_address: { zip_code: '01001000' } },
        },
      }],
    };
    const redactedOrder = redactCardData(pagarmeOrder);
    expectNoSecrets(JSON.stringify(redactedOrder));
    expect(redactedOrder.payments[0].credit_card).toEqual({ installments: 3 });
    expect(redactCardData({ card_token: hash, plan_id: 'x' })).toEqual({ plan_id: 'x' });
    // Appmax
    const appmaxTransaction = { payment: { CreditCard: { cvv, token: hash, installments: 2 } } };
    expect(redactCardData(appmaxTransaction))
      .toEqual({ payment: { CreditCard: { installments: 2 } } });
    // Pagar.me v4, Vindi, Braspag, GalaxPay
    expect(redactCardData({ amount: 100, card_hash: hash })).toEqual({ amount: 100 });
    expect(redactCardData({ payment_profile: { gateway_token: hash, holder_name: 'Ana' } }))
      .toEqual({ payment_profile: { holder_name: 'Ana' } });
    expect(redactCardData({ Payment: { CreditCard: { PaymentToken: hash } } }))
      .toEqual({ Payment: { CreditCard: {} } });
    expect(redactCardData({ PaymentMethodCreditCard: { Card: { hash } } }))
      .toEqual({ PaymentMethodCreditCard: { Card: {} } });
    // Card number as plain value
    expect(redactCardData({ card: '4242424242424242' })).toEqual({ card: '***' });
  });

  test('JSON strings and error properties', () => {
    const json = JSON.stringify(getTransaction());
    expectNoSecrets(redactCardData(json));
    expect(JSON.parse(redactCardData(json)).credit_card.last_digits).toBe('4242');
    // Unchanged when no card data
    const plainJson = '{ "a": 1 }';
    expect(redactCardData(plainJson)).toBe(plainJson);
    expect(redactCardData('{ not json')).toBe('{ not json');

    const err: any = new Error('APPMAX_TRANSACTION_ERR');
    err.payment = JSON.stringify({ payment: { CreditCard: { cvv, token: hash } } });
    err.status = 400;
    const redactedErr = redactCardData(err);
    expect(redactedErr).toBeInstanceOf(Error);
    expect(redactedErr.message).toBe('APPMAX_TRANSACTION_ERR');
    expect(redactedErr.stack).toBe(err.stack);
    expect(redactedErr.status).toBe(400);
    expectNoSecrets(inspect(redactedErr), false);
    expect(err.payment).toContain(hash);
  });

  test('circular references', () => {
    const body: any = getTransaction();
    body.self = body;
    const redacted = redactCardData(body);
    expect(redacted.self).toBe('[Circular]');
    expectNoSecrets(JSON.stringify(redacted));
  });
});

describe('Logger without card secrets', () => {
  let logger: typeof import('../src/config').logger;

  beforeAll(async () => {
    const dir = mkdtempSync(joinPath(tmpdir(), 'cc-settings-'));
    const settingsFilepath = joinPath(dir, 'settings.json');
    writeFileSync(settingsFilepath, '{}');
    vi.stubEnv('SETTINGS_FILEPATH', settingsFilepath);
    vi.stubEnv('ECOM_STORE_ID', '1');
    ({ logger } = await import('../src/config'));
  });

  test('checkout body', () => {
    written.length = 0;
    logger.info('Checkout by ana@example.com', {
      checkoutBody: getCheckoutBody([getTransaction(), getTransaction()]),
    });
    expect(written).toHaveLength(1);
    expectNoSecrets(JSON.stringify(written));
    expect(written[0][1].checkoutBody.transaction[0].credit_card.last_digits).toBe('4242');
  });

  test('Axios error with card on request body', () => {
    written.length = 0;
    const err = new AxiosLikeError(JSON.stringify({
      payments: [{ credit_card: { card_token: hash, installments: 1 } }],
      metadata: { cvv },
    }));
    logger.error(err);
    logger.warn('Failed transaction for 123', {
      body: err.config.data,
      response: err.response.data,
    });
    expect(written).toHaveLength(2);
    // Firebase logger formats non plain objects with `util.inspect`
    expectNoSecrets(inspect(written[0], { depth: 10 }), false);
    expectNoSecrets(JSON.stringify(written[1]));
    // Error message and stack trace are kept
    expect(inspect(written[0][0])).toMatch(/Request failed with status code 400\n\s+at /);
  });
});
