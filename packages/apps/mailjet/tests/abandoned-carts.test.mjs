import assert from 'node:assert';
import test, { beforeEach, describe } from 'node:test';
import sendAbandonedCarts from '../lib/mailjet-send-carts.js';
import { CUSTOMER_ID, appData, mockRequests } from './helpers.mjs';

const CART_ID = 'c1b2c3d4e5f6a7b8c9d0e1f2';

describe('Abandoned cart emails', () => {
  let calls;
  let mocks;
  let cart;
  let data;
  let appState;
  let sentDocs;
  const sentCarts = {
    doc: (id) => ({
      get: async () => ({ exists: Boolean(sentDocs[id]) }),
      set: async (doc) => { sentDocs[id] = doc; },
    }),
  };
  const patchedCart = () => calls.api.find(({ key }) => key === `PATCH carts/${CART_ID}`);
  // App listed with settings, filtered by state as the Store API does
  const listApps = (key) => {
    const state = new URLSearchParams(key.split('?')[1]).get('state');
    const apps = [{ state: appState, hidden_data: data }];
    return { data: { result: apps.filter((app) => !state || app.state === state) } };
  };

  beforeEach(() => {
    ({ calls, mocks } = mockRequests());
    delete process.env.MAILJET_KEY;
    delete process.env.MAILJET_SECRET;
    delete process.env.MAILJET_TEMPLATE_ID;
    delete process.env.MAILJET_SENDER;
    sentDocs = {};
    data = { ...appData };
    appState = 'active';
    cart = {
      _id: CART_ID,
      available: true,
      completed: false,
      customers: [CUSTOMER_ID],
      flags: ['open-checkout', 'other'],
      items: [{ name: 'Produto', price: 10, quantity: 1 }],
      subtotal: 10,
    };
    mocks.api = (key) => {
      if (key.startsWith('GET applications')) return listApps(key);
      if (key.startsWith('GET carts?')) {
        return { data: { result: [{ _id: CART_ID, customers: cart.customers }] } };
      }
      if (key === `GET carts/${CART_ID}`) return { data: cart };
      return undefined;
    };
  });

  test('sends the configured template and flags the cart', async () => {
    await sendAbandonedCarts(sentCarts);
    assert.strictEqual(calls.mailjet.length, 1);
    const { user, message } = calls.mailjet[0];
    assert.strictEqual(user, 'app-key');
    assert.strictEqual(message.TemplateID, 444);
    assert.strictEqual(message.From.Email, 'loja@example.com');
    assert.deepStrictEqual(message.To, [{ Name: 'Maria', Email: 'maria@example.com' }]);
    assert.strictEqual(message.Variables.items[0].name, 'Produto');
    assert.strictEqual(
      message.Variables.permalink,
      `https://www.mailjet-test.com.br/app/#/cart/${CART_ID}`,
    );
    assert.ok(sentDocs[CART_ID]);
    assert.deepStrictEqual(patchedCart().body, { flags: ['other', 'email-sent'] });
  });

  test('lists only carts after the configured delay', async () => {
    await sendAbandonedCarts(sentCarts);
    const { key } = calls.api.find((call) => call.key.startsWith('GET carts?'));
    const params = new URLSearchParams(key.split('?')[1].replaceAll('!=', '__not='));
    const days = (name) => (Date.now() - new Date(params.get(name))) / (1000 * 60 * 60 * 24);
    assert.ok(Math.abs(days('updated_at<') - 2) < 0.1, key);
    assert.ok(Math.abs(days('updated_at>') - 9) < 0.1, key);
    assert.strictEqual(params.get('completed'), 'false');
    assert.strictEqual(params.get('available'), 'true');
    assert.strictEqual(params.get('flags__not'), 'email-sent');
  });

  test('sends only once per cart, even if flags are overwritten', async () => {
    await sendAbandonedCarts(sentCarts);
    await sendAbandonedCarts(sentCarts);
    assert.strictEqual(calls.mailjet.length, 1);
  });

  test('skips carts already completed, unavailable, emailed or with no customer', async () => {
    const bodies = [
      { completed: true },
      { available: false },
      { flags: ['email-sent'] },
      { customers: [] },
    ];
    const original = cart;
    for (let i = 0; i < bodies.length; i++) {
      cart = { ...original, ...bodies[i] };
      // eslint-disable-next-line no-await-in-loop
      await sendAbandonedCarts(sentCarts);
    }
    assert.strictEqual(calls.mailjet.length, 0);
  });

  test('does nothing with incomplete settings', async () => {
    const bodies = [
      { is_abandoned_after_days: 0 },
      { mailjet_templates: [] },
      { mailjet_key: undefined },
      { mailjet_from: undefined },
    ];
    for (let i = 0; i < bodies.length; i++) {
      data = { ...appData, ...bodies[i] };
      // eslint-disable-next-line no-await-in-loop
      await sendAbandonedCarts(sentCarts);
    }
    assert.strictEqual(calls.mailjet.length, 0);
    assert.ok(!calls.api.some(({ key }) => key.startsWith('GET carts')));
  });

  test('does nothing without delay set, opt-in as on V1 app', async () => {
    delete data.is_abandoned_after_days;
    await sendAbandonedCarts(sentCarts);
    assert.strictEqual(calls.mailjet.length, 0);
    assert.ok(!calls.api.some(({ key }) => key.startsWith('GET carts')));
  });

  test('does nothing while the app is not active', async () => {
    appState = 'inactive';
    await sendAbandonedCarts(sentCarts);
    assert.strictEqual(calls.mailjet.length, 0);
    assert.ok(!calls.api.some(({ key }) => key.startsWith('GET carts')));
  });

  test('sends from env account sender, with merchant email as reply-to', async () => {
    process.env.MAILJET_KEY = 'env-key';
    process.env.MAILJET_SECRET = 'env-secret';
    data = { ...appData, mailjet_key: undefined, mailjet_secret: undefined };
    await sendAbandonedCarts(sentCarts);
    const { user, message } = calls.mailjet[0];
    assert.strictEqual(user, 'env-key');
    assert.deepStrictEqual(message.From, { Name: 'Minha Loja', Email: 'noreply@e-com.club' });
    assert.strictEqual(message.ReplyTo.Email, 'loja@example.com');
  });

  test('anonymous carts do not take the place of next carts', async () => {
    const anonymousCarts = Array.from({ length: 200 }, (_, i) => ({
      _id: `${i}`.padStart(24, 'a'),
      customers: i % 2 ? [] : undefined,
    }));
    mocks.api = (key) => {
      if (key.startsWith('GET applications')) return listApps(key);
      if (key.startsWith('GET carts?')) {
        const result = key.includes('offset=200')
          ? [{ _id: CART_ID, customers: [CUSTOMER_ID] }]
          : anonymousCarts;
        return { data: { result } };
      }
      if (key === `GET carts/${CART_ID}`) return { data: cart };
      return undefined;
    };
    await sendAbandonedCarts(sentCarts);
    const listCalls = calls.api.filter(({ key }) => key.startsWith('GET carts?'));
    assert.strictEqual(listCalls.length, 2);
    assert.ok(decodeURIComponent(listCalls[0].key).includes('fields=_id,customers'));
    const cartCalls = calls.api.filter(({ key }) => key.startsWith('GET carts/'));
    assert.deepStrictEqual(cartCalls.map(({ key }) => key), [`GET carts/${CART_ID}`]);
    assert.strictEqual(calls.mailjet.length, 1);
  });

  test('stops sending only on errors expected for all carts', async () => {
    const CART_ID_2 = 'c2b2c3d4e5f6a7b8c9d0e1f2';
    mocks.api = (key) => {
      if (key.startsWith('GET applications')) return listApps(key);
      if (key.startsWith('GET carts?')) {
        return {
          data: {
            result: [
              { _id: CART_ID, customers: [CUSTOMER_ID] },
              { _id: CART_ID_2, customers: [CUSTOMER_ID] },
            ],
          },
        };
      }
      if (key === `GET carts/${CART_ID}`) return { data: cart };
      if (key === `GET carts/${CART_ID_2}`) return { data: { ...cart, _id: CART_ID_2 } };
      return undefined;
    };
    mocks.mailjet = () => ({ status: 403, data: { ErrorMessage: 'Forbidden' } });
    await sendAbandonedCarts(sentCarts);
    assert.strictEqual(calls.mailjet.length, 1);
    calls.mailjet = [];
    mocks.mailjet = () => ({ status: 429, data: { ErrorMessage: 'Too Many Requests' } });
    await sendAbandonedCarts(sentCarts);
    assert.strictEqual(calls.mailjet.length, 1);
    calls.mailjet = [];
    // Invalid recipient, next carts must be sent
    mocks.mailjet = () => ({ status: 400, data: { ErrorMessage: 'Bad Request' } });
    await sendAbandonedCarts(sentCarts);
    assert.strictEqual(calls.mailjet.length, 2);
  });

  test('does not flag the cart when email fails', async () => {
    mocks.mailjet = () => ({ status: 400, data: {} });
    await sendAbandonedCarts(sentCarts);
    assert.strictEqual(sentDocs[CART_ID], undefined);
    assert.strictEqual(patchedCart(), undefined);
  });
});
